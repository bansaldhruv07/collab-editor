import { describe, it, expect, afterEach } from "vitest";
import Delta from "quill-delta";
import Quill from "quill";
import "./formats";
import "../test/layoutStubs";
import { BLOCKS, chooseBlock, matchBlocks, slashQuery, typedSlashAt } from "./slash";

describe("slash menu", () => {
  let quill;
  afterEach(() => quill?.container.remove());

  it("opens at the start of a line or after a space only", () => {
    expect(slashQuery("/")).toBe("");
    expect(slashQuery("go /hea")).toBe("hea");
    expect(slashQuery("/heading 2")).toBe("heading 2");
    expect(slashQuery("and/or")).toBeNull();
    expect(slashQuery("https://example")).toBeNull();
    expect(slashQuery("a / b")).toBeNull();
  });

  it("matches names and other words for the same thing", () => {
    const names = (query) => matchBlocks(query).map((block) => block.id);
    expect(names("")).toHaveLength(BLOCKS.length);
    expect(names("todo")).toEqual(["check"]);
    expect(names("head 2")).toEqual(["h2"]);
    expect(names("zzz")).toEqual([]);
  });

  it("finds where a slash was typed", () => {
    expect(typedSlashAt(new Delta().retain(4).insert("/"))).toBe(4);
    expect(typedSlashAt(new Delta().insert("/"))).toBe(0);
    expect(typedSlashAt(new Delta().retain(4).insert("a"))).toBeNull();
    expect(typedSlashAt(new Delta().insert("a/b"))).toBeNull();
  });

  // One test per block: each drives a real editor, which is slow enough under jsdom to add up.
  it.each(BLOCKS.map((block) => [block.id, block]))(
    "replaces the typed text with %s",
    (id, block) => {
      const host = document.body.appendChild(document.createElement("div"));
      quill = new Quill(host, { modules: { toolbar: false } });
      quill.setText("words /qu\n");
      quill.setSelection(9, 0);
      chooseBlock(quill, block, 6, "qu");
      expect(quill.getText()).not.toContain("/qu");
      expect(quill.getText().startsWith("words ")).toBe(true);
    },
  );
});
