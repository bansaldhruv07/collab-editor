import type { DeltaJSON } from "@converge/sync-engine";
import { OpLogModel } from "./models.js";

/**
 * The operation log: every edit the server accepts is appended here, a fraction of a second after it is accepted.
 * The document's `content` is only a snapshot, saved every few seconds; the log is what makes the seconds in
 * between survive a crash. On load the log's tail (edits after the snapshot) is replayed on top of the snapshot.
 *
 * Why batched and not one write per edit before acknowledging: awaiting the database inside the edit path would add
 * a round trip to every keystroke and make the server's throughput the database's. The price is a window of
 * FLUSH_MS in which an accepted edit exists only in memory. See ADR 0008.
 */
export const FLUSH_MS = 200;
const FLUSH_RETRY_MS = 1000;

export interface LogEntry {
  seq: number;
  clientId: string;
  /** The sender's own number for the edit. Absent on rows written by earlier releases. */
  clientSeq?: number | undefined;
  userId: string;
  delta: DeltaJSON;
}

interface Pending {
  entries: LogEntry[];
  timer: NodeJS.Timeout | undefined;
  /** Serialises writes: a second flush must not start while the first is in the database. */
  writing: Promise<void> | undefined;
}

const pending = new Map<string, Pending>();

/** Told after every write: `upToSeq` is the last edit now in the database, or `null` if the write failed. */
type FlushListener = (documentId: string, upToSeq: number | null) => void;
let flushListener: FlushListener | undefined;
export const onFlush = (listener: FlushListener): void => {
  flushListener = listener;
};

const logFailure = (err: unknown): void => {
  console.error("could not write the operation log:", err instanceof Error ? err.message : err);
};

/** Retrying after a partial failure re-sends rows that did land. Those come back as duplicate-key errors, which are fine. */
function onlyDuplicates(err: unknown): boolean {
  const asRecord = (value: unknown): Record<string, unknown> =>
    typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const outer = asRecord(err);
  const raw = outer.writeErrors ?? asRecord(outer.cause).writeErrors;
  if (!Array.isArray(raw) || raw.length === 0) return false;
  return raw.every((item) => {
    const entry = asRecord(item);
    return entry.code === 11000 || asRecord(entry.err).code === 11000;
  });
}

function arm(documentId: string, entry: Pending, delayMs: number): void {
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = setTimeout(() => {
    entry.timer = undefined;
    void flushLog(documentId).catch(logFailure);
  }, delayMs);
  entry.timer.unref();
}

/** Remembers an accepted edit. It reaches the database within FLUSH_MS (or when `flushLog` is called). */
export function appendOp(documentId: string, entry: LogEntry): void {
  let buffer = pending.get(documentId);
  if (!buffer) {
    buffer = { entries: [], timer: undefined, writing: undefined };
    pending.set(documentId, buffer);
  }
  buffer.entries.push(entry);
  if (!buffer.timer) arm(documentId, buffer, FLUSH_MS);
}

/** Writes everything buffered for the document. On failure the edits stay buffered and are retried. */
export async function flushLog(documentId: string): Promise<void> {
  const buffer = pending.get(documentId);
  if (!buffer) return;
  if (buffer.timer) clearTimeout(buffer.timer);
  buffer.timer = undefined;
  while (buffer.writing) await buffer.writing.catch(() => undefined);
  const batch = buffer.entries.slice();
  if (batch.length === 0) {
    pending.delete(documentId);
    return;
  }
  const write = (async () => {
    try {
      await OpLogModel.insertMany(
        batch.map((e) => ({
          documentId,
          seq: e.seq,
          clientId: e.clientId,
          ...(e.clientSeq === undefined ? {} : { clientSeq: e.clientSeq }),
          userId: e.userId,
          delta: JSON.stringify(e.delta),
          at: new Date(),
        })),
        { ordered: false },
      );
    } catch (err) {
      if (!onlyDuplicates(err)) {
        arm(documentId, buffer, FLUSH_RETRY_MS);
        flushListener?.(documentId, null);
        throw err;
      }
    }
    flushListener?.(documentId, batch.at(-1)?.seq ?? null);
    buffer.entries.splice(0, batch.length);
    if (buffer.entries.length === 0) pending.delete(documentId);
    else arm(documentId, buffer, FLUSH_MS);
  })();
  buffer.writing = write.then(
    () => undefined,
    () => undefined,
  );
  try {
    await write;
  } finally {
    buffer.writing = undefined;
  }
}

/** For shutdown. Returns how many documents could not be written. */
export async function flushAllLogs(): Promise<number> {
  const results = await Promise.allSettled([...pending.keys()].map((id) => flushLog(id)));
  const failures = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
  failures.forEach((r) => {
    logFailure(r.reason);
  });
  return failures.length;
}

/**
 * The edits after `afterSeq`, in order, stopping at the first gap. A gap means an edit was lost (an unordered write
 * where a later row landed and an earlier one did not); replaying past it would apply edits to the wrong text, so
 * everything from the gap on is ignored and reported through `droppedAfter`.
 */
export async function readTail(
  documentId: string,
  afterSeq: number,
): Promise<{ entries: LogEntry[]; droppedAfter: number | undefined }> {
  const rows = await OpLogModel.find({ documentId, seq: { $gt: afterSeq } })
    .sort({ seq: 1 })
    .lean();
  const entries: LogEntry[] = [];
  let expected = afterSeq + 1;
  for (const row of rows) {
    if (row.seq !== expected) return { entries, droppedAfter: expected - 1 };
    let delta: DeltaJSON;
    try {
      delta = JSON.parse(row.delta) as DeltaJSON;
    } catch {
      return { entries, droppedAfter: expected - 1 };
    }
    entries.push({
      seq: row.seq,
      clientId: row.clientId,
      clientSeq: row.clientSeq,
      userId: row.userId,
      delta,
    });
    expected += 1;
  }
  return { entries, droppedAfter: undefined };
}

/** Deletes edits the snapshot already contains. */
export async function compact(documentId: string, upToSeq: number): Promise<void> {
  await OpLogModel.deleteMany({ documentId, seq: { $lte: upToSeq } });
}

/** Deletes edits after `seq` (used to discard an unusable tail so new edits can reuse those numbers). */
export async function discardAfter(documentId: string, seq: number): Promise<void> {
  await OpLogModel.deleteMany({ documentId, seq: { $gt: seq } });
}

/** Test helper: forget everything buffered for a document without writing it (simulates a crash). */
export function forgetBuffered(documentId: string): void {
  const buffer = pending.get(documentId);
  if (buffer?.timer) clearTimeout(buffer.timer);
  pending.delete(documentId);
}
