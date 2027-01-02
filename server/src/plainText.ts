/** Longest text kept for searching. Far above any real document; it only bounds a pathological one. */
const MAX_SEARCH_TEXT = 1_000_000;

function textOfOps(ops: unknown[]): string {
  let text = "";
  for (const op of ops) {
    const insert = (op as { insert?: unknown } | null)?.insert;
    // An image or other embed still separates the words either side of it.
    if (typeof insert === "string") text += insert;
    else if (insert !== undefined) text += " ";
  }
  return text;
}

/** The words of a stored document (Delta JSON, or plain text from older saves), without any markup. */
export function plainTextOf(stored: string): string {
  let text = stored;
  try {
    const parsed = JSON.parse(stored) as { ops?: unknown } | null;
    if (Array.isArray(parsed?.ops)) text = textOfOps(parsed.ops);
  } catch {
    // Not JSON: the stored text is the text.
  }
  return text.slice(0, MAX_SEARCH_TEXT).trim();
}
