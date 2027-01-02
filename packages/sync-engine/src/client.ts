import Delta from "quill-delta";
import {
  baseLength,
  documentLimits,
  isValidDelta,
  isValidDocument,
  toDelta,
  toJSON,
} from "./delta.js";
import { jsonBytes, splitDelta, type EditBudget } from "./split.js";
import { goesFirst, transformPast } from "./ties.js";
import type { ClientOp, ClientState, DeltaJSON, ServerOp } from "./types.js";

export interface ClientOptions {
  /** Unique per browser session/tab. The server uses it with `seq` to spot duplicates. Never reuse one. */
  clientId: string;
  /** Revision of `content` on the server. */
  revision: number;
  /** Document at that revision (insert-only). */
  content: DeltaJSON;
  /** Largest single edit to send, so that it fits in one message. Bigger ones are sent in pieces. */
  maxEditBytes?: number;
  maxEditOps?: number;
}

/** Comfortably under the server's 1 MB message limit, leaving room for the envelope around the edit. */
export const MAX_EDIT_BYTES = 500_000;
const MAX_EDIT_OPS = 4000;

export type ReceiveOutcome =
  /** Someone else's edit. Apply `remote` to the editor (it is already adjusted for our pending edits). */
  | { kind: "remote"; remote: DeltaJSON }
  /** The server accepted our in-flight edit. `send`, if present, is the next edit to transmit. */
  | { kind: "ack"; send?: ClientOp }
  /** Already processed: ignore. */
  | { kind: "duplicate" }
  /** We missed revisions. Ask the server for everything after `expected - 1`. */
  | { kind: "gap"; expected: number }
  /** Protocol violation. The caller should reload the document and start a new client. */
  | { kind: "error"; reason: string };

/** Later typing, waiting for the edit in flight to be acknowledged. */
interface Waiting {
  delta: Delta;
  /** At least the size of `delta` as JSON. */
  bytes: number;
}

interface Pending {
  seq: number;
  baseRevision: number;
  /** Exactly what the server was (or will be) sent. Changes only through `rebase`. */
  sent: Delta;
  /** The same edit rewritten for the remote edits we have since seen. It always fits the current revision. */
  adjusted: Delta;
}

/**
 * One user's view of the document. Holds at most one edit "in flight" (sent, not yet acknowledged) plus
 * a buffer of later typing, kept as one or more pieces that each fit in a message. Remote edits are
 * transformed past all of them so they land in the right place.
 */
export class SyncClient {
  readonly clientId: string;
  #content: Delta;
  #revision: number;
  #lastSeq = 0;
  #inflight: Pending | null = null;
  #buffer: Waiting[] = [];
  readonly #budget: EditBudget;

