import { describe, expect, it } from "vitest";
import { contentToDelta, diffSegments, summarize } from "./versionDiff";

const doc = (...inserts) => JSON.stringify({ ops: inserts.map((insert) => ({ insert })) });

describe("diffSegments", () => {
  it("shows an insertion in the middle of unchanged text", () => {
    const segments = diffSegments(doc("Hello world\n"), doc("Hello brave world\n"));
    expect(segments).toEqual([
      { type: "equal", text: "Hello " },
      { type: "insert", text: "brave " },
      { type: "equal", text: "world\n" },
    ]);
  });

  it("shows a deletion", () => {
    const segments = diffSegments(doc("one two three\n"), doc("one three\n"));
    expect(segments.filter((s) => s.type === "delete").map((s) => s.text.trim())).toEqual(["two"]);
    expect(summarize(segments)).toEqual({ added: 0, removed: 4 });
  });

  it("reads back to the old and the new text", () => {
    const before = "The quick brown fox\n";
    const after = "The slow brown dog jumps\n";
    const segments = diffSegments(doc(before), doc(after));
    const oldText = segments
      .filter((s) => s.type !== "insert")
      .map((s) => s.text)
      .join("");
    const newText = segments
      .filter((s) => s.type !== "delete")
      .map((s) => s.text)
      .join("");
    expect(oldText).toBe(before);
    expect(newText).toBe(after);
  });

  it("reports no change for identical documents and for a formatting-only change", () => {
    const plain = doc("same\n");
    expect(diffSegments(plain, plain)).toEqual([{ type: "equal", text: "same\n" }]);
    const bold = JSON.stringify({
      ops: [{ insert: "same", attributes: { bold: true } }, { insert: "\n" }],
    });
    expect(summarize(diffSegments(plain, bold))).toEqual({ added: 0, removed: 0 });
  });

  it("shows an image as one placeholder instead of garbage", () => {
    const withImage = JSON.stringify({
      ops: [{ insert: "a" }, { insert: { image: "x.png" } }, { insert: "\n" }],
    });
    const segments = diffSegments(doc("a\n"), withImage);
    expect(segments).toContainEqual({ type: "insert", text: "[image]" });
  });

  it("accepts plain text from before documents were stored as Delta JSON", () => {
    expect(contentToDelta("old plain text").ops).toEqual([{ insert: "old plain text" }]);
    expect(diffSegments("old plain text", doc("old plain text\n")).at(-1)).toEqual({
      type: "insert",
      text: "\n",
    });
  });

  it("copes with empty content", () => {
    expect(diffSegments("", doc("new\n"))).toEqual([{ type: "insert", text: "new\n" }]);
    expect(diffSegments(doc("gone\n"), "")).toEqual([{ type: "delete", text: "gone\n" }]);
  });
});
