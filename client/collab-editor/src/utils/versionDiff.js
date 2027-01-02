import { changeBetween } from "@converge/sync-engine";
import Delta from "quill-delta";

/** One character stands for each embed in the text being compared; which one says what kind it was. */
const EMBEDS = { image: "\uE000", divider: "\uE001", other: "\uE002" };
const LABELS = { "\uE000": "[image]", "\uE001": "[divider]", "\uE002": "[embed]" };

const embedCharacter = (insert) =>
  EMBEDS[Object.keys(insert ?? {}).find((key) => key in EMBEDS)] ?? EMBEDS.other;

const label = (text) => text.replace(/[\uE000-\uE002]/g, (character) => LABELS[character]);

/** Version content is stored as Delta JSON; very old documents hold plain text. Returns a Delta, never throws. */
export function contentToDelta(content) {
  try {
    const parsed = JSON.parse(content);
    if (parsed && Array.isArray(parsed.ops)) return new Delta(parsed.ops);
  } catch {
    // not JSON: plain text
  }
  return new Delta(content ? [{ insert: String(content) }] : []);
}

/** The characters of a document, with each embed (an image, a divider) as one placeholder character. */
function characters(delta) {
  return delta.ops
    .map((op) => (typeof op.insert === "string" ? op.insert : embedCharacter(op.insert)))
    .join("");
}

function pushSegment(segments, type, text) {
  if (text === "") return;
  const last = segments[segments.length - 1];
  if (last && last.type === type) last.text += text;
  else segments.push({ type, text });
}

/** A version's text on its own, for when there is no rendered preview of it. */
export function versionText(content) {
  return label(characters(contentToDelta(content))).trim();
}

/**
 * What changed from `before` to `after`, as a list of { type: "equal" | "insert" | "delete", text } in reading order.
 * Text only: a change that only alters formatting shows as unchanged text. Each argument is Delta JSON (string) or a Delta.
 */
export function diffSegments(before, after) {
  const from = before instanceof Delta ? before : contentToDelta(before);
  const to = after instanceof Delta ? after : contentToDelta(after);
  const oldText = characters(from);
  const segments = [];
  let cursor = 0;
  // Not `from.diff(to)`: on two long, different texts that freezes the tab for most of a minute.
  for (const op of changeBetween(from, to).ops) {
    if (op.retain !== undefined) {
      pushSegment(segments, "equal", oldText.slice(cursor, cursor + op.retain));
      cursor += op.retain;
    } else if (op.delete !== undefined) {
      pushSegment(segments, "delete", oldText.slice(cursor, cursor + op.delete));
      cursor += op.delete;
    } else {
      pushSegment(
        segments,
        "insert",
        typeof op.insert === "string" ? op.insert : embedCharacter(op.insert),
      );
    }
  }
  pushSegment(segments, "equal", oldText.slice(cursor));
  return segments.map((s) => ({ ...s, text: label(s.text) }));
}

/** Counts for a one-line summary such as "+12 -3 characters". */
export function summarize(segments) {
  const count = (type) =>
    segments.filter((s) => s.type === type).reduce((sum, s) => sum + s.text.length, 0);
  return { added: count("insert"), removed: count("delete") };
}
