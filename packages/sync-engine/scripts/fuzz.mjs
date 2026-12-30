// Usage: npm run fuzz -w @converge/sync-engine -- 20000   (number of random scenarios, default 5000)
import { spawnSync } from "node:child_process";

const runs = process.argv[2] ?? "5000";
const result = spawnSync("npx", ["vitest", "run", "test/fuzz.test.ts"], {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, FUZZ_RUNS: runs },
});
process.exit(result.status ?? 1);
