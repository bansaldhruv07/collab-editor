// What the user can do to the text. The toolbar, the selection bar, the slash menu and the keyboard shortcuts all call
// these, so a thing behaves the same however it was asked for.
import Delta from "quill-delta";
import { insertTable } from "./tables";

/**
 * Puts a horizontal rule at the caret. At the end of a line it goes below that line; in the middle of one the line is
 * split around it.
 */
export function insertDivider(quill) {
  const range = quill.getSelection(true);
  if (quill.getFormat(range).table) return; // it would cut the table in two
  let index = range.index + range.length;
  const [line, offset] = quill.getLine(index);
  const change = new Delta();
  // The last line of the document keeps a line after the rule, to carry on typing in.
  const below = offset > 0 && offset === line.length() - 1 && index + 1 < quill.getLength();
  if (below) index += 1;
  change.retain(index);
  // The new line break keeps this line's format, so a heading stays a heading.
  const split = offset > 0 && !below;
  if (split) change.insert("\n", line.formats());
  change.insert({ divider: true });
  quill.updateContents(change, "user");
  quill.setSelection(index + (split ? 2 : 1), 0, "silent");
}

/** A 3 by 3 table after the current line. Does nothing inside a table. */
export function addTable(quill) {
  const range = quill.getSelection(true);
  const result = insertTable(quill.getContents().ops, range.index);
  if (!result) return;
  quill.updateContents(result.change, "user");
  quill.setSelection(result.caret, 0, "user");
}

export function toggleInline(quill, name) {
  const range = quill.getSelection(true);
  quill.format(name, !quill.getFormat(range)[name], "user");
}

/** A block format that is either on or off: "blockquote", "code-block". */
export const toggleBlock = toggleInline;

export function setHeading(quill, level) {
  quill.getSelection(true);
  quill.format("header", level || false, "user");
}

/** kind: "ordered", "bullet" or "check". Asking for the kind a line already has takes it off. */
export function toggleList(quill, kind) {
  const range = quill.getSelection(true);
  const current = quill.getFormat(range).list;
  const isCheck = current === "checked" || current === "unchecked";
  const same = kind === "check" ? isCheck : current === kind;
  const value = kind === "check" ? "unchecked" : kind;
  quill.format("list", same ? false : value, "user");
}

export function changeIndent(quill, direction) {
  quill.getSelection(true);
  quill.format("indent", direction > 0 ? "+1" : "-1", "user");
}

/** Opens Quill's link box for the selection, or removes the link that is already there. */
export function toggleLink(quill) {
  const range = quill.getSelection(true);
  if (range.length === 0) return;
  if (quill.getFormat(range).link) {
    quill.format("link", false, "user");
    return;
  }
  quill.theme.tooltip?.edit("link");
}
