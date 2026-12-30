import { describe, expect, it } from "vitest";
import { colorForId, DOC_COLORS } from "./docColor";
import { outlineFromOps, textStats } from "./outline";
import { greetingFor, timeAgo } from "./relativeTime";

describe("timeAgo", () => {
  const now = Date.parse("2026-03-10T12:00:00Z");
  const ago = (ms) => new Date(now - ms).toISOString();
  it("says how long ago, from seconds to days, then gives a date", () => {
    expect(timeAgo(ago(5_000), now)).toBe("just now");
    expect(timeAgo(ago(5 * 60_000), now)).toBe("5 min ago");
    expect(timeAgo(ago(3 * 3_600_000), now)).toBe("3 h ago");
    expect(timeAgo(ago(30 * 3_600_000), now)).toBe("yesterday");
    expect(timeAgo(ago(4 * 86_400_000), now)).toBe("4 days ago");
    expect(timeAgo(ago(30 * 86_400_000), now)).toMatch(/Feb \d+, 2026/);
  });
  it("never goes negative and ignores bad input", () => {
    expect(timeAgo(new Date(now + 60_000).toISOString(), now)).toBe("just now");
    expect(timeAgo("not a date", now)).toBe("");
  });
});

describe("greetingFor", () => {
  it("follows the hour", () => {
    expect(greetingFor(3)).toBe("Burning the midnight oil");
    expect(greetingFor(9)).toBe("Good morning");
    expect(greetingFor(14)).toBe("Good afternoon");
    expect(greetingFor(21)).toBe("Good evening");
  });
});

describe("outlineFromOps", () => {
  it("finds headings by the format on the newline, with their level and start position", () => {
    const ops = [
      { insert: "Intro" },
      { insert: "\n", attributes: { header: 1 } },
      { insert: "Some body text.\n" },
      { insert: "Details" },
      { insert: "\n", attributes: { header: 2 } },
      { insert: "More.\n" },
    ];
    expect(outlineFromOps(ops)).toEqual([
      { id: "0-0", level: 1, text: "Intro", index: 0 },
      { id: "22-1", level: 2, text: "Details", index: 22 },
    ]);
  });

  it("handles formatted words inside a heading and embeds before it", () => {
    const ops = [
      { insert: { image: "x.png" } },
      { insert: "\n" },
      { insert: "Big ", attributes: { bold: true } },
      { insert: "title" },
      { insert: "\n", attributes: { header: 1 } },
    ];
    const [heading] = outlineFromOps(ops);
    expect(heading).toMatchObject({ text: "Big title", level: 1, index: 2 });
  });

  it("skips empty headings and documents without any", () => {
    expect(outlineFromOps([{ insert: "\n", attributes: { header: 1 } }])).toEqual([]);
    expect(outlineFromOps([{ insert: "just text\n" }])).toEqual([]);
    expect(outlineFromOps([])).toEqual([]);
  });
});

describe("textStats", () => {
  it("counts words, characters and reading time", () => {
    expect(textStats("")).toEqual({ words: 0, characters: 0, minutes: 0 });
    expect(textStats("one two  three\n")).toEqual({ words: 3, characters: 11, minutes: 1 });
    expect(textStats("word ".repeat(450)).minutes).toBe(3);
  });
});

describe("colorForId", () => {
  it("is stable for an id and always one of the palette", () => {
    expect(colorForId("abc123")).toBe(colorForId("abc123"));
    expect(DOC_COLORS).toContain(colorForId("anything"));
    expect(colorForId(undefined)).toBeDefined();
  });
  it("spreads different ids over several colours", () => {
    const names = new Set(
      Array.from({ length: 40 }, (_, i) => colorForId(`doc-${String(i)}`).name),
    );
    expect(names.size).toBeGreaterThanOrEqual(4);
  });
});
