import { fingerprintJSON, type DeltaJSON } from "@converge/sync-engine";
import request from "supertest";
import { io, type Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SyncSession } from "../../client/collab-editor/src/services/syncSession.js";
import { HeadlessClient } from "./headlessClient.js";
import {
  bearer,
  createUser,
  Document,
  nextEvent,
  openSocket,
  sleep,
  startApp,
  type TestApp,
  type TestUser,
} from "./helpers.js";

/**
 * Chaos over the real transport: real browser-client sessions, real sockets, real server and database, with a
 * hostile network in between. Message-level chaos (delay, which also reorders; duplication; loss) and
 * connection-level chaos (cuts). The chaos decisions come from a seeded RNG; real timing is not replayable
 * exactly, so a failure prints its seed and what the chaos did.
 */

interface Rates {
  maxDelayMs: number;
  drop: number;
  duplicate: number;
  cut: number;
}

const OUTGOING = new Set(["sync:op", "sync:catch-up", "sync:html"]);
const INCOMING = new Set(["sync:ops", "sync:reject"]);

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Chaos {
  readonly stats = { messages: 0, dropped: 0, duplicated: 0, cuts: 0 };
  readonly #timers = new Set<NodeJS.Timeout>();
  readonly #sockets = new Set<Socket>();

  constructor(
    private readonly rng: () => number,
    public rates: Rates,
  ) {}

  /** Patches one socket so the sync messages passing through it are perturbed. Call before creating the session. */
  attach(socket: Socket): void {
    this.#sockets.add(socket);
    let epoch = 0; // bumped on every disconnect: messages sent on an old connection die with it
    socket.on("disconnect", () => {
      epoch += 1;
    });
    const send = socket.emit.bind(socket) as (event: string, ...args: unknown[]) => Socket;
    socket.emit = ((event: string, ...args: unknown[]) => {
      if (!OUTGOING.has(event)) return send(event, ...args);
      this.#perturb(
        socket,
        () => epoch,
        () => send(event, ...args),
      );
      return socket;
    }) as typeof socket.emit;
    const listen = socket.on.bind(socket) as (
      event: string,
      handler: (...args: unknown[]) => void,
    ) => Socket;
    socket.on = ((event: string, handler: (...args: unknown[]) => void) => {
      if (!INCOMING.has(event)) return listen(event, handler);
      return listen(event, (...args: unknown[]) => {
        this.#perturb(
          socket,
          () => epoch,
          () => {
            handler(...args);
          },
        );
      });
    }) as typeof socket.on;
  }

  /**
   * Ends the storm. Messages still in flight are lost, but a message may only be lost together with its
   * connection (TCP never drops data on a live connection), so every connection is cut too. The clients
   * reconnect through the calm network and recover through catch-up and resend.
   */
  stop(): void {
    this.rates = { maxDelayMs: 0, drop: 0, duplicate: 0, cut: 0 };
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers.clear();
    for (const socket of this.#sockets) {
      if (socket.connected) socket.io.engine.close();
    }
  }

  #later(delayMs: number, action: () => void): void {
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      action();
    }, delayMs);
    this.#timers.add(timer);
  }

  #perturb(socket: Socket, epochNow: () => number, deliver: () => void): void {
    this.stats.messages += 1;
    const born = epochNow();
    if (this.rng() < this.rates.drop) {
      // TCP only loses data when the connection dies, so a loss is a lost message plus a cut connection.
      this.stats.dropped += 1;
      this.#cut(socket);
      return;
    }
    const copies = this.rng() < this.rates.duplicate ? 2 : 1;
    if (copies === 2) this.stats.duplicated += 1;
    for (let i = 0; i < copies; i++) {
      this.#later(this.rng() * this.rates.maxDelayMs, () => {
        if (socket.connected && epochNow() === born) deliver();
      });
    }
    if (this.rng() < this.rates.cut) this.#cut(socket);
  }

  #cut(socket: Socket): void {
    this.#later(10 + this.rng() * 80, () => {
      if (!socket.connected) return;
      this.stats.cuts += 1;
      socket.io.engine.close(); // what a dead network looks like to the client: the transport closes, then it reconnects
    });
  }
}

interface ChaosUser {
  name: string;
  socket: Socket;
  session: SyncSession;
  status: string;
  problems: string[];
  /** Edits the session gave up on and handed back to the person. Nothing here should ever cause that. */
  heldBack: unknown[];
}

const STORM: Rates = { maxDelayMs: 120, drop: 0.04, duplicate: 0.12, cut: 0.03 };
const TEXT_LENGTH = (content: DeltaJSON): number =>
  content.ops.reduce(
    (total, op) => total + (typeof op.insert === "string" ? op.insert.length : 1),
    0,
  );

