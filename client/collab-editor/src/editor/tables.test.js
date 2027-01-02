// Tables in two real editors: what each screen shows must be exactly what the engine holds, and rectangular.
import { describe, it, expect, afterEach } from "vitest";
import Delta from "quill-delta";
import { findTables } from "@converge/sync-engine";
import { twoEditors } from "../test/twoEditors";
import * as table from "./tables";
import { spansCells } from "./tableKeys";
import { blocksFor } from "./slash";
import { toMarkdown, toPlainText, toPortableHtml } from "../utils/exportFormats";

const EMPTY = { ops: [{ insert: "intro\noutro\n" }] };
/** Two rows of two cells: a b / c d. */
const GRID = {
  ops: new Delta()
    .insert("intro\n")
    .insert("a")
    .insert("\n", { table: "row-one" })
    .insert("b")
    .insert("\n", { table: "row-one" })
    .insert("c")
    .insert("\n", { table: "row-two" })
    .insert("d")
    .insert("\n", { table: "row-two" })
    .insert("outro\n").ops,
};
const AT = { a: 6, b: 8, c: 10, d: 12 };

/** The tables of a document as rows of cell text. */
function grids(ops) {
  const text = ops.map((op) => (typeof op.insert === "string" ? op.insert : "￼")).join("");
  return findTables({ ops }).map((found) =>
    found.rows.map((row) => row.cells.map((cell) => text.slice(cell.start, cell.end - 1))),
  );
}

let pair;
afterEach(() => pair?.destroy());

const apply = (quill, make) => {
  const result = make(quill.getContents().ops);
  if (result) quill.updateContents(result.change, "user");
};

function concurrently(editA, editB, start = GRID) {
  return ["a", "b"].map((first) => {
    pair = twoEditors(start);
    apply(pair.a, editA);
    apply(pair.b, editB);
    pair.settle(first);
    const ops = pair.agreed();
    pair.destroy();
    return grids(ops);
  });
}

