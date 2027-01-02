import {
  DEFAULT_MAX_DOCUMENT_BYTES,
  DEFAULT_MAX_DOCUMENT_LENGTH,
  MAX_EDIT_BYTES,
  changeBetween,
  jsonBytes,
  repairTables,
  splitDelta,
  toDelta,
  toJSON,
  type ServerOp,
} from "@converge/sync-engine";
import type { Server, Socket } from "socket.io";
import { randomUUID } from "node:crypto";
import { appendOp, flushLog } from "../oplog.js";
import { flushSave, scheduleSave, type SaveRequest, type Saver } from "../persistence.js";
import * as schemas from "../socketSchemas.js";
import { dataOf, deny, guarded } from "../socketGuard.js";
import type { Session } from "./sessions.js";
import {
  RESERVED_CLIENT_ID,
  claimClient,
  parseStoredContent,
  rememberApplied,
  retireClient,
  sessions,
} from "./sessions.js";

/** A client with this many unsent messages queued is too slow to keep up. It is dropped and can catch up on reconnect. */
const MAX_QUEUED_WRITES = 200;

/**
 * Why a snapshot is being sent. "join" means the client just (re)joined the live session and may keep its
 * pending edits and catch up; the other two mean its revision numbers are unusable and it must start over.
 */
export type StateReason = "join" | "stale-session" | "too-old";

export function sendState(socket: Socket, session: Session, reason: StateReason): void {
  const { revision, content } = session.doc.snapshot();
  socket.emit("sync:state", {
    documentId: session.documentId,
    sessionId: session.id,
    reason,
    revision,
    content,
    savedRevision: session.savedRevision,
  });
}

/** Tells a document's editors how far their edits are safe in the database, or that writing them is failing. */
export function reportFlush(io: Server, documentId: string, upToSeq: number | null): void {
  const session = sessions.get(documentId);
  if (!session) return;
  const about = { documentId, sessionId: session.id };
  if (upToSeq === null) {
    io.to(documentId).emit("sync:save-failed", about);
    return;
  }
  session.savedRevision = Math.max(session.savedRevision, upToSeq - session.firstSeq);
  io.to(documentId).emit("sync:saved", { ...about, revision: session.savedRevision });
}

/**
 * Sends to everyone in the room except sockets that have fallen too far behind. Delivering to a slow
 * client would make the server buffer without limit, so that client is disconnected instead.
 */
function fanOut(io: Server, session: Session, ops: ServerOp[]): void {
  const message = { documentId: session.documentId, sessionId: session.id, ops };
  const ids = io.sockets.adapter.rooms.get(session.documentId) ?? new Set<string>();
  for (const id of ids) {
    const target = io.sockets.sockets.get(id);
    if (!target) continue;
    if (queuedWrites(target) > MAX_QUEUED_WRITES) {
      target.disconnect(true);
      continue;
    }
    target.emit("sync:ops", message);
  }
}

/** engine.io keeps unsent packets in `writeBuffer`. Its typings mark it private, but it is the only queue-depth signal. */
function queuedWrites(socket: Socket): number {
  return (socket.conn as unknown as { writeBuffer: unknown[] }).writeBuffer.length;
}

function currentSession(
  socket: Socket,
  documentId: string,
  sessionId: string,
): Session | undefined {
  const session = sessions.get(documentId);
  if (!session) {
    deny(socket, documentId, "unavailable");
    return undefined;
  }
  if (session.id !== sessionId) {
    // The client's revision numbers belong to a session that no longer exists: it must start over.
    sendState(socket, session, "stale-session");
    return undefined;
  }
  return session;
}

/** Everything that must happen after the engine accepts an edit, whoever made it: tell the room, schedule a save. */
function afterApplied(io: Server, session: Session, editor: Saver, op: ServerOp): void {
  session.lastEditor = editor;
  // Edits the server makes itself (a restore, mending a table) are nobody's typing.
  if (op.clientId !== RESERVED_CLIENT_ID) session.editors.set(editor.userId, editor);
  session.logSeq += 1;
  rememberApplied(session.applied, op.clientId, { userId: editor.userId, seq: op.seq });
  appendOp(session.documentId, {
    seq: session.logSeq,
    clientId: op.clientId,
    clientSeq: op.seq,
    userId: editor.userId,
    delta: op.delta,
  });
  fanOut(io, session, [op]);
  scheduleSave(io, editor, session.documentId, () => saveRequest(session));
}

/**
 * Two people's edits always merge into one text, but not always into a sound table (a column added while a row is
 * added leaves a row a cell short). Mended here and nowhere else, as one more edit that everyone receives.
 */
function mendTables(io: Server, session: Session, editor: Saver): void {
  const fix = repairTables(session.doc.content);
  // If the document is too full for the extra cells, it stays as it is: uneven is better than refusing the edit.
  if (fix) applyInPieces(io, session, editor, toDelta(fix));
}

