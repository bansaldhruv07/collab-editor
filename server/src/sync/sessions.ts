import { randomUUID } from "node:crypto";
import {
  ServerDocument,
  applyDeltas,
  isValidDocument,
  type DeltaJSON,
} from "@converge/sync-engine";
import { DocumentModel } from "../models.js";
import { discardAfter, flushLog, readTail, type LogEntry } from "../oplog.js";
import { flushSave, type Saver } from "../persistence.js";

/**
 * One live, in-memory copy of a document. `id` changes every time the document is loaded from the database,
 * so a client holding a revision number from an earlier session can tell it is out of date (revision
 * numbers only mean something inside one session).
 */
export interface Session {
  id: string;
  documentId: string;
  doc: ServerDocument;
  /** Socket ids currently editing this document. The session is dropped when this becomes empty. */
  members: Set<string>;
  lastEditor?: Saver;
  /** Sequence number for edits the server itself makes (such as a version restore), under the client id "server". */
  serverSeq: number;
  /** Set while a REST-triggered change (a named save, a restore) is being saved, so the save records it as asked. */
  pendingVersion?: { label?: string; skip?: boolean; force?: boolean } | undefined;
  /** Sequence number of the last edit in the operation log (the log numbers edits for the whole document, across restarts). */
  logSeq: number;
  /** Which user first used each client id. An id is only valid for that user (see `claimClient`). */
  clientOwners: Map<string, string>;
  /** Rendered HTML for the version preview; only trusted when it was produced at the current revision. */
  html: string;
  /** `logSeq` when the session was loaded, which is its revision 0. */
  firstSeq: number;
  /** The latest revision whose edits are in the database. */
  savedRevision: number;
  /** The last edit applied for each recent client id, least recently active first. Saved with the document. */
  applied: Map<string, AppliedSeq>;
  /** Who has changed the text since it was last saved, by user id. */
  editors: Map<string, Saver>;
}

export interface AppliedSeq {
  userId: string;
  seq: number;
}

/** How many editing tabs the document remembers. One that returns after that many others is treated as new. */
export const MAX_APPLIED_SEQS = 200;

export function rememberApplied(
  applied: Session["applied"],
  clientId: string,
  entry: AppliedSeq,
): void {
  if (clientId === RESERVED_CLIENT_ID) return;
  applied.delete(clientId); // re-insert so this one becomes the most recent
  applied.set(clientId, entry);
  const oldest = applied.keys().next();
  if (applied.size > MAX_APPLIED_SEQS && !oldest.done) applied.delete(oldest.value);
}

/** How long an empty session stays in memory. Long enough to ride out a dropped connection or a laptop lid. */
const SESSION_GRACE_MS = 60_000;

/** If saving fails while closing an empty session, try again after this long. */
const CLOSE_RETRY_MS = 5000;

/** Used by the server for edits it makes itself (a version restore). No client may use it. */
export const RESERVED_CLIENT_ID = "server";
const MAX_CLAIMED_CLIENT_IDS = 10_000;

/** The owner of an id that has been retired: no user has an empty id, so nothing more is accepted from it. */
const RETIRED = "";

/**
 * For a tab that is gone and whose unsent work is about to be sent again by another: how far its edits got, after
 * which nothing more is taken from it, so a message still on its way cannot add the same text a second time.
 * `null` if the id belongs to someone else.
 */
export function retireClient(session: Session, clientId: string, userId: string): number | null {
  const record = session.applied.get(clientId);
  const owner = record?.userId ?? session.clientOwners.get(clientId);
  if (owner !== undefined && owner !== userId && owner !== RETIRED) return null;
  session.clientOwners.set(clientId, RETIRED);
  return record?.seq ?? 0;
}

/**
 * The engine identifies who sent an edit by `clientId` alone and trusts it. If any user could send any id, they could
 * write as someone else, replay another person's acknowledgement, or use the server's own id. So the first user to
 * use an id owns it for the rest of the session, and anyone else is refused. A returning user may keep their id
 * (they reconnect with it); two tabs of one user have different ids.
 */