describe("tables", () => {
  it("are inserted with ordinary lines around them", () => {
    pair = twoEditors(EMPTY);
    apply(pair.a, (ops) => table.insertTable(ops, 2, 2, 2));
    pair.settle();
    const ops = pair.agreed();
    expect(grids(ops)).toEqual([
      [
        ["", ""],
        ["", ""],
      ],
    ]);
    expect(pair.a.getText()).toBe("intro\n\n\n\n\noutro\n");
  });

  it("stay whole when one person adds a column as another adds a row", () => {
    const results = concurrently(
      (ops) => table.insertColumn(ops, AT.b, true),
      (ops) => table.insertRow(ops, AT.c, true),
    );
    for (const result of results) {
      expect(result).toEqual([
        [
          ["a", "b", ""],
          ["c", "d", ""],
          ["", "", ""],
        ],
      ]);
    }
  });

  it("stay whole when a row is added exactly where another row's new first column goes", () => {
    const results = concurrently(
      (ops) => table.insertColumn(ops, AT.c, false),
      (ops) => table.insertRow(ops, AT.a, true),
    );
    for (const result of results) {
      expect(result).toHaveLength(1);
      expect(result[0].map((row) => row.length)).toEqual([3, 3, 3]);
      expect(result[0][0]).toEqual(["", "a", "b"]);
      expect(result[0].flat().filter(Boolean)).toEqual(["a", "b", "c", "d"]);
    }
  });

  it("keep an empty row when a row is deleted as a column is added to it", () => {
    const results = concurrently(
      (ops) => table.deleteRow(ops, AT.c),
      (ops) => table.insertColumn(ops, AT.a, true),
    );
    // The new cell of the deleted row survives, and the row is filled out around it: visible, and easy to delete.
    for (const result of results) {
      expect(result).toEqual([
        [
          ["a", "", "b"],
          ["", "", ""],
        ],
      ]);
    }
  });

  it("merge typing in cells with changes to the shape", () => {
    const results = concurrently(
      () => ({ change: new Delta().retain(AT.d).insert("typed ") }),
      (ops) => table.deleteColumn(ops, AT.a),
    );
    for (const result of results) {
      expect(result).toEqual([[["b"], ["typed d"]]]);
    }
  });

  it("can be emptied or deleted, and the document still ends with a line", () => {
    pair = twoEditors({ ops: new Delta().insert("x").insert("\n", { table: "row-one" }).ops });
    apply(pair.a, (ops) => table.deleteTable(ops, 0));
    pair.settle();
    expect(pair.agreed()).toEqual([{ insert: "\n" }]);
  });

  it("lose the text of selected cells, not the cells", () => {
    pair = twoEditors(GRID);
    pair.a.updateContents(table.clearCells(pair.a.getContents().ops, AT.a, 4), "user");
    pair.settle();
    expect(grids(pair.agreed())).toEqual([
      [
        ["", ""],
        ["c", "d"],
      ],
    ]);
  });

  it("keep their shape when someone asks for a heading or a list in a cell", () => {
    pair = twoEditors(GRID);
    for (const [name, value] of [
      ["header", 1],
      ["list", "bullet"],
      ["blockquote", true],
      ["code-block", true],
    ]) {
      pair.a.formatLine(AT.a, 1, name, value, "user");
    }
    pair.a.formatLine(AT.a, 1, "align", "center", "user"); // which leaves it a cell
    pair.settle();
    const ops = pair.agreed();
    expect(grids(ops)).toEqual([
      [
        ["a", "b"],
        ["c", "d"],
      ],
    ]);
    expect(ops.find((op) => op.attributes?.align)?.attributes).toEqual({
      table: "row-one",
      align: "center",
    });
    expect(blocksFor({ table: "row-one" }).map((block) => block.id)).toEqual(["image"]);
  });

  it("know when a selection takes in several cells but not the whole table", () => {
    const { ops } = GRID;
    expect(spansCells(ops, AT.a, 1)).toBe(false);
    expect(spansCells(ops, AT.a, 2)).toBe(true); // takes the end of the first cell
    expect(spansCells(ops, AT.a, 4)).toBe(true);
    expect(spansCells(ops, 6, 8)).toBe(false); // the whole table
    expect(spansCells(ops, 0, 9)).toBe(false); // starts outside it
  });

  it("are exported as tables", () => {
    pair = twoEditors(GRID);
    const ops = pair.a.getContents().ops;
    expect(toMarkdown(ops, "T")).toContain("| a | b |\n| --- | --- |\n| c | d |");
    expect(toPlainText(ops)).toBe("intro\na\tb\nc\td\noutro\n");
    const html = toPortableHtml(pair.a.root);
    expect(html.match(/<tr>/g)).toHaveLength(2);
    expect(html.match(/<td[ >]/g)).toHaveLength(4);
  });

  // The fuzz test in tables.fuzz.test.js covers many more orders; this checks Quill keeps up with the engine.
  it("look the same on both screens after random editing", () => {
    let state = 7;
    const next = (below) => (state = (state * 48271) % 2147483647) % below;
    const actions = [
      (ops, i) => table.insertTable(ops, i, 2, 2),
      (ops, i) => table.insertRow(ops, i, next(2) === 0),
      (ops, i) => table.insertColumn(ops, i, next(2) === 0),
      (ops, i) => table.deleteRow(ops, i),
      (ops, i) => table.deleteColumn(ops, i),
      (ops, i) => ({ change: new Delta().retain(i).insert(`w${next(9)} `) }),
    ];
    pair = twoEditors(GRID);
    for (let round = 0; round < 60; round += 1) {
      for (const quill of [pair.a, pair.b]) {
        const index = next(quill.getLength());
        apply(quill, (ops) => actions[next(actions.length)](ops, index));
      }
      pair.settle(next(2) ? "a" : "b");
      const ops = pair.agreed();
      for (const grid of grids(ops)) expect(new Set(grid.map((row) => row.length)).size).toBe(1);
    }
  }, 30_000);
});