/** What to write to the database for this session right now. Produced at save time, so it holds every edit so far. */
function saveRequest(session: Session): SaveRequest {
  const pending = session.pendingVersion;
  const editors = [...session.editors.values()];
  return {
    editors,
    onSaved: () => {
      for (const editor of editors) {
        // Unless they have typed again since: then they are still waiting to be noted.
        if (session.editors.get(editor.userId) === editor) session.editors.delete(editor.userId);
      }
    },
    documentId: session.documentId,
    content: JSON.stringify(session.doc.snapshot().content),
    htmlContent: session.html,
    // The snapshot is produced right now, so it contains exactly the edits up to this number.
    seq: session.logSeq,
    appliedSeqs: [...session.applied].map(([clientId, entry]) => ({ clientId, ...entry })),
    ...(pending?.label !== undefined ? { label: pending.label } : {}),
    ...(pending?.skip ? { skipVersion: true } : {}),
    ...(pending?.force ? { forceVersion: true } : {}),
  };
}

/** The document as it is right now, including edits not yet saved. Loads the session if nobody has the document open. */
export async function readLiveContent(
  documentId: string,
): Promise<{ content: string; html: string }> {
  const memberId = `server-read:${randomUUID()}`;
  const session = await sessions.join(documentId, memberId);
  try {
    return { content: JSON.stringify(session.doc.snapshot().content), html: session.html };
  } finally {
    sessions.leave(documentId, memberId);
  }
}

export interface ServerEditOptions {
  /** Name for the version this save creates (used by named saves). */
  label?: string;
  /** Do not create a version for this change (a restore records its own "before" version instead). */
  skipVersion?: boolean;
  /** Always create a version (an explicit save). */
  forceVersion?: boolean;
  /** Rendered HTML to store alongside, for the version preview. */
  html?: string;
}

export type ServerEditResult =
  | { status: "applied"; previous: { content: string; html: string } }
  | { status: "failed"; reason: "invalid-content" | "too-large" | "rejected" };

type Change = Parameters<typeof toJSON>[0];

/** Over a limit and bigger than what is there now. Making an oversized document smaller is always fine. */
function isTooLarge(target: Change, current: Change): boolean {
  if (target.length() <= current.length() && jsonBytes(target.ops) <= jsonBytes(current.ops)) {
    return false;
  }
  return (
    target.length() > DEFAULT_MAX_DOCUMENT_LENGTH ||
    jsonBytes(target.ops) > DEFAULT_MAX_DOCUMENT_BYTES
  );
}

/**
 * Sends one large change as several edits that each fit in a message, all in the same turn of the event loop, so
 * nobody else's edit can land between them. Returns why it failed, if it did.
 */
function applyInPieces(
  io: Server,
  session: Session,
  editor: Saver,
  change: Change,
): "too-large" | "rejected" | undefined {
  for (const piece of splitDelta(change, { maxBytes: MAX_EDIT_BYTES, maxOps: 4000 })) {
    session.serverSeq += 1;
    const result = session.doc.receive({
      clientId: RESERVED_CLIENT_ID,
      seq: session.serverSeq,
      baseRevision: session.doc.revision,
      delta: toJSON(piece),
    });
    if (result.status !== "applied") {
      return result.status === "rejected" && result.reason === "too-large"
        ? "too-large"
        : "rejected";
    }
    afterApplied(io, session, editor, result.op);
  }
  return undefined;
}

/**
 * Makes the document equal `storedContent` the same way an editor would: as one ordinary edit (the difference between
 * the live text and the target), through the live session, which is loaded if nobody has the document open. So
 * everyone connected sees it, it goes into the operation log, and the session's own saves cannot overwrite it.
 * Nothing else may write a document's content: a direct database write would leave logged edits that replay onto
 * the wrong text. The change is saved before this returns.
 */
