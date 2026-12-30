import { isValidDocument } from "@converge/sync-engine";
import { describe, expect, it } from "vitest";
import sampleDocument from "./sampleDocument";

describe("sample document", () => {
  const content = JSON.parse(sampleDocument.content);

  it("is a document the sync engine accepts (insert-only, ends with a newline)", () => {
    expect(isValidDocument(content)).toBe(true);
    expect(content.ops.at(-1).insert.endsWith("\n")).toBe(true);
  });

  it("puts line formats on the newline, where the editor reads them", () => {
    const headings = content.ops.filter((op) => op.attributes?.header);
    expect(headings.length).toBeGreaterThan(0);
    for (const op of headings) expect(op.insert).toBe("\n");
  });

  it("has a title for the dashboard", () => {
    expect(sampleDocument.name).toBe("Welcome to Converge");
  });
});
