import Delta from "quill-delta";
import { describe, expect, it } from "vitest";
import { Network, j, mulberry32, text } from "./helpers.js";

const START = j(new Delta().insert("[]\n"));

/**
 * Several people type a word each, one letter per edit, all starting at the same spot, while messages arrive in any
 * order. Returns the text they end with, and fails if they do not all end with the same one.
 */
function typeAtOneSpot(seed: number, words: string[], prefixes: string[]): string {
  const rng = mulberry32(seed);
  const net = new Network(words.length, { start: START, prefixes });
  const typed = words.map(() => 0);
  const carets = words.map(() => 1);
  while (typed.some((count, i) => count < (words[i]?.length ?? 0))) {
    const i = Math.floor(rng() * words.length);
    if (rng() < 0.4) {
      const letter = words[i]?.[typed[i] ?? 0];
      if (letter === undefined) continue;
      // The caret stays right after this person's own letters, wherever other people's text has pushed them.
      const content = text(net.clients[i]?.content ?? new Delta());
      const mine = words[i]?.slice(0, typed[i]) ?? "";
      const caret = mine === "" ? (carets[i] ?? 1) : content.indexOf(mine.at(-1) ?? "") + 1;
      net.edit(i, j(new Delta().retain(caret).insert(letter)));
      typed[i] = (typed[i] ?? 0) + 1;
    } else if (rng() < 0.5) net.deliverToServer(i);
    else net.deliverToClient(i);
  }
  net.drain(rng);
  expect(net.disagreement()).toBe("");
  return text(net.server.content);
}

// No letter repeats anywhere, so each person's caret can be found by their last letter.
const WORDS = ["abcdefg", "tuvwxyz", "KLMNOPQ"];

describe("typing at the same spot", () => {
  it.each([2, 3])("keeps each of %i people's words in one piece", (people) => {
    const words = WORDS.slice(0, people);
    const broken: string[] = [];
    for (let seed = 1; seed <= 500; seed += 1) {
      const result = typeAtOneSpot(
        seed,
        words,
        words.map(() => "~"),
      );
      if (!words.every((word) => result.includes(word))) broken.push(`${String(seed)}: ${result}`);
    }
    expect(broken).toEqual([]);
  });

  it("does not depend on which of them has the earlier id", () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const result = typeAtOneSpot(seed, WORDS.slice(0, 2), ["~z", "~a"]);
      expect(result).toContain("abcdefg");
      expect(result).toContain("tuvwxyz");
    }
  });

  it("still agrees when only some of them use ids that order ties", () => {
    for (let seed = 1; seed <= 300; seed += 1) typeAtOneSpot(seed, WORDS, ["~", "", "~"]);
  });
});

/** What a tab still running the earlier release relies on: with it, the server's order decides, whoever's id is lower. */
describe("a tie with an id that has no mark", () => {
  it.each([
    [["", "~"], 0, "[XY]"],
    [["", "~"], 1, "[YX]"],
    [["~", ""], 0, "[XY]"],
    [["~", ""], 1, "[YX]"],
  ] as const)("ids marked %j, person %i heard first: %s", (prefixes, first, expected) => {
    const net = new Network(2, { start: START, prefixes });
    net.edit(0, j(new Delta().retain(1).insert("X")));
    net.edit(1, j(new Delta().retain(1).insert("Y")));
    net.deliverToServer(first);
    net.deliverToServer(1 - first);
    net.drain(mulberry32(1));
    expect(net.disagreement()).toBe("");
    expect(text(net.server.content)).toBe(`${expected}\n`);
  });
});
