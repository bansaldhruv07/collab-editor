/**
 * A Quill document as a list of lines, which is what the exporters work from. A line's format lives on the newline that
 * ends it; a block embed (the divider) is a line of its own with no newline.
 *
 * Each line is { runs: [{ text | embed, attributes }], attributes, divider? }.
 */
export function documentLines(ops) {
  const lines = [];
  let runs = [];
  const endLine = (attributes) => {
    lines.push({ runs, attributes });
    runs = [];
  };
  for (const op of ops) {
    const attributes = op.attributes ?? {};
    if (typeof op.insert === "string") {
      const parts = op.insert.split("\n");
      parts.forEach((part, i) => {
        if (part) runs.push({ text: part, attributes });
        if (i < parts.length - 1) endLine(attributes);
      });
    } else if (op.insert?.divider) {
      if (runs.length) endLine({});
      lines.push({ runs: [], attributes: {}, divider: true });
    } else if (op.insert) {
      runs.push({ embed: op.insert, attributes });
    }
  }
  if (runs.length) endLine({});
  return lines;
}
