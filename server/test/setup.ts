import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inject } from "vitest";

// Runs before every test file, and before the server code is imported, so the app sees these values.
function loadTestEnv(): void {
  const text = readFileSync(join(__dirname, "..", ".env.test"), "utf8");
  for (const line of text.split("\n")) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (match?.[1] && match[2] !== undefined) process.env[match[1]] = match[2];
  }
}

function useIsolatedDatabase(): void {
  const base = inject("mongoBaseUri");
  // Safety net: a test must never be pointed at a real database.
  if (!base.startsWith("mongodb://127.0.0.1:")) {
    throw new Error(`Refusing to run tests against non-local database: ${base.slice(0, 20)}...`);
  }
  process.env.MONGODB_URI = `${base}test_${String(process.pid)}`;
}

loadTestEnv();
useIsolatedDatabase();
