import { toDelta } from "@converge/sync-engine";
import { describe, expect, it } from "vitest";
import { mergeDraft } from "./offlineMerge";

const doc = (text) => ({ ops: [{ insert: `${text}\n` }] });
const textAfter = (current, merge) =>
  toDelta(current)
    .compose(merge.change)
    .ops.map((op) => op.insert)
    .join("");

/** Typed "one " (in flight as edit 3), then "two " waiting behind it. */
const draft = {
  seq: 3,
  waiting: 1,
  base: doc("start."),
  sent: doc("one start."),
  mine: doc("one two start."),
};

describe("putting unsent work back", () => {
  it("applies all of it when none had arrived, keeping what others did meanwhile", () => {
    const current = doc("start. And more");
    const merge = mergeDraft(draft, 2, current);

    expect(textAfter(current, merge)).toBe("one two start. And more\n");
  });

  it("applies only what was still waiting when the edit in flight had arrived", () => {
    const current = doc("one start. And more");
    const merge = mergeDraft(draft, 3, current);

    expect(textAfter(current, merge)).toBe("one two start. And more\n");
  });

  it("applies nothing when all of it had arrived", () => {
    expect(mergeDraft(draft, 4, doc("one two start."))).toEqual({ kind: "nothing" });
    expect(mergeDraft({ ...draft, waiting: 0 }, 5, doc("anything"))).toEqual({ kind: "nothing" });
    expect(mergeDraft({ ...draft, waiting: 0, mine: draft.sent }, 3, doc("one start."))).toEqual({
      kind: "nothing",
    });
  });

  it("does not guess when only part of a large paste arrived", () => {
    expect(mergeDraft({ ...draft, waiting: 4 }, 5, doc("x"))).toEqual({ kind: "cannot" });
  });

  it("does not merge into a document that has mostly been replaced", () => {
    const long = "An old line of writing.\n".repeat(20);
    const stored = { ...draft, base: doc(long), sent: doc(long), mine: doc(`${long}new`) };

    expect(mergeDraft(stored, 0, doc("Something else entirely"))).toEqual({ kind: "cannot" });
  });

  it("keeps an addition made inside text that someone else deleted", () => {
    const stored = {
      ...draft,
      waiting: 0,
      base: doc("abcdef"),
      sent: doc("abcdef"),
      mine: doc("abcXdef"),
    };
    const current = doc("af");

    expect(textAfter(current, mergeDraft(stored, 0, current))).toBe("aXf\n");
  });
});
