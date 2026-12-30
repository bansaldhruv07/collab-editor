import Delta from "quill-delta";
import type { Op } from "quill-delta";

/**
 * Comparing text character by character costs roughly the square of its length: two unrelated documents of 40,000
 * characters take most of a minute, during which a server does nothing else. So no more than this is ever compared
 * that way at once. Larger documents are compared line by line first, which is what keeps unchanged paragraphs
 * untouched (and other people's carets in them where they are).
 */
export const MAX_DIFF_LENGTH = 4_000;

/**
 * The edit that turns `before` into `after`. Both must be documents (inserts only). Always correct; where a large
 * stretch was rewritten it replaces the stretch as a whole instead of looking for the letters it kept.
 */
export function changeBetween(before: Delta, after: Delta): Delta {
  if (before.length() + after.length() <= MAX_DIFF_LENGTH) return before.diff(after);

  const from = toLines(before);
  const to = toLines(after);
  let start = 0;
  while (start < from.length && start < to.length && from[start]?.key === to[start]?.key) {
    start += 1;
  }
  let end = 0;
  while (
    end < from.length - start &&
    end < to.length - start &&
    from[from.length - 1 - end]?.key === to[to.length - 1 - end]?.key
  ) {
    end += 1;
  }

  const change = new Delta().retain(lengthOf(from.slice(0, start)));
  // What may still be compared character by character, over all the changed blocks together.
  let allowance = MAX_DIFF_LENGTH;
  const replace = (removed: Line[], added: Line[]) => {
    const size = lengthOf(removed) + lengthOf(added);
    if (size === 0) return;
    if (size <= allowance) {
      allowance -= size;
      let covered = 0;
      for (const op of documentOf(removed).diff(documentOf(added)).ops) {
        change.push(op);
        covered += typeof op.retain === "number" ? op.retain : (op.delete ?? 0);
      }
      // A diff leaves out the unchanged tail, but the blocks after this one are counted from its end.
      change.retain(lengthOf(removed) - covered);
      return;
    }
    for (const line of added) for (const op of line.ops) change.push(op);
    change.delete(lengthOf(removed));
  };
  compareLines(from.slice(start, from.length - end), to.slice(start, to.length - end), {
    keep: (lines) => change.retain(lengthOf(lines)),
    replace,
  });
  return change.chop();
}

interface Line {
  ops: Op[];
  length: number;
  /** Equal for two lines with the same text, embeds and formatting. */
  key: string;
}

/** Cuts a document after every newline. */
function toLines(document: Delta): Line[] {
  const lines: Line[] = [];
  let ops: Op[] = [];
  let length = 0;
  const finish = () => {
    if (ops.length === 0) return;
    lines.push({ ops, length, key: JSON.stringify(ops) });
    ops = [];
    length = 0;
  };
  for (const op of document.ops) {
    if (typeof op.insert !== "string") {
      ops.push(op);
      length += 1;
      continue;
    }
    for (const text of op.insert.split(/(?<=\n)/)) {
      ops.push({ ...op, insert: text });
      length += text.length;
      if (text.endsWith("\n")) finish();
    }
  }
  finish();
  return lines;
}

const lengthOf = (lines: Line[]) => lines.reduce((sum, line) => sum + line.length, 0);

function documentOf(lines: Line[]): Delta {
  const document = new Delta();
  for (const line of lines) for (const op of line.ops) document.push(op);
  return document;
}

/** Calls `keep` and `replace`, in document order, for the runs of lines that stayed and the blocks that changed. */
function compareLines(
  from: Line[],
  to: Line[],
  visit: { keep: (lines: Line[]) => void; replace: (removed: Line[], added: Line[]) => void },
): void {
  // Each distinct line becomes one character, so that the text diff can compare whole lines.
  const codes = new Map<string, string>();
  const encode = (lines: Line[]) =>
    lines
      .map(({ key }) => {
        let code = codes.get(key);
        if (code === undefined) {
          // Stay below the surrogate range, where one line would look like half of a character.
          code = String.fromCharCode(1 + codes.size);
          codes.set(key, code);
        }
        return code;
      })
      .join("");

  // Too many lines is the same quadratic cost again: then everything between the unchanged ends is replaced.
  if (from.length + to.length > MAX_DIFF_LENGTH) {
    visit.replace(from, to);
    return;
  }
  let fromAt = 0;
  let toAt = 0;
  let removed: Line[] = [];
  let added: Line[] = [];
  const flush = () => {
    visit.replace(removed, added);
    removed = [];
    added = [];
  };
  for (const op of new Delta().insert(encode(from)).diff(new Delta().insert(encode(to))).ops) {
    if (typeof op.retain === "number") {
      flush();
      visit.keep(from.slice(fromAt, fromAt + op.retain));
      fromAt += op.retain;
      toAt += op.retain;
    } else if (typeof op.delete === "number") {
      removed = removed.concat(from.slice(fromAt, fromAt + op.delete));
      fromAt += op.delete;
    } else if (typeof op.insert === "string") {
      added = added.concat(to.slice(toAt, toAt + op.insert.length));
      toAt += op.insert.length;
    }
  }
  visit.keep(from.slice(fromAt));
  flush();
}
