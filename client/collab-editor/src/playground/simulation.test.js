import Delta from "quill-delta";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CONDITIONS,
  PRESETS,
  SimulatedNetwork,
  normalizeConditions,
} from "./simulatedNetwork";
import { Simulation, textOf, verdictOf } from "./simulation";

/** A small seeded random generator, so a failing scenario can be replayed. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("SimulatedNetwork", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const collect = (conditions, random) => {
    const events = [];
    const arrived = [];
    const network = new SimulatedNetwork({ random, onEvent: (e) => events.push(e) });
    network.setConditions(conditions);
    return { network, events, arrived };
  };

  it("delivers after the latency, and not before", () => {
    const { network, arrived } = collect({ latencyMs: 500 }, () => 0);
    network.send({ text: "x" }, () => arrived.push("x"));
    vi.advanceTimersByTime(499);
    expect(arrived).toEqual([]);
    expect(network.inFlight).toBe(1);
    vi.advanceTimersByTime(1);
    expect(arrived).toEqual(["x"]);
    expect(network.inFlight).toBe(0);
  });

  it("loses messages when the random draw is under the drop rate, and says so", () => {
    const { network, events, arrived } = collect({ dropPercent: 50 }, () => 0.1);
    network.send({ text: "x" }, () => arrived.push("x"));
    vi.advanceTimersByTime(10_000);
    expect(arrived).toEqual([]);
    expect(events.map((e) => e.kind)).toEqual(["dropped"]);
  });

  it("delivers two copies when duplicating", () => {
    const draws = [0.99, 0.1, 0, 0, 0, 0];
    const { network, arrived } = collect({ duplicatePercent: 50 }, () => draws.shift() ?? 0);
    network.send({ text: "x" }, (copy) => arrived.push(copy));
    vi.advanceTimersByTime(10_000);
    expect(arrived).toEqual([0, 1]);
  });

  it("lets a later message overtake an earlier one when reordering", () => {
    // First message draws a big extra delay, second draws none.
    // Each send draws four numbers: drop, duplicate, jitter, extra delay. Only the first message gets a big extra delay.
    const draws = [0.5, 0.5, 0.5, 0.99, 0.5, 0.5, 0.5, 0];
    const { network, arrived } = collect(
      { latencyMs: 100, reorder: true },
      () => draws.shift() ?? 0,
    );
    network.send({ text: "first" }, () => arrived.push("first"));
    network.send({ text: "second" }, () => arrived.push("second"));
    vi.advanceTimersByTime(10_000);
    expect(arrived).toEqual(["second", "first"]);
  });

  it("keeps every setting inside the slider ranges", () => {
    expect(
      normalizeConditions({
        latencyMs: -5,
        jitterMs: 1e9,
        dropPercent: 200,
        duplicatePercent: "x",
        reorder: 1,
      }),
    ).toEqual({
      latencyMs: 0,
      jitterMs: 3000,
      dropPercent: 90,
      duplicatePercent: 0,
      reorder: true,
    });
    for (const preset of PRESETS) {
      expect(normalizeConditions(preset.conditions)).toEqual(preset.conditions);
    }
    expect(DEFAULT_CONDITIONS.dropPercent).toBe(0);
  });

  it("forgets messages in flight when cleared", () => {
    const { network, arrived } = collect({ latencyMs: 500 }, () => 0);
    network.send({ text: "x" }, () => arrived.push("x"));
    network.clear();
    vi.advanceTimersByTime(10_000);
    expect(arrived).toEqual([]);
    expect(network.inFlight).toBe(0);
  });
});

describe("Simulation: the real client and server over the simulated network", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** A minimal editor for each user: a Delta kept up to date the way the page keeps Quill up to date. */
  function start(options = {}) {
    const simulation = new Simulation({ initialText: "base\n", ...options });
    const people = simulation.users.map((socket, index) => {
      const person = { name: socket.name, doc: new Delta(), session: null };
      person.session = simulation.connectUser(index, {
        onReset: (content) => {
          person.doc = new Delta(content.ops);
        },
        onRemote: (delta) => {
          person.doc = person.doc.compose(new Delta(delta.ops));
        },
      });
      person.type = (position, text) => {
        const delta = new Delta().retain(position).insert(text);
        person.doc = person.doc.compose(delta);
        return person.session.edit({ ops: delta.ops });
      };
      return person;
    });
    return { simulation, people };
  }
  const settle = (ms = 60_000) => vi.advanceTimersByTime(ms);
  const editorText = (person) => textOf(person.doc.ops);

  it("starts both people on the same document", () => {
    const { simulation, people } = start();
    settle(1000);
    expect(people.map(editorText)).toEqual(["base\n", "base\n"]);
    expect(simulation.getState().verdict).toBe("converged");
  });

  it("shows one person's typing to the other", () => {
    const { simulation, people } = start();
    settle(1000);
    people[0].type(0, "Hi ");
    settle(1000);
    expect(editorText(people[1])).toBe("Hi base\n");
    expect(simulation.getState().server.text).toBe("Hi base\n");
  });

  it("transforms two edits made at the same instant over a slow network, and explains it in the log", () => {
    const { simulation, people } = start();
    settle(1000);
    simulation.setConditions({ latencyMs: 800 });
    people[0].type(0, "ALICE ");
    people[1].type(0, "BOB ");
    expect(simulation.getState().verdict).not.toBe("converged"); // still in flight
    settle(10_000);
    const state = simulation.getState();
    expect(state.verdict).toBe("converged");
    expect(editorText(people[0])).toBe(editorText(people[1]));
    expect(editorText(people[0])).toContain("ALICE ");
    expect(editorText(people[0])).toContain("BOB ");
    expect(
      simulation.log.some(
        (e) => e.kind === "server" && e.text.includes("transforming it past 1 edit"),
      ),
    ).toBe(true);
  });

  it("recovers edits made while offline, merging them with the other person's", () => {
    const { simulation, people } = start();
    settle(1000);
    simulation.setOffline(1, true);
    people[1].type(0, "offline-bob ");
    people[0].type(0, "alice ");
    settle(5000);
    expect(simulation.getState().verdict).toBe("offline");
    simulation.setOffline(1, false);
    settle(30_000);
    expect(simulation.getState().verdict).toBe("converged");
    for (const person of people) {
      expect(editorText(person)).toContain("alice ");
      expect(editorText(person)).toContain("offline-bob ");
    }
  });

  it("converges through loss, duplicates and reordering, for many random seeds", () => {
    const chaos = PRESETS.find((p) => p.id === "chaos").conditions;
    for (let seed = 1; seed <= 25; seed++) {
      const random = seeded(seed);
      const { simulation, people } = start({ random });
      settle(5000); // joins can be lost too; the session retries them
      simulation.setConditions(chaos);
      for (let step = 0; step < 12; step++) {
        const person = people[Math.floor(random() * 2)];
        const length = person.doc.length();
        person.type(Math.floor(random() * length), String.fromCharCode(97 + step));
        vi.advanceTimersByTime(Math.floor(random() * 700));
      }
      simulation.setConditions({ ...DEFAULT_CONDITIONS });
      settle(120_000);
      const state = simulation.getState();
      expect(state.verdict, `seed ${String(seed)}`).toBe("converged");
      expect(editorText(people[0]), `seed ${String(seed)}`).toBe(state.server.text);
      expect(editorText(people[1]), `seed ${String(seed)}`).toBe(state.server.text);
      simulation.stop();
    }
  });

  it("reports a diverged editor instead of hiding it", () => {
    const { simulation, people } = start();
    settle(1000);
    people[0].type(0, "x");
    settle(1000);
    // Corrupt the engine's copy on purpose: the overlay must say so.
    const doc = simulation.server.doc;
    doc.receive({
      clientId: "intruder",
      seq: 1,
      baseRevision: doc.revision,
      delta: { ops: [{ insert: "!" }] },
    });
    expect(simulation.getState().users.some((u) => !u.matchesServer)).toBe(true);
  });

  it("lists lost messages in the log", () => {
    const { simulation, people } = start();
    settle(1000);
    simulation.setConditions({ dropPercent: 90 });
    people[0].type(0, "z");
    settle(500);
    expect(simulation.log.some((e) => e.kind === "drop")).toBe(true);
  });

  it("loses a message that was already on the wire when its sender went offline, and still recovers", () => {
    const { simulation, people } = start();
    settle(1000);
    simulation.setConditions({ latencyMs: 800 });
    people[1].type(0, "in-flight ");
    settle(100); // sent, not yet arrived
    simulation.setOffline(1, true);
    settle(2000);
    expect(
      simulation.log.some((e) => e.kind === "lost" && e.text.includes("connection was cut")),
    ).toBe(true);
    expect(simulation.getState().server.text).toBe("base\n"); // the edit never reached the server
    simulation.setOffline(1, false);
    settle(30_000);
    expect(simulation.getState().verdict).toBe("converged");
    expect(simulation.getState().server.text).toContain("in-flight ");
  });
});

