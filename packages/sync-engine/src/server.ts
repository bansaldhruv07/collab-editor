import Delta from "quill-delta";
import {
  DEFAULT_LIMITS,
  DEFAULT_MAX_DOCUMENT_LENGTH,
  documentLimits,
  baseLength,
  copyDelta,
  isValidDelta,
  isValidDocument,
  lengthChange,
  toDelta,
  toJSON,
  type Limits,
} from "./delta.js";
import { jsonBytes } from "./split.js";
import { goesFirst, transformPast } from "./ties.js";
import type { ClientOp, DeltaJSON, ReceiveResult, RejectReason, ServerOp } from "./types.js";

export interface ServerOptions {
  /** Document to start from (insert-only). Defaults to an empty document. */
  content?: DeltaJSON;
  /** Revision of `content`. Defaults to 0. */
  revision?: number;
  /** How many recent edits to remember for transforming late arrivals. Older base revisions must resync. */
  historyLimit?: number;
  /** How many clients' last sequence numbers to remember (least recently active forgotten first). */
  clientTableLimit?: number;
  /** Size caps for incoming edits. */
  limits?: Partial<Limits>;
  /**
   * Largest the whole document may grow to (in Delta length: characters plus one per embed). An edit that would
   * push it past this is rejected with "too-large"; an edit that shrinks it is always allowed. Without a cap,
   * many small valid edits could grow one document until loading or syncing it exhausts memory.
   */
  maxDocumentLength?: number;
  /**
   * Largest the document may be once serialised, in UTF-8 bytes. Length alone does not bound it: an image counts
   * as one character however big it is, and the database refuses records over 16 MB.
   */
  maxDocumentBytes?: number;
}

interface HistoryEntry {
  op: ServerOp;
  delta: Delta;
  lengthChange: number;
}

interface ClientRecord {
  seq: number;
  revision: number;
}

const DEFAULT_HISTORY_LIMIT = 1000;
const DEFAULT_CLIENT_TABLE_LIMIT = 10_000;
export const DEFAULT_MAX_DOCUMENT_BYTES = 8_000_000;
const MAX_CLIENT_ID_CHARS = 128;

const rejected = (reason: RejectReason): ReceiveResult => ({ status: "rejected", reason });

const copyOp = (op: ServerOp): ServerOp => ({ ...op, delta: copyDelta(op.delta) });

const isPositiveLimit = (value: number): boolean => Number.isSafeInteger(value) && value >= 1;

/** Shape check for a message that came off the wire. The delta itself is checked separately. */
function isClientOp(value: unknown): value is ClientOp {
  if (typeof value !== "object" || value === null) return false;
  const op = value as Record<string, unknown>;
  return (
    typeof op.clientId === "string" &&
    op.clientId.length > 0 &&
    op.clientId.length <= MAX_CLIENT_ID_CHARS &&
    typeof op.seq === "number" &&
    Number.isSafeInteger(op.seq) &&
    op.seq >= 1 &&
    typeof op.baseRevision === "number" &&
    Number.isSafeInteger(op.baseRevision) &&
    typeof op.delta === "object"
  );
}

/**
 * The single referee for one document. It gives every accepted edit a revision number, so all clients
 * agree on one order. Pure: no sockets, database or clock, so every behavior is unit-testable.
 */
export class ServerDocument {
  #content: Delta;
  #revision: number;
  /** Revision of the state just before `#history[0]`: the oldest state we can transform from. */
  #oldestBase: number;
  #history: HistoryEntry[] = [];
  /** Insertion order doubles as recency: the first key is the least recently active client. */
  #clients = new Map<string, ClientRecord>();
  readonly #historyLimit: number;
  readonly #clientTableLimit: number;
  readonly #limits: Limits;
  readonly #maxDocumentLength: number;
  readonly #maxDocumentBytes: number;
  /** At least the serialised size of the content. Counted exactly only when it nears the limit. */
  #bytes: number;

