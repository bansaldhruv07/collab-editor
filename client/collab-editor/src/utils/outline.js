/**
 * The headings of a document, for the outline panel. Works on a Quill Delta's ops: a line's format (header level) lives on
 * the newline that ends it, so text is collected until a newline arrives and then labelled with that newline's format.
 * `index` is where the line starts, which is what the editor needs to scroll there.
 */
export function outlineFromOps(ops) {
  const headings = [];
  let text = "";
  let start = 0;
  let position = 0;
  for (const op of ops) {
    if (typeof op.insert !== "string") {
      position += 1; // an embed (image, ...) is one character and no text
      if (op.insert.divider) start = position; // and a divider is a line of its own, so the next one starts after it
      continue;
    }
    const parts = op.insert.split("\n");
    parts.forEach((part, i) => {
      text += part;
      position += part.length;
      if (i < parts.length - 1) {
        const level = op.attributes?.header;
        if (level && text.trim() !== "") {
          headings.push({
            id: `${String(start)}-${String(headings.length)}`,
            level,
            text: text.trim(),
            index: start,
          });
        }
        position += 1; // the newline itself
        text = "";
        start = position;
      }
    });
  }
  return headings;
}

/** Words, characters (without spaces) and minutes to read at 200 words a minute (at least 1 when there is any text). */
export function textStats(plain) {
  const trimmed = plain.trim();
  const words = trimmed === "" ? 0 : trimmed.split(/\s+/).length;
  const characters = plain.replace(/\s/g, "").length;
  return { words, characters, minutes: words === 0 ? 0 : Math.max(1, Math.ceil(words / 200)) };
}
