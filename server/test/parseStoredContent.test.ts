import { describe, expect, it } from "vitest";
import { parseStoredContent } from "../src/sync/sessions.js";

// A pure function, so no database or server is needed.
describe("parseStoredContent", () => {
  it("accepts saved Delta JSON and keeps it", () => {
    const stored = JSON.stringify({ ops: [{ insert: "Hi\n" }] });
    expect(parseStoredContent(stored)).toEqual({ ops: [{ insert: "Hi\n" }] });
  });

  it("adds the line break Quill always ends a document with", () => {
    expect(parseStoredContent(JSON.stringify({ ops: [{ insert: "Hi" }] }))).toEqual({
      ops: [{ insert: "Hi" }, { insert: "\n" }],
    });
  });

  it("treats non-JSON content as plain text", () => {
    expect(parseStoredContent("just words")).toEqual({
      ops: [{ insert: "just words" }, { insert: "\n" }],
    });
  });

  it("treats empty content as an empty Quill document", () => {
    expect(parseStoredContent("")).toEqual({ ops: [{ insert: "\n" }] });
  });

  it("does not trust stored JSON that is not a valid insert-only document", () => {
    const hostile = JSON.stringify({ ops: [{ retain: 4 }] }); // an edit, not a document
    expect(parseStoredContent(hostile).ops[0]).toEqual({ insert: hostile });
  });
});