  constructor(options: ClientOptions) {
    if (!isValidDocument(options.content))
      throw new RangeError("content must be an insert-only delta");
    this.clientId = options.clientId;
    this.#revision = options.revision;
    this.#content = toDelta(options.content);
    this.#budget = {
      maxBytes: options.maxEditBytes ?? MAX_EDIT_BYTES,
      maxOps: options.maxEditOps ?? MAX_EDIT_OPS,
    };
  }

  /** What the user currently sees: the server state plus our own unacknowledged edits. */
  get content(): Delta {
    return this.#content;
  }

  /** The last server revision we have incorporated. */
  get revision(): number {
    return this.#revision;
  }

  get state(): ClientState {
    if (!this.#inflight) return "synced";
    return this.#buffer.length > 0 ? "awaiting-ack-with-buffer" : "awaiting-ack";
  }

  /**
   * The unacknowledged edit, for keeping a copy outside this object: its number, the edit as it applies to the current
   * revision, and how many further pieces of typing are waiting behind it. `null` when everything is acknowledged.
   */
  get pending(): { seq: number; delta: DeltaJSON; waiting: number } | null {
    if (!this.#inflight) return null;
    return {
      seq: this.#inflight.seq,
      delta: toJSON(this.#inflight.adjusted),
      waiting: this.#buffer.length,
    };
  }

  /**
   * The user typed. Returns the edit to send now, or `null` if one is already in flight (it will be buffered).
   * A very large edit is cut into pieces: the first is returned, the rest follow one per acknowledgement.
   */
  edit(delta: DeltaJSON): ClientOp | null {
    // Checked against whole-document limits: an edit too big for one message is cut into pieces below.
    if (!isValidDelta(delta, documentLimits())) throw new RangeError("invalid delta");
    const change = toDelta(delta);
    if (baseLength(change) > this.#content.length())
      throw new RangeError("edit does not fit the document");
    if (change.ops.length === 0) return null; // nothing happened, so nothing to send or number
    this.#content = this.#content.compose(change);

    for (const piece of splitDelta(change, this.#budget)) this.#enqueue(piece);
    if (this.#inflight) return null;
    return this.#sendNext() ?? null;
  }

  /** After a reconnect: the edit to send again (same `seq`, so the server can recognise a repeat). */
  resend(): ClientOp | null {
    return this.#inflight ? this.#toOp(this.#inflight) : null;
  }

  /**
   * Use after the server answers `resync-required`: our in-flight edit was based on a revision the server no
   * longer remembers. Catch up on remote edits first, then call this to resend the same edit (same `seq`)
   * rewritten for the current revision. Safe even if the original arrives later: the server applies whichever
   * comes first and treats the other as a duplicate.
   */
  rebase(): ClientOp | null {
    if (!this.#inflight) return null;
    this.#inflight.baseRevision = this.#revision;
    this.#inflight.sent = this.#inflight.adjusted;
    return this.#toOp(this.#inflight);
  }

  /** Feed every server edit in revision order, including our own (which acts as the acknowledgement). */
  receive(op: ServerOp): ReceiveOutcome {
    if (op.revision <= this.#revision) return { kind: "duplicate" };
    if (op.revision > this.#revision + 1) return { kind: "gap", expected: this.#revision + 1 };
    if (!isValidDelta(op.delta)) return { kind: "error", reason: "invalid delta from server" };
    if (op.clientId !== this.clientId) return this.#receiveRemote(op);
    if (this.#inflight?.seq === op.seq) return this.#receiveAck(op);
    return { kind: "error", reason: "server sent an edit of ours that we did not send" };
  }

  #receiveAck(op: ServerOp): ReceiveOutcome {
    this.#revision = op.revision;
    this.#inflight = null;
    const next = this.#sendNext();
    return next ? { kind: "ack", send: next } : { kind: "ack" };
  }

  /** Adds to the last waiting piece while it still fits in one message, otherwise starts a new one. */
  #enqueue(delta: Delta): void {
    const bytes = jsonBytes(delta.ops);
    const last = this.#buffer.at(-1);
    if (last && last.bytes + bytes <= this.#budget.maxBytes) {
      last.delta = last.delta.compose(delta);
      last.bytes += bytes;
    } else {
      this.#buffer.push({ delta, bytes });
    }
  }

  /** Puts the oldest waiting piece in flight. It is already adjusted for everything up to this revision. */
  #sendNext(): ClientOp | undefined {
    const next = this.#buffer.shift();
    if (!next) return undefined;
    this.#inflight = this.#newPending(next.delta);
    return this.#toOp(this.#inflight);
  }

  #receiveRemote(op: ServerOp): ReceiveOutcome {
    // The server ordered this edit before our pending ones, so it wins formatting clashes. At an insert tie `goesFirst`
    // decides, the same way the server will when our edit reaches it.
    // Everything is computed first and committed only if the result fits, so a bad edit changes nothing.
    const oursFirst = goesFirst(this.clientId, op.clientId);
    let remote = toDelta(op.delta);
    let adjustedInflight: Delta | undefined;
    if (this.#inflight) {
      const inflight = this.#inflight.adjusted;
      adjustedInflight = transformPast(inflight, remote, oursFirst, true);
      remote = transformPast(remote, inflight, !oursFirst, false);
    }
    const adjustedBuffer = this.#buffer.map(({ delta, bytes }) => {
      const adjusted = transformPast(delta, remote, oursFirst, true);
      remote = transformPast(remote, delta, !oursFirst, false);
      // Transforming can only add a few skips, far inside the margin below the message limit.
      return { delta: adjusted, bytes };
    });
    if (baseLength(remote) > this.#content.length()) {
      return { kind: "error", reason: "remote edit does not fit our document" };
    }
    if (this.#inflight && adjustedInflight) this.#inflight.adjusted = adjustedInflight;
    this.#buffer = adjustedBuffer;
    this.#content = this.#content.compose(remote);
    this.#revision = op.revision;
    return { kind: "remote", remote: toJSON(remote) };
  }

  #newPending(delta: Delta): Pending {
    this.#lastSeq += 1;
    return { seq: this.#lastSeq, baseRevision: this.#revision, sent: delta, adjusted: delta };
  }

  #toOp(pending: Pending): ClientOp {
    return {
      clientId: this.clientId,
      seq: pending.seq,
      baseRevision: pending.baseRevision,
      delta: toJSON(pending.sent),
    };
  }
}
