import { describe, expect, it } from "vitest";
import { MAX_EMBED_BYTES, isTooLargeToSync } from "./editLimits";

const image = (bytes) => ({ insert: { image: `data:image/png;base64,${"A".repeat(bytes)}` } });

describe("isTooLargeToSync", () => {
  it("refuses a picture that does not fit in a message", () => {
    expect(isTooLargeToSync({ ops: [{ retain: 3 }, image(MAX_EMBED_BYTES)] })).toBe(true);
  });

  it("accepts a small picture, and any amount of text", () => {
    expect(isTooLargeToSync({ ops: [image(1000), { insert: "a".repeat(2_000_000) }] })).toBe(false);
  });

  it("refuses formatting too big to send, such as an enormous link", () => {
    const link = `https://example.com/${"a".repeat(MAX_EMBED_BYTES)}`;
    expect(isTooLargeToSync({ ops: [{ insert: "x", attributes: { link } }] })).toBe(true);
  });
});