export async function applyServerEdit(
  io: Server,
  documentId: string,
  storedContent: string,
  editor: Saver,
  options: ServerEditOptions = {},
): Promise<ServerEditResult> {
  let target;
  try {
    target = toDelta(parseStoredContent(storedContent));
  } catch {
    return { status: "failed", reason: "invalid-content" };
  }
  const memberId = `server-edit:${randomUUID()}`;
  const session = await sessions.join(documentId, memberId);
  try {
    const previous = {
      content: JSON.stringify(session.doc.snapshot().content),
      html: session.html,
    };
    // Checked before anything else: nothing is half done, and no time is spent comparing what will be refused.
    if (isTooLarge(target, session.doc.content)) return { status: "failed", reason: "too-large" };
    const change = changeBetween(session.doc.content, target);
    session.pendingVersion = {
      ...(options.label !== undefined ? { label: options.label } : {}),
      ...(options.skipVersion ? { skip: true } : {}),
      ...(options.forceVersion ? { force: true } : {}),
    };
    if (options.html !== undefined) session.html = options.html;
    // A save through the API is this person's edit; a restore is recorded as a restore instead.
    if (change.ops.length > 0 && !options.skipVersion) session.editors.set(editor.userId, editor);
    if (change.ops.length > 0) {
      const failure = applyInPieces(io, session, editor, change);
      if (failure) return { status: "failed", reason: failure };
      mendTables(io, session, editor);
    } else {
      scheduleSave(io, editor, documentId, () => saveRequest(session));
    }
    await flushLog(documentId);
    await flushSave(documentId);
    return { status: "applied", previous };
  } finally {
    session.pendingVersion = undefined; // also when saving failed: it must not leak into later saves of typing
    sessions.leave(documentId, memberId);
  }
}

/** A catch-up reply bigger than this is replaced by a full snapshot (history can hold up to 1000 edits of up to 1 MB each). */
const MAX_CATCH_UP_CHARS = 1_000_000;

function serializedSize(ops: unknown[]): number {
  let total = 0;
  for (const op of ops) {
    total += JSON.stringify(op).length;
    if (total > MAX_CATCH_UP_CHARS) break; // no need to measure the rest
  }
  return total;
}

interface OpPayload {
  documentId: string;
  sessionId: string;
  op: unknown;
}

function handleOp(io: Server, socket: Socket, payload: OpPayload): void {
  const session = currentSession(socket, payload.documentId, payload.sessionId);
  if (!session) return;
  const me = dataOf(socket);
  const sentAs = typeof payload.op === "object" && payload.op !== null ? payload.op : {};
  const clientId = (sentAs as { clientId?: unknown }).clientId;
  if (typeof clientId === "string" && !claimClient(session, clientId, me.userId)) {
    socket.emit("sync:reject", {
      documentId: session.documentId,
      sessionId: session.id,
      reason: "forbidden-client",
    });
    return;
  }
  const result = session.doc.receive(payload.op);
  switch (result.status) {
    case "applied": {
      const editor = { userId: me.userId, name: me.name };
      afterApplied(io, session, editor, result.op);
      mendTables(io, session, editor);
      return;
    }
    case "duplicate": {
      // The ack was lost. Send the original again; the client recognises its own edit as the acknowledgement.
      const original = session.doc.opsSince(result.revision - 1)?.[0];
      if (original)
        socket.emit("sync:ops", {
          documentId: session.documentId,
          sessionId: session.id,
          ops: [original],
        });
      return;
    }
    case "stale":
    case "rejected": {
      const reason = result.status === "stale" ? "stale" : result.reason;
      socket.emit("sync:reject", { documentId: session.documentId, sessionId: session.id, reason });
      return;
    }
  }
}

export function registerSyncEvents(io: Server, socket: Socket): void {
  guarded(socket, "sync:op", schemas.syncOpSchema, "writer", (payload) => {
    handleOp(io, socket, payload);
  });

  guarded(socket, "sync:catch-up", schemas.catchUpSchema, "member", (payload) => {
    const session = currentSession(socket, payload.documentId, payload.sessionId);
    if (!session) return;
    const ops = session.doc.opsSince(payload.revision);
    // Too old, ahead of us, or so much history that replaying it costs more than one snapshot: start over from a snapshot.
    if (ops === null || serializedSize(ops) > MAX_CATCH_UP_CHARS)
      sendState(socket, session, "too-old");
    else socket.emit("sync:ops", { documentId: session.documentId, sessionId: session.id, ops });
  });

  // A returning tab's unsent work is about to be sent again under a new id: say how much of it already arrived.
  guarded(socket, "sync:recover", schemas.recoverSchema, "writer", (payload) => {
    const session = currentSession(socket, payload.documentId, payload.sessionId);
    if (!session) return;
    socket.emit("sync:recover", {
      documentId: session.documentId,
      sessionId: session.id,
      clientId: payload.clientId,
      seq: retireClient(session, payload.clientId, dataOf(socket).userId),
    });
  });

  // "Retry" after a failed write, rather than waiting for the automatic one.
  guarded(socket, "sync:flush", schemas.documentOnlySchema, "writer", ({ documentId }) => {
    flushLog(documentId).catch((err: unknown) => {
      console.error("could not write the operation log:", err instanceof Error ? err.message : err);
    });
  });

  guarded(socket, "sync:html", schemas.syncHtmlSchema, "writer", (payload) => {
    const session = currentSession(socket, payload.documentId, payload.sessionId);
    // Only accepted for the exact revision it was rendered from, so stale HTML cannot overwrite newer text.
    if (session?.doc.revision === payload.revision) session.html = payload.html;
  });
}