export function claimClient(session: Session, clientId: string, userId: string): boolean {
  if (clientId === RESERVED_CLIENT_ID) return false;
  const owner = session.clientOwners.get(clientId);
  if (owner !== undefined) return owner === userId;
  session.clientOwners.set(clientId, userId);
  if (session.clientOwners.size > MAX_CLAIMED_CLIENT_IDS) {
    const oldest = session.clientOwners.keys().next();
    if (!oldest.done) session.clientOwners.delete(oldest.value);
  }
  return true;
}

function tryParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Quill documents always end with a line break, so the engine's copy must too or the two would drift apart. */
function endWithNewline(doc: DeltaJSON): DeltaJSON {
  const last = doc.ops[doc.ops.length - 1];
  const endsWithBreak = typeof last?.insert === "string" && last.insert.endsWith("\n");
  return endsWithBreak ? doc : { ops: [...doc.ops, { insert: "\n" }] };
}

/**
 * Turns whatever is stored in `Document.content` into an insert-only delta. Newer saves are Delta JSON;
 * older or hand-written content may be plain text. Throws (RangeError) if the result is not representable,
 * for example plain text over the engine's size limit, rather than silently truncating a user's document.
 */
export function parseStoredContent(stored: string): DeltaJSON {
  const parsed = tryParse(stored);
  const fromJson = isValidDocument(parsed) ? parsed : undefined;
  const asText: DeltaJSON = { ops: stored === "" ? [] : [{ insert: stored }] };
  return endWithNewline(fromJson ?? asText);
}

/**
 * The document as it was when the server last stopped: the saved snapshot plus every logged edit after it. If part of
 * the log is unusable (a gap, or an edit that no longer fits), the usable beginning is kept and the rest is deleted,
 * so new edits can reuse those numbers instead of colliding with the bad rows.
 */
async function recoverContent(
  documentId: string,
  stored: string,
  snapshotSeq: number,
): Promise<{ content: DeltaJSON; logSeq: number; replayed: LogEntry[] }> {
  const snapshot = parseStoredContent(stored);
  const { entries, droppedAfter } = await readTail(documentId, snapshotSeq);
  let content = snapshot;
  let usable = 0;
  try {
    content = applyDeltas(
      snapshot,
      entries.map((e) => e.delta),
    );
    usable = entries.length;
  } catch {
    for (const entry of entries) {
      try {
        content = applyDeltas(content, [entry.delta]);
        usable += 1;
      } catch {
        break;
      }
    }
  }
  const lastGood = snapshotSeq + usable;
  if (usable < entries.length || droppedAfter !== undefined) {
    console.error(
      `operation log for document ${documentId} is damaged after edit ${String(lastGood)}; the rest was discarded`,
    );
    await discardAfter(documentId, lastGood);
  }
  return {
    content: endWithNewline(content),
    logSeq: lastGood,
    replayed: entries.slice(0, usable),
  };
}

export class SessionStore {
  readonly #loaded = new Map<string, Session>();
  readonly #loading = new Map<string, Promise<Session>>();
  readonly #closing = new Map<string, Promise<void>>();
  readonly #graceTimers = new Map<string, NodeJS.Timeout>();
  readonly #graceMs: number;

  constructor(graceMs = SESSION_GRACE_MS) {
    this.#graceMs = graceMs;
  }

  get(documentId: string): Session | undefined {
    return this.#loaded.get(documentId);
  }

  get size(): number {
    return this.#loaded.size;
  }

  /** Adds a socket to the document's session, loading the document from the database if nobody has it open. */
  async join(documentId: string, socketId: string): Promise<Session> {
    await this.#closing.get(documentId); // a session that is mid-save must finish before we reload it
    const session = this.#loaded.get(documentId) ?? (await this.#load(documentId));
    this.#cancelGrace(documentId); // someone is back: this session is in use again
    session.members.add(socketId);
    return session;
  }