describe("verdictOf", () => {
  const user = (over = {}) => ({
    online: true,
    state: "synced",
    revision: 3,
    matchesServer: true,
    ...over,
  });
  it("converged only when quiet, synced, at the server's revision and identical", () => {
    expect(verdictOf({ inFlight: 0, serverRevision: 3, users: [user(), user()] })).toBe(
      "converged",
    );
  });
  it("says diverged when everything is quiet but the content differs", () => {
    const users = [user(), user({ matchesServer: false })];
    expect(verdictOf({ inFlight: 0, serverRevision: 3, users })).toBe("diverged");
  });
  it("is settling while messages are on the wire, or someone is behind or waiting", () => {
    expect(verdictOf({ inFlight: 1, serverRevision: 3, users: [user(), user()] })).toBe("settling");
    expect(verdictOf({ inFlight: 0, serverRevision: 4, users: [user(), user()] })).toBe("settling");
    expect(
      verdictOf({
        inFlight: 0,
        serverRevision: 3,
        users: [user(), user({ state: "awaiting-ack" })],
      }),
    ).toBe("settling");
  });
  it("is offline when someone is offline and things are not settled", () => {
    expect(
      verdictOf({ inFlight: 0, serverRevision: 3, users: [user(), user({ online: false })] }),
    ).toBe("offline");
  });
});
