import Delta from "quill-delta";
import { describe, expect, it } from "vitest";
import { MAX_DIFF_LENGTH, changeBetween } from "../src/index.js";

/** A small seeded generator, so a failure can be reproduced. */
function random(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state * 48271) % 2147483647;
    return state % below;
  };
}

const paragraph = (next: (below: number) => number, length: number) =>
  Array.from({ length }, () => "abcdefgh 👋"[next(10)] ?? "a").join("");

function randomDocument(next: (below: number) => number, lines: string[]): Delta {
  const document = new Delta();
  for (const line of lines) {
    const roll = next(10);
    if (roll === 0) document.insert({ image: "data:," });
    document.insert(line, roll === 1 ? { bold: true } : {});
    document.insert("\n", roll === 2 ? { header: 1 } : {});
  }
  return document;
}

describe("changeBetween", () => {
  it("turns the first document into the second, whatever changed", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const next = random(seed);
      const lines = Array.from({ length: 1 + next(60) }, () => paragraph(next, next(300)));
      const edited = lines.flatMap((line) => {
        const roll = next(12);
        if (roll === 0) return [];
        if (roll === 1) return [line, paragraph(next, next(200))];
        if (roll === 2) return [`${line.slice(0, next(line.length + 1))}changed`];
        return [line];
      });
      const before = randomDocument(next, lines);
      const after = randomDocument(next, edited);
      expect(before.compose(changeBetween(before, after)).ops, `seed ${String(seed)}`).toEqual(
        after.ops,
      );
    }
  });

  it("leaves unchanged paragraphs of a long document alone", () => {
    const lines = Array.from({ length: 500 }, (_, i) => `Paragraph ${String(i)} of the report.\n`);
    const before = new Delta().insert(lines.join(""));
    const after = new Delta().insert(
      lines
        .map((line, i) => (i === 10 || i === 400 ? line.replace("report", "essay") : line))
        .join(""),
    );
    const change = changeBetween(before, after);
    const touched = change.ops.reduce(
      (sum, op) =>
        sum + (typeof op.insert === "string" ? op.insert.length : 0) + (Number(op.delete) || 0),
      0,
    );
    expect(before.compose(change).ops).toEqual(after.ops);
    expect(touched).toBeLessThan(40);
  });

  it("stays quick on long documents that have nothing in common", () => {
    const next = random(7);
    const unrelated = () =>
      new Delta()
        .insert(`${paragraph(next, 100_000)}\n`)
        .insert(
          Array.from({ length: 3 * MAX_DIFF_LENGTH }, () => `${paragraph(next, 12)}\n`).join(""),
        );
    const before = unrelated();
    const after = unrelated();
    const started = Date.now();
    const change = changeBetween(before, after);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(before.compose(change).ops).toEqual(after.ops);
  });
});