  /** Safe to call twice for the same socket. When the last member leaves, the session is saved and dropped. */
  leave(documentId: string, socketId: string): void {
    const session = this.#loaded.get(documentId);
    if (!session?.members.delete(socketId)) return;
    if (session.members.size === 0) this.#close(session);
  }

  #load(documentId: string): Promise<Session> {
    const existing = this.#loading.get(documentId);
    if (existing) return existing;
    const loading = this.#read(documentId).finally(() => this.#loading.delete(documentId));
    this.#loading.set(documentId, loading);
    return loading;
  }

  async #read(documentId: string): Promise<Session> {
    const record = await DocumentModel.findById(documentId).select(
      "content htmlContent snapshotSeq +appliedSeqs",
    );
    if (!record) throw new Error("document not found");
    const snapshotSeq = record.snapshotSeq ?? 0;
    const { content, logSeq, replayed } = await recoverContent(
      documentId,
      record.content,
      snapshotSeq,
    );
    const applied: Session["applied"] = new Map();
    for (const { clientId, userId, seq } of record.appliedSeqs ?? []) {
      rememberApplied(applied, clientId, { userId, seq });
    }
    for (const { clientId, userId, clientSeq } of replayed) {
      if (clientSeq !== undefined) {
        rememberApplied(applied, clientId, { userId, seq: clientSeq });
      }
    }
    const doc = new ServerDocument({ content });
    const session: Session = {
      id: randomUUID(),
      documentId,
      doc,
      members: new Set(),
      serverSeq: 0,
      logSeq,
      clientOwners: new Map(),
      html: record.htmlContent,
      firstSeq: logSeq,
      savedRevision: 0,
      applied,
      editors: new Map(),
    };
    this.#loaded.set(documentId, session);
    return session;
  }

  /** Saves everything now, then keeps the empty session for a grace period before dropping it. */
  #close(session: Session): void {
    const { documentId } = session;
    const closing = (async () => {
      try {
        await flushLog(documentId);
        await flushSave(documentId);
      } catch (err) {
        // Keep the session (and its pending save) in memory so the unsaved edits survive, and try again soon.
        console.error(
          "could not save before closing session:",
          err instanceof Error ? err.message : err,
        );
        this.#retryClose(session);
        return;
      }
      // Someone may have rejoined while we were saving; only retire a session nobody is using.
      if (session.members.size === 0) this.#startGrace(session);
    })().finally(() => this.#closing.delete(documentId));
    this.#closing.set(documentId, closing);
  }

  /**
   * Why an empty session is not dropped at once: a lone editor whose connection blips would otherwise come back
   * to a brand-new session (new id, revision numbers restarted), and their client would have to discard every
   * edit it had not yet sent. Within the grace period they rejoin the same session and catch up instead.
   */
  #startGrace(session: Session): void {
    const { documentId } = session;
    this.#cancelGrace(documentId);
    const timer = setTimeout(() => {
      this.#graceTimers.delete(documentId);
      if (session.members.size === 0 && this.#loaded.get(documentId) === session) {
        this.#loaded.delete(documentId);
      }
    }, this.#graceMs);
    timer.unref(); // an idle session must never keep the process alive
    this.#graceTimers.set(documentId, timer);
  }

  #retryClose(session: Session): void {
    const timer = setTimeout(() => {
      if (session.members.size === 0 && this.#loaded.get(session.documentId) === session) {
        this.#close(session);
      }
    }, CLOSE_RETRY_MS);
    timer.unref();
  }

  #cancelGrace(documentId: string): void {
    const timer = this.#graceTimers.get(documentId);
    if (!timer) return;
    clearTimeout(timer);
    this.#graceTimers.delete(documentId);
  }
}

export const sessions = new SessionStore();
