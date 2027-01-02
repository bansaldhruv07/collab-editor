import type { Server } from "socket.io";
import { announceActivity, noteEditing } from "../utils/activityLogger.js";
import { DocumentModel } from "./models.js";
import { compact, flushAllLogs } from "./oplog.js";
import { plainTextOf } from "./plainText.js";
import { addVersion, autoVersionDue } from "./versions.js";

/** Wait this long after the last edit before saving, so typing does not hammer the database. */
const SAVE_DEBOUNCE_MS = 2000;
/** But never wait longer than this since the first unsaved edit: continuous typing must still be saved. */
const SAVE_MAX_WAIT_MS = 10_000;
/** After a failed save, try again this soon. */
const SAVE_RETRY_MS = 5000;

export interface SaveRequest {
  documentId: string;
  content: string;
  htmlContent?: string | undefined;
  /** The operation-log number of the last edit this content contains. Edits up to it need not be replayed. */
  seq?: number | undefined;
  /** The last edit of each recent editing tab that this content includes. */
  appliedSeqs?: { clientId: string; userId: string; seq: number }[] | undefined;
  /** Name for the version this save creates. */
  label?: string | undefined;
  /** Save the content without adding a version. */
  skipVersion?: boolean | undefined;
  /** Add a version even if one was made recently (an explicit save, as opposed to typing). */
  forceVersion?: boolean | undefined;
  /** Everyone whose editing this content holds for the first time, for the activity feed. */
  editors?: Saver[] | undefined;
  /** Called once the content is in the database. */
  onSaved?: (() => void) | undefined;
}

export interface Saver {
  userId: string;
  name: string;
}

export type Persist = (io: Server, saver: Saver, request: SaveRequest) => Promise<void>;

interface PendingSave {
  timer: NodeJS.Timeout | undefined;
  io: Server;
  saver: Saver;
  /** Evaluated when the save actually runs, so a burst of edits serialises the document once, not per edit. */
  produce: () => SaveRequest;
  persist: Persist;
  /** Counts schedules, so a save can tell whether newer edits arrived while it was writing. */
  version: number;
  firstScheduledAt: number;
}

const pending = new Map<string, PendingSave>();

const logFailure = (err: unknown): void => {
  console.error("save failed:", err instanceof Error ? err.message : err);
};

function arm(documentId: string, entry: PendingSave, delayMs: number): void {
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = setTimeout(() => {
    void runSave(documentId, entry);
  }, delayMs);
}

/**
 * Debounce with a ceiling: save 2 s after the last edit, but at most 10 s after the first unsaved one.
 * Only the newest request matters, so each call replaces the previous one.
 */
export function scheduleSave(
  io: Server,
  saver: Saver,
  documentId: string,
  produce: () => SaveRequest,
  persist: Persist = persistDocument,
): void {
  const now = Date.now();
  const existing = pending.get(documentId);
  const entry: PendingSave = existing ?? {
    timer: undefined,
    io,
    saver,
    produce,
    persist,
    version: 0,
    firstScheduledAt: now,
  };
  Object.assign(entry, { io, saver, produce, persist, version: entry.version + 1 });
  pending.set(documentId, entry);
  const untilCeiling = entry.firstScheduledAt + SAVE_MAX_WAIT_MS - now;
  arm(documentId, entry, Math.max(0, Math.min(SAVE_DEBOUNCE_MS, untilCeiling)));
}

/** Writes the current request. On failure the request is kept and retried; it is never forgotten. */
async function writePending(documentId: string, entry: PendingSave): Promise<void> {
  const version = entry.version;
  try {
    await entry.persist(entry.io, entry.saver, entry.produce());
  } catch (err) {
    if (entry.version === version) arm(documentId, entry, SAVE_RETRY_MS);
    throw err;
  }
  if (entry.version === version) {
    if (entry.timer) clearTimeout(entry.timer);
    pending.delete(documentId);
  } else {
    entry.firstScheduledAt = Date.now(); // newer edits arrived while writing: they start a fresh window
  }
}

async function runSave(documentId: string, entry: PendingSave): Promise<void> {
  try {
    await writePending(documentId, entry);
  } catch (err) {
    logFailure(err);
  }
}

/** Writes any waiting save right now. Used before a live session is dropped, so no edits are lost. */
export async function flushSave(documentId: string): Promise<void> {
  const entry = pending.get(documentId);
  if (!entry) return;
  if (entry.timer) clearTimeout(entry.timer);
  await writePending(documentId, entry);
}

/** For shutdown: write everything that is waiting. Returns how many saves failed. */
export async function flushAll(): Promise<number> {
  const logFailures = await flushAllLogs(); // the log first: it is what recovers edits newer than the snapshot
  const results = await Promise.allSettled([...pending.keys()].map((id) => flushSave(id)));
  const failures = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
  failures.forEach((r) => {
    logFailure(r.reason);
  });
  return failures.length + logFailures;
}

/**
 * Writes the request to the database. No permission check here: the content comes from the server's own session,
 * and every edit in it was authorised when it was accepted. (Checking the last editor's current access would
 * throw away valid edits whenever that person was removed within the debounce window.)
 */
export async function persistDocument(
  io: Server,
  saver: Saver,
  request: SaveRequest,
): Promise<void> {
  const doc = await DocumentModel.findById(request.documentId);
  if (!doc || doc.deleted === true) return;

  const htmlContent = request.htmlContent ?? "";
  if (request.content !== doc.content && request.skipVersion !== true) {
    const wantsVersion =
      request.forceVersion === true ||
      (request.label ?? "") !== "" ||
      (await autoVersionDue(request.documentId, new Date()));
    if (wantsVersion) {
      await addVersion(request.documentId, {
        content: request.content,
        htmlContent,
        savedBy: saver.userId,
        savedAt: new Date(),
        label: request.label ?? "",
      });
    }
  }
  doc.content = request.content;
  doc.htmlContent = htmlContent;
  doc.plainText = plainTextOf(request.content);
  if (request.seq !== undefined) doc.snapshotSeq = request.seq;
  if (request.appliedSeqs !== undefined) doc.appliedSeqs = request.appliedSeqs;
  doc.lastEditedBy = saver.userId;
  let news = false;
  for (const editor of request.editors ?? []) {
    news = noteEditing(doc, { _id: editor.userId, name: editor.name }) || news;
  }
  await doc.save();
  request.onSaved?.();
  // The snapshot now contains these edits, so the log no longer needs them. Failing to delete them is harmless.
  if (request.seq !== undefined) await compact(request.documentId, request.seq).catch(logFailure);
  io.to(request.documentId).emit("document-saved", {
    savedAt: doc.updatedAt,
    savedBy: saver.name,
  });
  if (news) announceActivity(io, request.documentId);
}
