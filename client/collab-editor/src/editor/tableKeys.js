// Keeps ordinary editing from tearing a table apart: in Quill a cell is just a line, so pasting several lines or
// deleting across cells would remove or add cells.
import { clearCells, tableAt } from "./tables";

/** True when the selection takes in more than one cell of a table without taking the whole table. */
export function spansCells(ops, index, length) {
  if (!length) return false;
  const first = tableAt(ops, index);
  const last = tableAt(ops, index + length - 1);
  if (!first || !last || first.table.start !== last.table.start) return false;
  if (index === first.table.start && index + length === first.table.end) return false;
  const oneCell =
    first.rowIndex === last.rowIndex &&
    first.columnIndex === last.columnIndex &&
    index + length < first.row.cells[first.columnIndex].end;
  return !oneCell;
}

const selection = (quill) => {
  const range = quill.getSelection();
  return range && quill.isEnabled()
    ? { ...range, ops: quill.getContents().ops }
    : { index: 0, length: 0, ops: [] };
};

/** Empties the selected cells and puts the caret at the start of the selection. */
function clear(quill, { ops, index, length }) {
  quill.updateContents(clearCells(ops, index, length), "user");
  quill.setSelection(index, 0, "silent");
}

export function guardTables(quill) {
  // Captured on the container so that these run before the editor's own handlers on the text.
  const onKey = (event) => {
    const chosen = selection(quill);
    if (!spansCells(chosen.ops, chosen.index, chosen.length)) return;
    const typing = event.key.length === 1 && !event.ctrlKey && !event.metaKey;
    if (!typing && !["Backspace", "Delete", "Enter"].includes(event.key)) return;
    clear(quill, chosen); // a typed character then goes in at the caret as usual
    if (typing) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const onPaste = (event) => {
    const chosen = selection(quill);
    const text = event.clipboardData?.getData("text/plain");
    // Pictures are left to the uploader: one can sit inside a cell like a character.
    if (!text || event.clipboardData.files.length || !tableAt(chosen.ops, chosen.index)) return;
    event.preventDefault();
    event.stopPropagation();
    if (spansCells(chosen.ops, chosen.index, chosen.length)) clear(quill, chosen);
    else if (chosen.length) quill.deleteText(chosen.index, chosen.length, "user");
    const line = text.trim().replace(/\s*[\r\n]+\s*/g, " ");
    quill.insertText(chosen.index, line, "user");
    quill.setSelection(chosen.index + line.length, 0, "silent");
  };
  const onCut = (event) => {
    const chosen = selection(quill);
    if (!spansCells(chosen.ops, chosen.index, chosen.length)) return;
    event.preventDefault();
    event.stopPropagation();
    event.clipboardData.setData("text/plain", quill.getText(chosen.index, chosen.length));
    clear(quill, chosen);
  };
  quill.container.addEventListener("keydown", onKey, true);
  quill.container.addEventListener("paste", onPaste, true);
  quill.container.addEventListener("cut", onCut, true);
}