  constructor(options: ServerOptions = {}) {
    this.#limits = { ...DEFAULT_LIMITS, ...options.limits };
    this.#maxDocumentLength = options.maxDocumentLength ?? DEFAULT_MAX_DOCUMENT_LENGTH;
    if (!isPositiveLimit(this.#maxDocumentLength)) {
      throw new RangeError("maxDocumentLength must be a positive integer");
    }
    const content = options.content ?? { ops: [] };
    if (
      !isValidDocument(content, { ...documentLimits(this.#maxDocumentLength), ...options.limits })
    ) {
      throw new RangeError("content must be an insert-only delta");
    }
    this.#content = toDelta(content);
    this.#maxDocumentBytes = options.maxDocumentBytes ?? DEFAULT_MAX_DOCUMENT_BYTES;
    if (!isPositiveLimit(this.#maxDocumentBytes)) {
      throw new RangeError("maxDocumentBytes must be a positive integer");
    }
    this.#bytes = jsonBytes(this.#content.ops);
    this.#revision = options.revision ?? 0;
    this.#oldestBase = this.#revision;
    this.#historyLimit = options.historyLimit ?? DEFAULT_HISTORY_LIMIT;
    this.#clientTableLimit = options.clientTableLimit ?? DEFAULT_CLIENT_TABLE_LIMIT;
    if (!Number.isSafeInteger(this.#revision) || this.#revision < 0) {
      throw new RangeError("revision must be a non-negative integer");
    }
    if (!isPositiveLimit(this.#historyLimit))
      throw new RangeError("historyLimit must be a positive integer");
    if (!isPositiveLimit(this.#clientTableLimit)) {
      throw new RangeError("clientTableLimit must be a positive integer");
    }
  }

  get revision(): number {
    return this.#revision;
  }

  get content(): Delta {
    return this.#content;
  }

  snapshot(): { revision: number; content: DeltaJSON } {
    return { revision: this.#revision, content: toJSON(this.#content) };
  }

  /**
   * Edits a client is missing after `revision`, in order. `null` means that revision is older than the
   * remembered history, so the client must reload the whole document instead.
   */
  opsSince(revision: number): ServerOp[] | null {
    if (revision < this.#oldestBase || revision > this.#revision) return null;
    return this.#history.slice(revision - this.#oldestBase).map((entry) => copyOp(entry.op));
  }

  /** Accepts anything a socket might deliver. Never throws: bad input comes back as a rejection. */
  receive(input: unknown): ReceiveResult {
    if (!isClientOp(input)) return rejected("malformed");
    try {
      return this.#receiveValid(input);
    } catch {
      // Defensive and believed unreachable after validation. State changes only in #apply, which runs last.
      return rejected("malformed");
    }
  }

  #receiveValid(op: ClientOp): ReceiveResult {
    const early = this.#checkSequence(op) ?? this.#checkBase(op);
    if (early) return early;
    if (!isValidDelta(op.delta, this.#limits)) return rejected("invalid-delta");

    const edit = toDelta(op.delta);
    const concurrent = this.#history.slice(op.baseRevision - this.#oldestBase);
    if (baseLength(edit) > this.#lengthAt(concurrent)) return rejected("invalid-delta");

    // Edits already ordered by the server win formatting clashes. Who goes first at an insert tie is `goesFirst`'s call.
    const transformed = concurrent.reduce(
      (acc, entry) =>
        transformPast(acc, entry.delta, goesFirst(op.clientId, entry.op.clientId), true),
      edit,
    );
    const growth = lengthChange(transformed);
    if (growth > 0 && this.#content.length() + growth > this.#maxDocumentLength) {
      return rejected("too-large");
    }
    const added = jsonBytes(transformed.ops);
    if (this.#overByteLimit(transformed, added)) return rejected("too-large");
    this.#bytes += added;
    return { status: "applied", op: this.#apply(op, transformed) };
  }

  /** An edit that only removes is always allowed, so a full document can be made smaller. */
  #overByteLimit(edit: Delta, added: number): boolean {
    if (this.#bytes + added <= this.#maxDocumentBytes) return false;
    if (edit.ops.every((op) => op.insert === undefined && op.attributes === undefined))
      return false;
    this.#bytes = jsonBytes(this.#content.ops);
    return this.#bytes + added > this.#maxDocumentBytes;
  }

  #checkSequence(op: ClientOp): ReceiveResult | undefined {
    const known = this.#clients.get(op.clientId);
    if (!known) return undefined; // First time we see this client: trust its starting seq.
    if (op.seq === known.seq) return { status: "duplicate", revision: known.revision };
    if (op.seq < known.seq) return { status: "stale" };
    return op.seq === known.seq + 1 ? undefined : rejected("gap");
  }

  #checkBase(op: ClientOp): ReceiveResult | undefined {
    const base = op.baseRevision;
    if (base < 0 || base > this.#revision) return rejected("invalid-base");
    return base < this.#oldestBase ? rejected("resync-required") : undefined;
  }

  /** Length of the document as it was at the client's base revision (undo the later edits' growth). */
  #lengthAt(concurrent: HistoryEntry[]): number {
    const laterChange = concurrent.reduce((sum, entry) => sum + entry.lengthChange, 0);
    return this.#content.length() - laterChange;
  }

  #apply(op: ClientOp, delta: Delta): ServerOp {
    this.#content = this.#content.compose(delta);
    this.#revision += 1;
    const serverOp: ServerOp = {
      revision: this.#revision,
      clientId: op.clientId,
      seq: op.seq,
      delta: toJSON(delta),
    };
    this.#history.push({ op: serverOp, delta, lengthChange: lengthChange(delta) });
    this.#rememberClient(op.clientId, op.seq);
    this.#trim();
    return copyOp(serverOp);
  }

  #rememberClient(clientId: string, seq: number): void {
    this.#clients.delete(clientId); // re-insert so this client becomes the most recent
    this.#clients.set(clientId, { seq, revision: this.#revision });
    while (this.#clients.size > this.#clientTableLimit) {
      const oldest = this.#clients.keys().next();
      if (oldest.done) break;
      this.#clients.delete(oldest.value);
    }
  }

  #trim(): void {
    const excess = this.#history.length - this.#historyLimit;
    if (excess <= 0) return;
    this.#history.splice(0, excess);
    this.#oldestBase += excess;
  }
}
