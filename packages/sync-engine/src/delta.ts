import Delta from "quill-delta";
import type { DeltaJSON } from "./types.js";

/** Hard caps so a single message cannot exhaust memory or the call stack. Override per server if needed. */
export interface Limits {
  maxOps: number;
  maxInsertChars: number;
  maxEmbedDepth: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxOps: 10_000,
  maxInsertChars: 1_000_000,
  maxEmbedDepth: 8,
};

/** Largest a whole document may be, in Delta length. Also the default cap enforced by ServerDocument. */
export const DEFAULT_MAX_DOCUMENT_LENGTH = 5_000_000;

/**
 * Limits for a whole document, as opposed to one edit. A document can legitimately hold far more text than one
 * edit may insert (typing merges into long runs) and far more runs than one edit has ops (every list item is
 * its own run), so the per-edit limits would wrongly reject a large but ordinary document.
 */
export const documentLimits = (maxDocumentLength = DEFAULT_MAX_DOCUMENT_LENGTH): Limits => ({
  ...DEFAULT_LIMITS,
  maxOps: maxDocumentLength,
  maxInsertChars: maxDocumentLength,
});

// Writing these keys onto an object can change its prototype, so they are never allowed in attributes or embeds.
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const isPositiveInt = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

const isPrimitive = (value: unknown): boolean =>
  value === null ||
  typeof value === "string" ||
  typeof value === "boolean" ||
  (typeof value === "number" && Number.isFinite(value));

/** JSON-like data of bounded depth with no prototype-changing keys. */
function isSafeJson(value: unknown, depthLeft: number): boolean {
  if (isPrimitive(value)) return true;
  if (depthLeft <= 0) return false;
  if (Array.isArray(value)) return value.every((item) => isSafeJson(item, depthLeft - 1));
  if (!isPlainObject(value)) return false;
  return Object.entries(value).every(
    ([key, v]) => !FORBIDDEN_KEYS.has(key) && isSafeJson(v, depthLeft - 1),
  );
}

/** Formatting like { bold: true, color: null }: flat, with simple values only. */
function isValidAttributes(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  return Object.entries(value).every(([key, v]) => !FORBIDDEN_KEYS.has(key) && isPrimitive(v));
}

function isValidInsert(insert: unknown, limits: Limits): boolean {
  if (typeof insert === "string")
    return insert.length > 0 && insert.length <= limits.maxInsertChars;
  return isPlainObject(insert) && isSafeJson(insert, limits.maxEmbedDepth);
}

function isValidOp(op: unknown, limits: Limits): boolean {
  if (!isPlainObject(op)) return false;
  const kinds = ["insert", "retain", "delete"].filter((key) => key in op);
  if (kinds.length !== 1) return false;
  if ("attributes" in op && !isValidAttributes(op.attributes)) return false;
  if ("delete" in op) return isPositiveInt(op.delete) && !("attributes" in op);
  if ("retain" in op) return isPositiveInt(op.retain);
  return isValidInsert(op.insert, limits);
}

/** Structural check for untrusted input. Does not check that the delta fits any particular document. */
export function isValidDelta(value: unknown, limits: Limits = DEFAULT_LIMITS): value is DeltaJSON {
  return (
    isPlainObject(value) &&
    Array.isArray(value.ops) &&
    value.ops.length <= limits.maxOps &&
    value.ops.every((op) => isValidOp(op, limits))
  );
}

/** A document is a delta that only inserts. */
export function isValidDocument(
  value: unknown,
  limits: Limits = documentLimits(),
): value is DeltaJSON {
  return isValidDelta(value, limits) && value.ops.every((op) => "insert" in op);
}

/** Deep copy of plain JSON data. quill-delta keeps the array it is given, so we never hand it ours. */
function cloneJson<T>(value: T): T {
  if (Array.isArray(value)) return value.map(cloneJson) as T;
  if (typeof value !== "object" || value === null) return value;
  const copy: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) copy[key] = cloneJson(v);
  return copy as T;
}

export const toDelta = (json: DeltaJSON): Delta => new Delta(cloneJson(json.ops));

/** Independent copy of a wire delta (used when handing stored edits to callers). */
export const copyDelta = (json: DeltaJSON): DeltaJSON => ({ ops: cloneJson(json.ops) });

export const toJSON = (delta: Delta): DeltaJSON => ({ ops: cloneJson(delta.ops) });

/** How many characters of the document this edit reads: everything it retains or deletes. */
export function baseLength(delta: Delta): number {
  return delta.reduce((total, op) => {
    if (typeof op.retain === "number") return total + op.retain;
    return total + (op.delete ?? 0);
  }, 0);
}

/** How much the document grows (or shrinks, if negative) when this edit is applied. */
export function lengthChange(delta: Delta): number {
  return delta.reduce((total, op) => {
    if (op.insert !== undefined)
      return total + (typeof op.insert === "string" ? op.insert.length : 1);
    return total - (op.delete ?? 0);
  }, 0);
}

/** JSON with object keys sorted, so `{a, b}` and `{b, a}` produce the same text. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value !== "object" || value === null) return JSON.stringify(value);
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, v]) => `${JSON.stringify(key)}:${canonicalJson(v)}`);
  return `{${entries.join(",")}}`;
}

/** Canonical form of a document: equal documents always give equal fingerprints, whatever the key order. */
export const fingerprint = (doc: Delta): string => canonicalJson(doc.ops);

/** Same as `fingerprint`, for a document in wire (JSON) form. Lets callers compare without importing Delta. */
export const fingerprintJSON = (doc: DeltaJSON): string => canonicalJson(doc.ops);

/**
 * Applies already-ordered edits to a document (for example the tail of an operation log on top of a snapshot).
 * Each edit must have been accepted by a ServerDocument, so it applies to the result of the one before.
 * Throws if the result is not a valid insert-only document, rather than returning a damaged one.
 */
export function applyDeltas(document: DeltaJSON, deltas: DeltaJSON[]): DeltaJSON {
  let current = toDelta(document);
  for (const delta of deltas) current = current.compose(toDelta(delta));
  const result = toJSON(current);
  if (!isValidDocument(result))
    throw new RangeError("replaying the edits did not produce a document");
  return result;
}
