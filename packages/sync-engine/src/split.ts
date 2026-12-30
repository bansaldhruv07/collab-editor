import Delta from "quill-delta";
import type { Op } from "quill-delta";

/**
 * Cuts one large edit into several small ones that, applied one after the other, do exactly the same thing.
 * A message has a size limit, so without this a big paste could never be delivered at all.
 */
export interface EditBudget {
  /** Largest size of one edit's JSON, in UTF-8 bytes. */
  maxBytes: number;
  /** Most steps one edit may have. */
  maxOps: number;
}

/** UTF-8 bytes this code point takes inside a JSON string. */
function escapedBytes(code: number): number {
  if (code === 34 || code === 92) return 2; // " and \
  if (code < 32)
    return code === 8 || code === 9 || code === 10 || code === 12 || code === 13 ? 2 : 6;
  if (code < 0x80) return 1;
  if (code < 0x800) return 2;
  if (code >= 0xd800 && code <= 0xdfff) return 6; // half of a pair on its own is written as \udxxx
  return code < 0x10000 ? 3 : 4;
}

/** Size of a value once serialised to JSON, in UTF-8 bytes. */
export function jsonBytes(value: unknown): number {
  const json = JSON.stringify(value);
  let total = 0;
  for (const char of json) {
    const code = char.codePointAt(0) ?? 0;
    total += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return total;
}

/** The longest prefix of `text`, from `from`, that fits in `room` bytes. Always at least one whole character. */
function takeChunk(text: string, from: number, room: number): { end: number; bytes: number } {
  let end = from;
  let bytes = 0;
  while (end < text.length) {
    const code = text.codePointAt(end) ?? 0;
    const cost = escapedBytes(code);
    if (bytes + cost > room && end > from) break;
    bytes += cost;
    end += code > 0xffff ? 2 : 1; // never cut a surrogate pair in half
  }
  return { end, bytes };
}

/** Collects steps into pieces. Each new piece starts by skipping what the earlier pieces produced. */
class Pieces {
  readonly #budget: EditBudget;
  readonly #done: Delta[] = [];
  #piece = new Delta();
  #bytes = 2; // the brackets around the steps
  #steps = 0;
  /** Position in the document as it is after every step taken so far. */
  #position = 0;

  constructor(budget: EditBudget) {
    this.#budget = budget;
  }

  get room(): number {
    return this.#budget.maxBytes - this.#bytes;
  }

  /** Starts a new piece if `bytes` more would not fit. An empty piece takes anything, so progress is certain. */
  makeRoom(bytes: number): void {
    if (this.#steps === 0) return;
    if (bytes <= this.room && this.#steps < this.#budget.maxOps) return;
    this.#done.push(this.#piece);
    this.#piece = this.#position > 0 ? new Delta().retain(this.#position) : new Delta();
    this.#bytes = jsonBytes(this.#piece.ops);
    this.#steps = 0;
  }

  /** `advance` is how far the step moves along the resulting document; a plain skip changes nothing. */
  add(op: Op, bytes: number, advance: number): void {
    this.#piece.push(op);
    this.#bytes += bytes;
    if (op.retain === undefined || op.attributes !== undefined) this.#steps += 1;
    this.#position += advance;
  }

  finish(): Delta[] {
    if (this.#steps > 0) this.#done.push(this.#piece);
    return this.#done;
  }
}

function addText(pieces: Pieces, op: Op, text: string): void {
  const frame = jsonBytes({ ...op, insert: "" }) + 1;
  let from = 0;
  while (from < text.length) {
    pieces.makeRoom(frame + escapedBytes(text.codePointAt(from) ?? 0));
    const { end, bytes } = takeChunk(text, from, pieces.room - frame);
    pieces.add({ ...op, insert: text.slice(from, end) }, frame + bytes, end - from);
    from = end;
  }
}

function advanceOf(op: Op): number {
  if (typeof op.retain === "number") return op.retain;
  return op.insert === undefined ? 0 : 1;
}

/** `delta` itself when it already fits, otherwise the pieces. An embed bigger than the budget gets its own piece. */
export function splitDelta(delta: Delta, budget: EditBudget): Delta[] {
  if (delta.ops.length <= budget.maxOps && fits(delta, budget.maxBytes)) return [delta];
  const pieces = new Pieces(budget);
  for (const op of delta.ops) {
    if (typeof op.insert === "string") {
      addText(pieces, op, op.insert);
      continue;
    }
    const bytes = jsonBytes(op) + 1;
    pieces.makeRoom(bytes);
    pieces.add(op, bytes, advanceOf(op));
  }
  return pieces.finish();
}

/** Cheap upper bound first, so ordinary typing is never serialised just to be measured. */
function fits(delta: Delta, maxBytes: number): boolean {
  const plain = delta.ops.every(
    (op) =>
      op.attributes === undefined && (op.insert === undefined || typeof op.insert === "string"),
  );
  // Six bytes per character is the most JSON escaping can produce.
  const worst = delta.ops.reduce(
    (sum, op) => sum + 32 + (typeof op.insert === "string" ? op.insert.length * 6 : 0),
    0,
  );
  return (plain && worst <= maxBytes) || jsonBytes(delta.ops) <= maxBytes;
}
