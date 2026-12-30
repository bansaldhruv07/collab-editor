// Deterministic sweep of 40,000 scenarios (sizes drawn from a fixed seed). Reports divergences and the slowest one.
// Run: npm run sweep -w @converge/sync-engine -- <log-file>
import { appendFileSync } from "node:fs";
import { mulberry32, runScenario } from "./helpers.js";

const TOTAL = 40_000;
const logFile = process.argv[2] ?? "sweep.log";
const log = (line: string): void => {
  appendFileSync(logFile, `${line}\n`);
};

const sizes = mulberry32(99);
let worst = { ms: 0, seed: 0, clients: 0, steps: 0 };
let diverged = 0;
const started = performance.now();
log("start");

for (let i = 0; i < TOTAL; i++) {
  const seed = Math.floor(sizes() * 2 ** 31);
  const clients = 2 + Math.floor(sizes() * 4);
  const steps = 1 + Math.floor(sizes() * 80);
  // A progress line before each batch shows exactly which scenario was running if the process ever hangs.
  if (i % 500 === 0)
    log(
      `about to run #${String(i)} seed=${String(seed)} clients=${String(clients)} steps=${String(steps)}`,
    );
  const begin = performance.now();
  if (runScenario(seed, clients, steps) !== "") diverged++;
  const ms = performance.now() - begin;
  if (ms > worst.ms) worst = { ms, seed, clients, steps };
}

log(
  `DONE scenarios=${String(TOTAL)} total_ms=${String(Math.round(performance.now() - started))} diverged=${String(diverged)} worst=${JSON.stringify(worst)}`,
);
