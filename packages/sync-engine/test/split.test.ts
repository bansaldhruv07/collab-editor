import fc from "fast-check";
import Delta from "quill-delta";
import { describe, expect, it } from "vitest";
import { MAX_EDIT_BYTES, SyncClient, fingerprint, jsonBytes, splitDelta } from "../src/index.js";
import {
  START,
  j,
  mulberry32,
  randomEdit,
  runChaosScenario,
  runScenario,
  text,
} from "./helpers.js";

const RUNS = Number(process.env.FUZZ_RUNS ?? 300);
const TIMEOUT_MS = Math.max(5000, RUNS * 40);

const applyAll = (document: Delta, pieces: Delta[]): Delta =>
  pieces.reduce((current, piece) => current.compose(piece), document);

/** Long enough strings, with awkward characters, that a small budget really has to cut them. */
const awkwardText = fc
  .array(fc.constantFrom("a", "b", " ", "\n", '"', "\\", "é", "€", "😀", "\u0001"), {
    minLength: 1,
    maxLength: 200,
  })
  .map((chars) => chars.join(""));

describe("splitDelta", () => {
  it(
    "pieces applied in order give the same document, and each fits the budget",
    () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 0, max: 2 ** 31 - 1 }),
          awkwardText,
          fc.integer({ min: 80, max: 400 }),
          (seed, pasted, maxBytes) => {
            const rng = mulberry32(seed);
            const start = new Delta(START.ops);
            const random = new Delta(randomEdit(rng, start.length()).ops);
            const at = Math.floor(rng() * start.length());
            const edit = random.compose(new Delta().retain(at).insert(pasted, { bold: true }));
            const pieces = splitDelta(edit, { maxBytes, maxOps: 1000 });
            expect(fingerprint(applyAll(start, pieces))).toBe(fingerprint(start.compose(edit)));
            for (const piece of pieces) expect(jsonBytes(piece.ops)).toBeLessThanOrEqual(maxBytes);
          },
        ),
        { numRuns: RUNS },
      );
    },
    TIMEOUT_MS,
  );

  it("never cuts a surrogate pair in half", () => {
    const pieces = splitDelta(new Delta().insert("😀".repeat(100)), { maxBytes: 64, maxOps: 10 });
    expect(pieces.length).toBeGreaterThan(1);
    for (const piece of pieces) {
      for (const op of piece.ops) {
        if (typeof op.insert === "string") expect(op.insert).toMatch(/^(😀)+$/u);
      }
    }
  });

  it("keeps the number of steps under the limit", () => {
    const edit = new Delta();
    for (let i = 0; i < 50; i += 1) edit.insert("x", i % 2 === 0 ? { bold: true } : undefined);
    const pieces = splitDelta(edit, { maxBytes: 1_000_000, maxOps: 8 });
    for (const piece of pieces) expect(piece.ops.length).toBeLessThanOrEqual(9); // 8 plus the skip
    expect(fingerprint(applyAll(new Delta(), pieces))).toBe(fingerprint(edit));
  });

  it("gives an embed that is bigger than the budget a piece of its own", () => {
    const edit = new Delta()
      .insert("a")
      .insert({ image: "x".repeat(500) })
      .insert("b");
    const pieces = splitDelta(edit, { maxBytes: 100, maxOps: 10 });
    expect(fingerprint(applyAll(new Delta(), pieces))).toBe(fingerprint(edit));
  });

  it("leaves an ordinary edit alone", () => {
    const edit = new Delta().retain(3).insert("hi");
    expect(splitDelta(edit, { maxBytes: MAX_EDIT_BYTES, maxOps: 100 })).toEqual([edit]);
  });
});

describe("large edits through the client", () => {
  const newClient = () =>
    new SyncClient({ clientId: "c", revision: 0, content: j(new Delta().insert("\n")) });

  it("sends a paste bigger than one message in pieces that all fit", () => {
    const client = newClient();
    const big = "lorem ipsum ".repeat(150_000); // about 1.8 MB
    let op = client.edit(j(new Delta().insert(big)));
    let server = new Delta().insert("\n");
    let revision = 0;
    let sent = 0;
    while (op) {
      expect(jsonBytes(op.delta.ops)).toBeLessThanOrEqual(MAX_EDIT_BYTES);
      server = server.compose(new Delta(op.delta.ops));
      sent += 1;
      revision += 1;
      const outcome = client.receive({ revision, clientId: "c", seq: op.seq, delta: op.delta });
      op = outcome.kind === "ack" ? (outcome.send ?? null) : null;
    }
    expect(sent).toBeGreaterThan(3);
    expect(client.state).toBe("synced");
    expect(text(server)).toBe(`${big}\n`);
  });

  it("does not let typing done while waiting grow past one message", () => {
    const client = newClient();
    const first = client.edit(j(new Delta().insert("a")));
    for (let i = 0; i < 5; i += 1) client.edit(j(new Delta().insert("x".repeat(200_000))));
    if (!first) throw new Error("expected an edit to send");
    let outcome = client.receive({ revision: 1, clientId: "c", seq: 1, delta: first.delta });
    let revision = 1;
    while (outcome.kind === "ack" && outcome.send) {
      expect(jsonBytes(outcome.send.delta.ops)).toBeLessThanOrEqual(MAX_EDIT_BYTES);
      revision += 1;
      outcome = client.receive({ ...outcome.send, revision });
    }
    expect(client.state).toBe("synced");
  });

  it(
    "still converges when every edit is cut into many pieces",
    () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 0, max: 2 ** 31 - 1 }),
          fc.integer({ min: 2, max: 5 }),
          fc.integer({ min: 1, max: 80 }),
          fc.integer({ min: 20, max: 120 }),
          (seed, clients, steps, maxEditBytes) => {
            expect(runScenario(seed, clients, steps, maxEditBytes)).toBe("");
          },
        ),
        { numRuns: RUNS },
      );
    },
    TIMEOUT_MS,
  );

  it(
    "still converges in pieces on a network that loses, repeats and reorders",
    () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 0, max: 2 ** 31 - 1 }),
          fc.integer({ min: 2, max: 4 }),
          fc.integer({ min: 1, max: 80 }),
          fc.constantFrom(2, 4, 12, 1000),
          fc.integer({ min: 20, max: 120 }),
          (seed, clients, steps, history, maxEditBytes) => {
            expect(runChaosScenario(seed, clients, steps, history, maxEditBytes).problem).toBe("");
          },
        ),
        { numRuns: RUNS },
      );
    },
    TIMEOUT_MS,
  );
});
