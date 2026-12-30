import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runChaosScenario, runScenario } from "./helpers.js";

/**
 * Property: whatever N clients type, in whatever order the network delivers it, once everything is
 * delivered all clients and the server hold byte-identical documents.
 *
 * A failure prints fast-check's seed and the scenario's own seed. To replay, call `runScenario(seed, clients, steps)`.
 * Run bigger with: npm run fuzz -w @converge/sync-engine -- 20000
 */
const RUNS = Number(process.env.FUZZ_RUNS ?? 300);
// Roughly 2 ms per scenario, with generous headroom, so a big run is not killed by the default 5 s limit.
const TIMEOUT_MS = Math.max(5000, RUNS * 20);

describe("convergence (property-based)", () => {
  it(
    "all clients converge with the server under random concurrent edits",
    () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 0, max: 2 ** 31 - 1 }),
          fc.integer({ min: 2, max: 5 }),
          fc.integer({ min: 1, max: 80 }),
          (seed, clientCount, steps) => {
            const problem = runScenario(seed, clientCount, steps);
            if (problem)
              throw new Error(
                `seed=${String(seed)} clients=${String(clientCount)} steps=${String(steps)}: ${problem}`,
              );
          },
        ),
        { numRuns: RUNS },
      );
    },
    TIMEOUT_MS,
  );

  it(
    "converges even when the network duplicates, reorders and drops messages, and history is tiny",
    () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 0, max: 2 ** 31 - 1 }),
          fc.integer({ min: 2, max: 4 }),
          fc.integer({ min: 1, max: 80 }),
          fc.constantFrom(2, 4, 12, 1000),
          (seed, clientCount, steps, historyLimit) => {
            const { problem } = runChaosScenario(seed, clientCount, steps, historyLimit);
            if (problem) {
              throw new Error(
                `CHAOS seed=${String(seed)} clients=${String(clientCount)} steps=${String(steps)} historyLimit=${String(historyLimit)}: ${problem}`,
              );
            }
          },
        ),
        { numRuns: RUNS },
      );
    },
    TIMEOUT_MS,
  );

  it("the chaos scenarios really do exercise rebase and reload (so the test above is not vacuous)", () => {
    let rebases = 0;
    let reloads = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const result = runChaosScenario(seed, 4, 80, 3);
      rebases += result.rebases;
      reloads += result.reloads;
    }
    console.log(
      `chaos coverage over 400 scenarios (historyLimit 3): rebases=${String(rebases)} reloads=${String(reloads)}`,
    );
    expect(rebases).toBeGreaterThan(0);
    expect(reloads).toBeGreaterThan(0);
  });
});