describe("chaos over the real transport", () => {
  let t: TestApp;
  let owner: TestUser;
  const others: TestUser[] = [];
  const sockets: Socket[] = [];

  beforeAll(async () => {
    t = await startApp();
    owner = await createUser("Owen");
    others.push(await createUser("Fran"), await createUser("Sam"));
  });
  afterAll(async () => {
    sockets.forEach((s) => s.close());
    await t.stop();
  });

  async function newDocument(): Promise<string> {
    const created = await request(t.app)
      .post("/api/documents")
      .set(...bearer(owner))
      .send({ title: "Chaos" });
    const id = created.body._id as string;
    await request(t.app)
      .put(`/api/documents/${id}/content`)
      .set(...bearer(owner))
      .send({ content: JSON.stringify({ ops: [{ insert: "start of the document\n" }] }) });
    for (const other of others) {
      await request(t.app)
        .post(`/api/documents/${id}/collaborators`)
        .set(...bearer(owner))
        .send({ email: other.email });
    }
    return id;
  }

  function makeUser(user: TestUser, documentId: string, chaos: Chaos): ChaosUser {
    const socket = io(t.baseUrl, {
      auth: { token: user.token },
      transports: ["websocket"],
      reconnection: true,
      reconnectionDelay: 30,
      reconnectionDelayMax: 150,
      timeout: 2000,
    });
    sockets.push(socket);
    chaos.attach(socket);
    const chaosUser: ChaosUser = {
      name: user.name,
      socket,
      status: "connecting",
      problems: [],
      heldBack: [],
      session: undefined as unknown as SyncSession,
    };
    chaosUser.session = new SyncSession({
      socket,
      documentId,
      clientId: user.name,
      callbacks: {
        onReset: () => undefined,
        onUnsent: (items: unknown[]) => {
          chaosUser.heldBack = items;
        },
        onRemote: () => undefined,
        onStatus: (status: string) => {
          chaosUser.status = status;
        },
        onProblem: (message: string) => chaosUser.problems.push(message),
      },
    });
    chaosUser.session.start();
    return chaosUser;
  }

  const waitFor = async (condition: () => boolean, what: string, ms = 20_000): Promise<void> => {
    const deadline = Date.now() + ms;
    while (!condition()) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
      await sleep(25);
    }
  };

  /** Random edits for `steps` steps, spread over the users. Returns the unique markers that were inserted. */
  async function storm(
    users: ChaosUser[],
    rng: () => number,
    steps: number,
    withDeletes: boolean,
  ): Promise<string[]> {
    const markers: string[] = [];
    for (let step = 0; step < steps; step++) {
      const user = users[Math.floor(rng() * users.length)];
      if (user) {
        const content = user.session.content as DeltaJSON;
        const length = TEXT_LENGTH(content);
        const limit = Math.max(0, length - 1); // never touch the final line break
        if (withDeletes && rng() < 0.3 && limit > 6) {
          const at = Math.floor(rng() * (limit - 3));
          const edit = {
            ops: [...(at > 0 ? [{ retain: at }] : []), { delete: 1 + Math.floor(rng() * 3) }],
          };
          user.session.edit(edit);
        } else {
          // One unique private-use character per insert. A marker must be indivisible: anyone may legitimately
          // type in the middle of someone else's text, which would split a multi-character marker.
          const marker = String.fromCodePoint(0xe000 + markers.length);
          const at = Math.floor(rng() * (limit + 1));
          const edit = { ops: [...(at > 0 ? [{ retain: at }] : []), { insert: marker }] };
          if (user.session.edit(edit)) markers.push(marker);
        }
      }
      await sleep(8 + Math.floor(rng() * 25));
    }
    return markers;
  }

  async function settle(users: ChaosUser[], chaos: Chaos): Promise<void> {
    chaos.stop();
    await waitFor(
      () => users.every((u) => u.socket.connected && u.status === "synced"),
      "every editor to be synced",
    );
    await sleep(300); // let any last broadcast land
    await waitFor(
      () => new Set(users.map((u) => fingerprintJSON(u.session.content as DeltaJSON))).size === 1,
      "every editor to hold the same text",
    );
  }

  it("a lone editor whose connection drops keeps their unsent edit (the session outlives its last member)", async () => {
    // Regression: the server used to drop a session the moment its last member disconnected, so a person editing
    // alone came back to a new session and their client had to discard everything it had not yet sent.
    const calm = new Chaos(mulberry32(1), { maxDelayMs: 0, drop: 0, duplicate: 0, cut: 0 });
    const documentId = await newDocument();
    const user = makeUser(owner, documentId, calm);
    await waitFor(() => user.status === "synced", "the editor to join");

    user.socket.io.engine.close(); // the connection dies; socket.io reconnects by itself
    await waitFor(() => !user.socket.connected, "the connection to drop");
    const marker = String.fromCodePoint(0xe123);
    expect(user.session.edit({ ops: [{ retain: 3 }, { insert: marker }] })).toBe(true); // typed while offline

    await waitFor(
      () => user.socket.connected && user.status === "synced",
      "the editor to reconnect and sync",
    );
    expect(user.heldBack).toEqual([]);
    expect(user.problems).toEqual([]);
    const text = user.session.content.ops
      .map((op: { insert: unknown }) => String(op.insert))
      .join("");
    expect(text).toContain(marker);

    const watcherSocket = openSocket(t.baseUrl, owner.token);
    sockets.push(watcherSocket as unknown as Socket);
    await nextEvent(watcherSocket, "connect");
    const watcher = new HeadlessClient(watcherSocket, documentId, "watcher");
    await watcher.join();
    expect(watcher.text()).toContain(marker); // the server really has it too
  });

  it.each([11, 22, 33])(
    "converges and loses nothing under delay, reordering, duplication, loss and cuts (seed %i)",
    async (seed) => {
      const rng = mulberry32(seed);
      const chaos = new Chaos(mulberry32(seed * 7919), { ...STORM });
      const documentId = await newDocument();
      const users = [owner, ...others].map((u) => makeUser(u, documentId, chaos));
      await waitFor(() => users.every((u) => u.status === "synced"), "the editors to join");

      const markers = await storm(users, rng, 90, false);
      await settle(users, chaos);

      const report = `seed ${String(seed)}, chaos: ${JSON.stringify(chaos.stats)}, problems: ${JSON.stringify(users.map((u) => u.problems))}`;
      console.log(
        `CHAOS inserts-only seed ${String(seed)}: ${JSON.stringify(chaos.stats)}, edits typed: ${String(markers.length)}`,
      );
      // The chaos must really have happened, or this test proves nothing.
      expect(chaos.stats.cuts, report).toBeGreaterThan(0);
      expect(chaos.stats.duplicated, report).toBeGreaterThan(0);

      const finalText =
        users[0]?.session.content.ops
          .map((op: { insert: unknown }) => String(op.insert))
          .join("") ?? "";
      const wrongCount = markers.filter((marker) => finalText.split(marker).length - 1 !== 1);
      expect(
        wrongCount,
        `${String(wrongCount.length)} of ${String(markers.length)} markers are not present exactly once. ${report}. Final text: ${finalText.slice(0, 200)}`,
      ).toEqual([]);
      for (const user of users) {
        expect(user.heldBack, `${user.name} lost unsent edits. ${report}`).toEqual([]);
        expect(user.problems, `${user.name} was told to reload. ${report}`).toEqual([]);
      }

      // The server holds the same text, and it reaches the database.
      // `openSocket` comes from a CommonJS file, so TypeScript sees its Socket type as the CJS build of socket.io-client
      // while this ES-module file sees the ESM build. They are the same class at runtime; only the types differ.
      const watcherSocket = openSocket(t.baseUrl, owner.token);
      sockets.push(watcherSocket as unknown as Socket);
      await nextEvent(watcherSocket, "connect");
      const watcher = new HeadlessClient(watcherSocket, documentId, "watcher");
      await watcher.join();
      expect(fingerprintJSON(watcher.content)).toBe(
        fingerprintJSON(users[0]?.session.content as DeltaJSON),
      );
      for (const user of users) user.socket.emit("leave-document", documentId);
      watcherSocket.emit("leave-document", documentId);
      await sleep(500);
      const stored = (await Document.findById(documentId))?.content ?? "";
      for (const marker of markers) expect(stored, report).toContain(marker);
    },
    60_000,
  );

  it.each([44, 55])(
    "converges with concurrent deletes as well (seed %i)",
    async (seed) => {
      const rng = mulberry32(seed);
      const chaos = new Chaos(mulberry32(seed * 7919), { ...STORM });
      const documentId = await newDocument();
      const users = [owner, ...others].map((u) => makeUser(u, documentId, chaos));
      await waitFor(() => users.every((u) => u.status === "synced"), "the editors to join");

      await storm(users, rng, 90, true);
      await settle(users, chaos);

      const report = `seed ${String(seed)}, chaos: ${JSON.stringify(chaos.stats)}, problems: ${JSON.stringify(users.map((u) => u.problems))}`;
      console.log(`CHAOS inserts+deletes seed ${String(seed)}: ${JSON.stringify(chaos.stats)}`);
      expect(chaos.stats.cuts, report).toBeGreaterThan(0);
      const [first, ...rest] = users.map((u) => fingerprintJSON(u.session.content as DeltaJSON));
      for (const other of rest) expect(other, report).toBe(first);
      for (const user of users) expect(user.heldBack, `${user.name}. ${report}`).toEqual([]);
    },
    60_000,
  );
});
