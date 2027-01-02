import { describe, expect, it } from "vitest";
import Delta from "quill-delta";
import { findTables, repairTables } from "../src/tables.js";
import type { DeltaJSON } from "../src/types.js";

/** "a b|c d" is a table of two rows; cells are words, "_" an empty cell. */
const table = (...rows: [string, string][]): DeltaJSON => {
  let delta = new Delta().insert("before\n");
  for (const [id, cells] of rows) {
    for (const cell of cells.split(" ")) {
      if (cell !== "_") delta = delta.insert(cell);
      delta = delta.insert("\n", { table: id });
    }
  }
  return { ops: delta.insert("after\n").ops };
};

const repaired = (content: DeltaJSON): DeltaJSON => {
  const edit = repairTables(content);
  const result = edit ? { ops: new Delta(content.ops).compose(new Delta(edit.ops)).ops } : content;
  expect(repairTables(result)).toBeNull(); // one pass is enough
  return result;
};

describe("repairTables", () => {
  it("leaves a sound table, and text without tables, alone", () => {
    expect(repairTables(table(["r1", "a b"], ["r2", "c d"]))).toBeNull();
    expect(repairTables({ ops: [{ insert: "just text\n" }] })).toBeNull();
  });

  it("gives short rows empty cells at their end", () => {
    const result = repaired(table(["r1", "a b c"], ["r2", "d"], ["r3", "e f"]));
    expect(result).toEqual(table(["r1", "a b c"], ["r2", "d _ _"], ["r3", "e f _"]));
  });

  it("puts a row that was split by another back together, moving its stray cells", () => {
    expect(repaired(table(["r1", "a"], ["new", "x y"], ["r1", "b c"]))).toEqual(
      // "a" came before the main piece of its row, so it stays before it.
      table(["new", "x y _"], ["r1", "a b c"]),
    );
    expect(repaired(table(["r1", "a b"], ["new", "x y"], ["r1", "c"]))).toEqual(
      table(["r1", "a b c"], ["new", "x y _"]),
    );
  });

  it("treats tables separated by text, or by a divider, each on its own", () => {
    const content: DeltaJSON = {
      ops: new Delta()
        .insert("a")
        .insert("\n", { table: "r1" })
        .insert({ divider: true })
        .insert("b\nc")
        .insert("\n", { table: "r2" }).ops,
    };
    expect(findTables(content)).toHaveLength(2);
    expect(repairTables(content)).toBeNull();
  });

  it("keeps formatting and pictures in the cells it moves", () => {
    const content: DeltaJSON = {
      ops: new Delta()
        .insert("bold", { bold: true })
        .insert("\n", { table: "r1" })
        .insert("x")
        .insert("\n", { table: "r2" })
        .insert({ image: "asset:1" })
        .insert("\n", { table: "r1" })
        .insert("end\n").ops,
    };
    const result = repaired(content);
    const row = findTables(result)[0]?.rows.find((r) => r.id === "r1");
    expect(row?.cells).toHaveLength(2);
    expect(result.ops).toContainEqual({ insert: "bold", attributes: { bold: true } });
    expect(result.ops).toContainEqual({ insert: { image: "asset:1" } });
  });

  it("does not build a huge table out of a crafted one", () => {
    const wide = Array.from({ length: 60 }, () => "a").join(" ");
    expect(repairTables(table(["r1", wide], ["r2", "b"]))).toBeNull();
  });
});
