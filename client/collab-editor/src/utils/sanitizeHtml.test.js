import { describe, expect, it } from "vitest";
import { sanitizeHtml } from "./sanitizeHtml";

// Regression tests for audit S2: stored HTML was rendered with dangerouslySetInnerHTML unsanitized.
describe("sanitizeHtml", () => {
  it("removes event-handler attributes", () => {
    expect(sanitizeHtml('<img src="x" onerror="alert(1)">')).not.toMatch(/onerror/i);
  });

  it("removes script tags and their contents", () => {
    const out = sanitizeHtml("<p>hi</p><script>alert(1)</script>");
    expect(out).not.toMatch(/script|alert/i);
    expect(out).toContain("<p>hi</p>");
  });

  it("removes javascript: links", () => {
    expect(sanitizeHtml('<a href="javascript:alert(1)">click</a>')).not.toMatch(/javascript:/i);
  });

  it("keeps ordinary rich-text formatting", () => {
    const html =
      "<h1>Title</h1><p><strong>bold</strong> and <em>italic</em></p><ul><li>one</li></ul>";
    expect(sanitizeHtml(html)).toBe(html);
  });

  it("returns an empty string for empty or missing input", () => {
    expect(sanitizeHtml("")).toBe("");
    expect(sanitizeHtml(undefined)).toBe("");
  });
});
