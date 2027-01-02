// Table operations, each as an edit worked out from the document's ops. No Quill and no DOM in here, so they can be
// fuzzed against the sync engine. What keeps tables sound when two of these meet is `repairTables` in the engine.
import Delta from "quill-delta";
import { findTables } from "@converge/sync-engine";

export const MAX_ROWS = 100;
export const MAX_COLUMNS = 20;

const rowId = () => `row-${Math.random().toString(36).slice(2, 8)}`;

/** The table, row and column the position is in, or null. */
export function tableAt(ops, index) {
  for (const table of findTables({ ops })) {
    if (index < table.start || index >= table.end) continue;
    const rowIndex = table.rows.findIndex((row) => index < row.end);
    const row = table.rows[rowIndex];
    const columnIndex = row.cells.findIndex((cell) => index < cell.end);
    return { table, row, rowIndex, columnIndex };
  }
  return null;
}

const emptyRow = (columns, id) => new Delta().insert("\n".repeat(columns), { table: id });

/** Start and end of the line holding `index`; `row` is set when it is a table cell. */
function lineAt(ops, index) {
  const text = ops.map((op) => (typeof op.insert === "string" ? op.insert : "￼")).join("");
  const start = text.lastIndexOf("\n", index - 1) + 1;
  const newline = text.indexOf("\n", index);
  return { start, end: newline === -1 ? text.length : newline + 1, length: text.length };
}

/**
 * A new table after the line the position is on (or in place of it, if it is empty). Two tables that touched would
 * become one, so a line of ordinary text is kept on both sides. Returns null inside a table: they do not nest.
 */
export function insertTable(ops, index, rows = 3, columns = 3) {
  if (tableAt(ops, index)) return null;
  const line = lineAt(ops, index);
  const empty = line.end - line.start === 1;
  const at = empty ? line.start : line.end;
  const touchesAbove = at > 0 && tableAt(ops, at - 1) !== null;
  const touchesBelow = tableAt(ops, at) !== null || at >= line.length;
  let table = new Delta();
  if (touchesAbove) table.insert("\n");
  const caret = at + (touchesAbove ? 1 : 0);
  for (let row = 0; row < rows; row += 1) table = table.concat(emptyRow(columns, rowId()));
  if (touchesBelow) table.insert("\n");
  return { change: new Delta().retain(at).concat(table), caret };
}

export function insertRow(ops, index, below) {
  const here = tableAt(ops, index);
  if (!here || here.table.rows.length >= MAX_ROWS) return null;
  const at = below ? here.row.end : here.row.start;
  const change = new Delta().retain(at).concat(emptyRow(here.row.cells.length, rowId()));
  return { change, caret: at };
}

export function insertColumn(ops, index, right) {
  const here = tableAt(ops, index);
  if (!here || here.row.cells.length >= MAX_COLUMNS) return null;
  const column = here.columnIndex + (right ? 1 : 0);
  const change = new Delta();
  let position = 0;
  let caret = index;
  let added = 0;
  for (const row of here.table.rows) {
    const at = row.cells[column]?.start ?? row.end;
    change.retain(at - position).insert("\n", { table: row.id });
    position = at;
    if (row === here.row) caret = at + added;
    added += 1;
  }
  return { change, caret };
}

const removeRange = (start, end, length) => {
  const change = new Delta().retain(start).delete(end - start);
  // A document always ends with a line
  if (start === 0 && end >= length) change.insert("\n");
  return change;
};

export function deleteTable(ops, index) {
  const here = tableAt(ops, index);
  if (!here) return null;
  const { start, end } = here.table;
  return { change: removeRange(start, end, lineAt(ops, index).length), caret: start };
}

export function deleteRow(ops, index) {
  const here = tableAt(ops, index);
  if (!here) return null;
  const { start, end } = here.row;
  return { change: removeRange(start, end, lineAt(ops, index).length), caret: start };
}

export function deleteColumn(ops, index) {
  const here = tableAt(ops, index);
  if (!here) return null;
  if (here.row.cells.length <= 1) return deleteTable(ops, index);
  const change = new Delta();
  let position = 0;
  let removed = 0;
  let caret = index;
  for (const row of here.table.rows) {
    const cell = row.cells[here.columnIndex];
    if (!cell) continue;
    change.retain(cell.start - position).delete(cell.end - cell.start);
    position = cell.end;
    if (row === here.row) caret = cell.start - removed;
    removed += cell.end - cell.start;
  }
  return { change, caret };
}

/** For deleting or typing over a selection that spans cells: takes the text and leaves the cells. */
export function clearCells(ops, index, length) {
  const text = ops.map((op) => (typeof op.insert === "string" ? op.insert : "￼")).join("");
  const change = new Delta().retain(index);
  for (let at = index; at < index + length; at += 1) {
    if (text[at] === "\n") change.retain(1);
    else change.delete(1);
  }
  return change.chop();
}
