import { describe, it, expect } from "vitest";
import { flattenFolders, folderHeight, folderPath, withDescendants } from "./folderTree";

const f = (id, parent = null) => ({ _id: id, name: id, parent });
const folders = [f("a"), f("b", "a"), f("c", "b"), f("d"), f("e", "gone")];
const rows = (list) => flattenFolders(list).map((r) => `${r.folder._id}:${String(r.depth)}`);

describe("folder tree", () => {
  it("lists folders under their parents, and keeps one whose parent is missing", () => {
    expect(rows(folders)).toEqual(["a:0", "b:1", "c:2", "d:0", "e:0"]);
  });

  it("loses nothing and does not loop when parents form a ring", () => {
    expect(rows([f("x", "y"), f("y", "x")]).sort()).toEqual(["x:0", "y:1"]);
    expect(folderPath([f("x", "y"), f("y", "x")], "x").map((p) => p._id)).toEqual(["y", "x"]);
  });

  it("knows the way to a folder and what is inside it", () => {
    expect(folderPath(folders, "c").map((p) => p._id)).toEqual(["a", "b", "c"]);
    expect(folderPath(folders, "nope")).toEqual([]);
    expect([...withDescendants(folders, "b")]).toEqual(["b", "c"]);
    expect(folderHeight(folders, "a")).toBe(3);
    expect(folderHeight(folders, "d")).toBe(1);
  });
});
