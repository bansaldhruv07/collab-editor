import Delta from "quill-delta";
import { describe, expect, it } from "vitest";
import { fingerprint } from "../src/index.js";
import { START, mulberry32, randomEdit } from "./helpers.js";

/**
 * The "before" picture: what the app did before the sync engine. Each client applies its own edit at once,
 * and the server forwards the raw edit to everyone else, who apply it as is (no ordering, no transform).
 * This is an in-process model of that behavior (the audit measured it against the real server).
 *
 * It is a negative control: if this did NOT diverge, the convergence test above would prove nothing.
 */
function naiveScenarioDiverges(seed: number, clientCount: number, steps: number): boolean {
  const rng = mulberry32(seed);
  const docs = Array.from(
    { length: clientCount },
    () => new Delta(START.ops.map((op) => ({ ...op }))),
  );
  const inbox: Delta[][] = docs.map(() => []);
  for (let step = 0; step < steps; step++) {
    const who = Math.floor(rng() * clientCount);
    const doc = docs[who] ?? new Delta();
    if (rng() < 0.5) {
      const edit = new Delta(randomEdit(rng, doc.length()).ops);
      docs[who] = doc.compose(edit);
      inbox.forEach((queue, i) => {
        if (i !== who) queue.push(edit);
      });
    } else {
      const incoming = inbox[who]?.shift();
      if (incoming) docs[who] = doc.compose(incoming);
    }
  }
  docs.forEach((doc, i) => {
    for (const incoming of inbox[i] ?? []) docs[i] = (docs[i] ?? new Delta()).compose(incoming);
  });
  return new Set(docs.map(fingerprint)).size > 1;
}

describe("naive broadcast (negative control)", () => {
  it("diverges in many random scenarios, so the convergence test can actually fail", () => {
    const trials = 300;
    let diverged = 0;
    for (let seed = 1; seed <= trials; seed++) if (naiveScenarioDiverges(seed, 2, 12)) diverged++;
    console.log(
      `naive broadcast diverged in ${String(diverged)}/${String(trials)} random scenarios (2 clients, 12 steps)`,
    );
    expect(diverged).toBeGreaterThan(trials / 10);
  });
});
