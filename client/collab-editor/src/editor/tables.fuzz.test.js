// @vitest-environment node
// Random table editing by several people at once, through the real engine. Whatever the order things arrive in, they
// must end with one document in which every table is rectangular.
import { describe, it, expect } from "vitest";
import Delta from "quill-delta";
import {
  ServerDocument,
  SyncClient,
  findTables,
  fingerprintJSON,
  repairTables,
} from "@converge/sync-engine";
import * as table from "./tables";

/** A small seeded generator, so that a failure can be run again. */
function random(seed) {
  let state = seed;
  return (below) => {
    state = (state * 48271) % 2147483647;
    return state % below;
  };
}

const textOf = (content) =>
  content.ops.map((op) => (typeof op.insert === "string" ? op.insert : "￼")).join("");

function randomEdit(next, content, word) {
  const ops = content.ops;
  const text = textOf(content);
  const index = next(text.length);
  const kind = next(20);
  if (!table.tableAt(ops, index)) {
    if (kind < 5) return table.insertTable(ops, index, 1 + next(3), 1 + next(3))?.change;
    return new Delta().retain(index).insert(word);
  }
  if (kind < 4) return table.insertRow(ops, index, next(2) === 0)?.change;
  if (kind < 8) return table.insertColumn(ops, index, next(2) === 0)?.change;
  if (kind < 10) return table.deleteRow(ops, index)?.change;
  if (kind < 12) return table.deleteColumn(ops, index)?.change;
  if (kind < 13) return table.deleteTable(ops, index)?.change;
  return new Delta().retain(index).insert(word);
}

const isRectangular = (content) =>
  findTables(content).every(
    (found) =>
      new Set(found.rows.map((row) => row.cells.length)).size === 1 &&
      new Set(found.rows.map((row) => row.id)).size === found.rows.length,
  );

/** Runs one session. With `repair`, the server mends tables after every edit, as the real one does. */
function session(seed, { repair, people = 3, steps = 120 }) {
  const next = random(seed);
  const initial = {
    ops: new Delta()
      .insert("intro\n")
      .insert("a")
      .insert("\n", { table: "row-one" })
      .insert("b")
      .insert("\n", { table: "row-one" })
      .insert("c")
      .insert("\n", { table: "row-two" })
      .insert("d")
      .insert("\n", { table: "row-two" })
      .insert("end\n").ops,
  };
  const server = new ServerDocument({ content: initial });
  let repairs = 0;
  const users = Array.from({ length: people }, (_, i) => ({
    client: new SyncClient({ clientId: `u${i}`, revision: 0, content: initial }),
    outbox: [],
    inbox: [],
  }));
  const broadcast = (op) => users.forEach((user) => user.inbox.push(op));
  const deliverToServer = (user) => {
    const result = server.receive(user.outbox.shift());
    expect(result.status).toBe("applied");
    broadcast(result.op);
    const fix = repair && repairTables(server.snapshot().content);
    if (!fix) return;
    repairs += 1;
    const repaired = server.receive({
      clientId: "server",
      seq: repairs,
      baseRevision: server.revision,
      delta: fix,
    });
    expect(repaired.status).toBe("applied");
    broadcast(repaired.op);
    // The rule itself: after every edit the server holds only sound tables.
    expect(repairTables(server.snapshot().content), `seed ${seed}`).toBeNull();
  };
  const deliverToUser = (user) => {
    const outcome = user.client.receive(user.inbox.shift());
    expect(["remote", "ack", "duplicate"]).toContain(outcome.kind);
    if (outcome.kind === "ack" && outcome.send) user.outbox.push(outcome.send);
  };

  for (let step = 0; step < steps; step += 1) {
    const user = users[next(people)];
    const roll = next(10);
    if (roll < 4) {
      const change = randomEdit(next, { ops: user.client.content.ops }, `w${step} `);
      const op = change && user.client.edit({ ops: change.ops });
      if (op) user.outbox.push(op);
    } else if (roll < 7 && user.outbox.length) deliverToServer(user);
    else if (user.inbox.length) deliverToUser(user);
  }
  while (users.some((user) => user.outbox.length || user.inbox.length)) {
    for (const user of users) {
      if (user.outbox.length) deliverToServer(user);
      if (user.inbox.length) deliverToUser(user);
    }
  }
  const final = server.snapshot().content;
  return {
    converged: users.every(
      (user) => fingerprintJSON({ ops: user.client.content.ops }) === fingerprintJSON(final),
    ),
    rectangular: isRectangular(final),
    tables: findTables(final).length,
    repairs,
  };
}

const SEEDS = Array.from({ length: 400 }, (_, i) => i + 1);

describe("tables edited by several people at once", () => {
  it("always converge, but merging alone leaves many tables malformed", () => {
    const results = SEEDS.map((seed) => session(seed, { repair: false }));
    expect(results.filter((r) => !r.converged)).toEqual([]);
    const malformed = results.filter((r) => !r.rectangular).length;
    console.log(`without repair: ${malformed} of ${SEEDS.length} sessions ended malformed`);
    expect(malformed).toBeGreaterThan(0);
  }, 60_000);

  it("always converge to rectangular tables when the server repairs them", () => {
    const bad = [];
    let repairs = 0;
    let tables = 0;
    for (const seed of SEEDS) {
      const result = session(seed, { repair: true });
      if (!result.converged || !result.rectangular) bad.push({ seed, ...result });
      repairs += result.repairs;
      tables += result.tables;
    }
    console.log(`with repair: ${repairs} repairs, ${tables} tables at the end, ${bad.length} bad`);
    expect(bad).toEqual([]);
    expect(tables).toBeGreaterThan(SEEDS.length / 4);
  }, 60_000);
});
