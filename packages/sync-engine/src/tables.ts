// A Quill table is nothing but lines that carry a row id: a row is a run of lines with the same id, a table a run of
// rows, and a column only "the n-th line of each row". Merging two people's edits therefore always agrees on one text,
// but not on a sound table: a column added while a row is added leaves the new row a cell short. This says what a sound
// table is and what edit makes one. Whoever orders the edits (the server) applies that edit after each one.
import Delta from "quill-delta";
import { toDelta, toJSON } from "./delta.js";
import type { DeltaJSON } from "./types.js";

/** More columns, or more missing cells, than this is not something editing produces: it is left as it is. */
export const MAX_TABLE_COLUMNS = 50;
const MAX_MISSING_CELLS = 2000;

/** A cell is one line. `end` is just after its newline. */
export interface TableCell {
  start: number;
  end: number;
}

export interface TableRow {
  id: string;
  start: number;
  end: number;
  cells: TableCell[];
}

export interface Table {
  start: number;
  end: number;
  rows: TableRow[];
}

interface Line {
  start: number;
  end: number;
  row: string | null;
}

/** Every line of a document with the table row it belongs to, if any. */
function lines(content: DeltaJSON): Line[] {
  const found: Line[] = [];
  let start = 0;
  let position = 0;
  const endLine = (row: string | null): void => {
    found.push({ start, end: position, row });
    start = position;
  };
  for (const op of content.ops) {
    if (typeof op.insert === "string") {
      const parts = op.insert.split("\n");
      parts.forEach((part, i) => {
        position += part.length;
        if (i === parts.length - 1) return;
        position += 1;
        const row = op.attributes?.table;
        endLine(typeof row === "string" ? row : null);
      });
    } else if (op.insert !== undefined) {
      // A divider is a line of its own, with no newline; any other embed is a character in a line.
      const block = typeof op.insert === "object" && "divider" in op.insert;
      if (block && position > start) endLine(null);
      position += 1;
      if (block) endLine(null);
    }
  }
  if (position > start) endLine(null);
  return found;
}

export function findTables(content: DeltaJSON): Table[] {
  const tables: Table[] = [];
  let table: Table | null = null;
  for (const line of lines(content)) {
    if (line.row === null) {
      table = null;
      continue;
    }
    if (!table) {
      table = { start: line.start, end: line.end, rows: [] };
      tables.push(table);
    }
    table.end = line.end;
    let row = table.rows[table.rows.length - 1];
    if (row?.id !== line.row) {
      row = { id: line.row, start: line.start, end: line.end, cells: [] };
      table.rows.push(row);
    }
    row.end = line.end;
    row.cells.push({ start: line.start, end: line.end });
  }
  return tables;
}

/** Where several changes meet, this order keeps each cell with its own row. */
const ROW_END = 0; // cells going back onto the end of the row that ends here
const PADDING = 1; // then that row's empty cells
const ROW_START = 2; // then cells going back onto the start of the row that begins here

interface Change {
  at: number;
  rank: number;
  remove?: number;
  add?: Delta;
}

const emptyCells = (count: number, row: string): Delta =>
  new Delta().insert("\n".repeat(count), { table: row });

/**
 * The edit that makes every table sound, or null when they all are. Rows that another row was inserted into the
 * middle of are put back together (cells move, nothing is lost), and short rows get empty cells at their end.
 */
export function repairTables(content: DeltaJSON): DeltaJSON | null {
  // This runs after every edit; most documents have no table to look at.
  if (!content.ops.some((op) => typeof op.attributes?.table === "string")) return null;
  let document: Delta | null = null;
  const changes: Change[] = [];
  for (const table of findTables(content)) {
    const byId = new Map<string, TableRow[]>();
    for (const row of table.rows) byId.set(row.id, [...(byId.get(row.id) ?? []), row]);

    // Where each row's cells will be: with the biggest piece of it.
    const rows = [...byId.values()].map((pieces) => {
      const main = pieces.reduce((a, b) => (b.cells.length > a.cells.length ? b : a));
      return { main, pieces, cells: pieces.reduce((sum, piece) => sum + piece.cells.length, 0) };
    });
    const width = Math.max(...rows.map((row) => row.cells));
    const missing = rows.reduce((sum, row) => sum + width - row.cells, 0);
    const pad = width <= MAX_TABLE_COLUMNS && missing <= MAX_MISSING_CELLS;

    for (const { main, pieces, cells } of rows) {
      for (const piece of pieces) {
        if (piece === main) continue;
        document ??= toDelta(content);
        const before = piece.start < main.start;
        changes.push({ at: piece.start, rank: ROW_START, remove: piece.end - piece.start });
        changes.push({
          at: before ? main.start : main.end,
          rank: before ? ROW_START : ROW_END,
          add: document.slice(piece.start, piece.end),
        });
      }
      if (pad && cells < width) {
        changes.push({ at: main.end, rank: PADDING, add: emptyCells(width - cells, main.id) });
      }
    }
  }
  if (changes.length === 0) return null;

  changes.sort((a, b) => a.at - b.at || a.rank - b.rank);
  let edit = new Delta();
  let position = 0;
  for (const change of changes) {
    if (change.at > position) {
      edit.retain(change.at - position);
      position = change.at;
    }
    if (change.add) edit = new Delta([...edit.ops, ...change.add.ops]);
    if (change.remove) {
      edit.delete(change.remove);
      position += change.remove;
    }
  }
  return toJSON(edit.chop());
}
