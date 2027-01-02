// Mutation sweep for the sync engine: applies ONE deliberate bug at a time to the source, runs the test suite,
// and restores the file. A mutant that makes no test fail "survived", which means a gap in the tests.
//
// Run from the repo root:   node benchmarks/mutants.mjs      (a few minutes; every file it touches is restored)
// Keep the machine awake: if a test timer fires because the laptop slept, the result is flagged, not trusted.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const pkg = fileURLToPath(new URL("../packages/sync-engine", import.meta.url));
// Vitest colours its output; the codes sit between "FAIL" and the test name, so strip them first.
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

const mutants = [
  [
    "embed counted as length 0",
    "src/delta.ts",
    'typeof op.insert === "string" ? op.insert.length : 1',
    'typeof op.insert === "string" ? op.insert.length : 0',
  ],
  [
    "history boundary off by one",
    "src/server.ts",
    "base < this.#oldestBase ?",
    "base < this.#oldestBase - 1 ?",
  ],
  [
    "client table FIFO not LRU",
    "src/server.ts",
    "    this.#clients.delete(clientId); // re-insert so this client becomes the most recent\n",
    "",
  ],
  [
    "retain/delete accept non-integers",
    "src/delta.ts",
    'typeof value === "number" && Number.isSafeInteger(value) && value > 0',
    'typeof value === "number" && value > 0',
  ],
  [
    "attributes allowed on delete",
    "src/delta.ts",
    'isPositiveInt(op.delete) && !("attributes" in op)',
    "isPositiveInt(op.delete)",
  ],
  [
    "__proto__ allowed in attributes",
    "src/delta.ts",
    "!FORBIDDEN_KEYS.has(key) && isPrimitive(v)",
    "isPrimitive(v)",
  ],
  [
    "server lets the later edit win formatting",
    "src/server.ts",
    "goesFirst(op.clientId, entry.op.clientId), true)",
    "goesFirst(op.clientId, entry.op.clientId), false)",
  ],
  [
    "server ignores the id order at insert ties",
    "src/server.ts",
    "goesFirst(op.clientId, entry.op.clientId), true)",
    "false, true)",
  ],
  [
    "ties ordered by id without the mark",
    "src/ties.ts",
    "clientId.startsWith(ORDERED_ID_MARK) &&",
    "",
  ],
  [
    "client buffer not adjusted",
    "src/client.ts",
    "const adjusted = transformPast(delta, remote, oursFirst, true);",
    "const adjusted = delta;",
  ],
  [
    "rebase keeps old base revision",
    "src/client.ts",
    "    this.#inflight.baseRevision = this.#revision;\n",
    "",
  ],
  [
    "duplicate check removed",
    "src/server.ts",
    'if (op.seq === known.seq) return { status: "duplicate", revision: known.revision };',
    "",
  ],
  [
    "server returns stored ops uncopied",
    "src/server.ts",
    "return copyOp(serverOp);",
    "return serverOp;",
  ],
];

function runSuite() {
  const run = spawnSync("npx", ["vitest", "run"], {
    cwd: pkg,
    shell: true,
    encoding: "utf8",
    timeout: 240_000,
  });
  const output = (run.stdout + run.stderr).replace(ANSI, "");
  return {
    anyFailed: /Tests\s+\d+ failed/.test(output),
    timedOut: /timed out/i.test(output),
    firstFailure: /FAIL\s+(\S+ > .+)/.exec(output)?.[1]?.trim() ?? "",
  };
}

const lines = [];
for (const [name, file, from, to] of mutants) {
  const path = `${pkg}/${file}`;
  const original = readFileSync(path, "utf8");
  if (!original.includes(from)) {
    lines.push(`NOT APPLIED  ${name} (pattern not found, the mutant list is out of date)`);
    continue;
  }
  try {
    writeFileSync(path, original.replace(from, to));
    const { anyFailed, timedOut, firstFailure } = runSuite();
    const verdict = !anyFailed ? "SURVIVED" : timedOut ? "killed?" : "killed";
    lines.push(`${verdict.padEnd(9)} ${name}`);
    if (firstFailure) lines.push(`            first failing test: ${firstFailure.slice(0, 120)}`);
  } finally {
    writeFileSync(path, original);
  }
}
console.log(lines.join("\n"));
