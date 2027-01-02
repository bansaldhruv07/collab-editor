import { ServerDocument, fingerprintJSON } from "@converge/sync-engine";
import { SyncSession } from "../services/syncSession";
import { SimulatedNetwork } from "./simulatedNetwork";

const DOCUMENT_ID = "playground";
const MAX_LOG = 300;

/** Plain text of a Delta's inserts, for display only. */
export const textOf = (ops) =>
  ops.map((op) => (typeof op.insert === "string" ? op.insert : "￼")).join("");

/** One short line describing a protocol message, for the debug log. */
function describeMessage(event, payload) {
  switch (event) {
    case "join-document":
      return "asks to join the document";
    case "sync:op":
      return `edit #${String(payload.op.seq)} (made on top of revision ${String(payload.op.baseRevision)})`;
    case "sync:ops": {
      const revisions = payload.ops.map((op) => op.revision);
      return revisions.length === 0
        ? "no new edits"
        : `revision${revisions.length > 1 ? "s" : ""} ${revisions.join(", ")}`;
    }
    case "sync:catch-up":
      return `"what did I miss after revision ${String(payload.revision)}?"`;
    case "sync:state":
      return `full snapshot at revision ${String(payload.revision)} (${payload.reason})`;
    case "sync:reject":
      return `rejected (${payload.reason})`;
    case "sync:recover":
      return payload.seq === undefined
        ? '"how much of my earlier work arrived?"'
        : `up to edit #${String(payload.seq)}`;
    default:
      return event;
  }
}

/**
 * What the banner says. "converged" needs a quiet network, everybody online, synced and at the server's revision, AND
 * identical content; the same situation with different content is "diverged" (which must never happen).
 */
export function verdictOf({ inFlight, serverRevision, users }) {
  const quiet =
    inFlight === 0 &&
    users.every((u) => u.online && u.state === "synced" && u.revision === serverRevision);
  if (quiet) return users.every((u) => u.matchesServer) ? "converged" : "diverged";
  return users.some((u) => !u.online) ? "offline" : "settling";
}

/**
 * A socket-shaped object (on / off / emit / connected) that the REAL `SyncSession` can talk to. What it sends goes
 * through the simulated network to the in-browser server below, and the server's replies come back the same way.
 */
class PlaygroundSocket {
  constructor(simulation, name) {
    this.simulation = simulation;
    this.name = name;
    this.connected = false;
    this.inRoom = false;
    /** Bumped on every connect and disconnect, so messages from a dead connection are recognised and lost. */
    this.connection = 0;
    this.handlers = new Map();
  }

  on(event, handler) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
  }

  off(event, handler) {
    this.handlers.set(
      event,
      (this.handlers.get(event) ?? []).filter((h) => h !== handler),
    );
  }

  emit(event, payload) {
    if (!this.connected) return;
    const connection = this.connection;
    this.simulation.network.send(
      { from: this.name, to: "Server", text: describeMessage(event, payload) },
      () => {
        if (!this.connected || this.connection !== connection) {
          this.simulation.record("lost", `${this.name}'s message was lost: the connection was cut`);
          return;
        }
        this.simulation.server.handle(this, event, payload);
      },
    );
  }

  /** The server's reply arrives here, after crossing the simulated network. */
  deliver(event, payload, connection) {
    if (!this.connected || this.connection !== connection) {
      this.simulation.record(
        "lost",
        `a message for ${this.name} was lost: ${this.name} is offline`,
      );
      return;
    }
    this.#dispatch(event, payload);
  }

  connect() {
    if (this.connected) return;
    this.connected = true;
    this.connection += 1;
    this.#dispatch("connect");
  }

  disconnect() {
    if (!this.connected) return;
    this.connected = false;
    this.inRoom = false;
    this.connection += 1;
    this.#dispatch("disconnect");
  }

  #dispatch(event, payload) {
    for (const handler of this.handlers.get(event) ?? []) handler(payload);
  }
}

/** The server side of the sync protocol (the same messages the real server speaks), on the real engine. */
class PlaygroundServer {
  constructor(simulation, content) {
    this.simulation = simulation;
    this.sessionId = "playground-session";
    this.doc = new ServerDocument({ content });
    this.sockets = [];
    /** The last edit applied for each client id, for a client that asks what arrived before it started over. */
    this.applied = new Map();
  }

  #send(socket, event, payload) {
    const connection = socket.connection;
    this.simulation.network.send(
      { from: "Server", to: socket.name, text: describeMessage(event, payload) },
      () => socket.deliver(event, payload, connection),
    );
  }

  handle(socket, event, payload) {
    const base = { documentId: DOCUMENT_ID, sessionId: this.sessionId };
    if (event === "join-document") {
      socket.inRoom = true;
      this.#send(socket, "sync:state", { ...base, reason: "join", ...this.doc.snapshot() });
    } else if (event === "sync:op") {
      this.#onOp(socket, payload, base);
    } else if (event === "sync:catch-up") {
      const ops = this.doc.opsSince(payload.revision);
      if (ops === null) {
        this.#send(socket, "sync:state", { ...base, reason: "too-old", ...this.doc.snapshot() });
      } else {
        this.#send(socket, "sync:ops", { ...base, ops });
      }
    } else if (event === "sync:recover") {
      const { clientId } = payload;
      const seq = this.applied.get(clientId) ?? 0;
      this.#send(socket, "sync:recover", { ...base, clientId, seq });
    }
  }

  #onOp(socket, payload, base) {
    const { op } = payload;
    const revisionBefore = this.doc.revision;
    const result = this.doc.receive(op);
    if (result.status === "applied") {
      this.applied.set(op.clientId, op.seq);
      const unseen = revisionBefore - op.baseRevision;
      this.simulation.record(
        "server",
        `Server accepted ${socket.name}'s edit #${String(op.seq)} as revision ${String(result.op.revision)}` +
          (unseen > 0
            ? `, after transforming it past ${String(unseen)} edit${unseen > 1 ? "s" : ""} it had not seen`
            : ""),
      );
      // Everyone in the room gets it; for the sender it doubles as the acknowledgement.
      for (const target of this.sockets) {
        if (target.inRoom) this.#send(target, "sync:ops", { ...base, ops: [result.op] });
      }
    } else if (result.status === "duplicate") {
      this.simulation.record(
        "server",
        `Server ignored a repeat of ${socket.name}'s edit #${String(op.seq)} (already revision ${String(result.revision)}) and re-sent the original`,
      );
      const original = this.doc.opsSince(result.revision - 1)[0];
      this.#send(socket, "sync:ops", { ...base, ops: [original] });
    } else {
      const reason = result.status === "stale" ? "stale" : result.reason;
      this.simulation.record("server", `Server rejected ${socket.name}'s edit (${reason})`);
      this.#send(socket, "sync:reject", { ...base, reason });
    }
  }
}

/**
 * Two people editing one document through a network you control. Everything real: the engine's ServerDocument and
 * SyncClient, and the browser's SyncSession. Only the transport is simulated.
 */
export class Simulation {
  #listeners = new Set();
  #nextLogId = 1;
  #now;
  #startedAt;
  #ackTimeoutMs;
  #sessions = [];

  constructor({
    initialText = "Hello from Converge.\n",
    names = ["Alice", "Bob"],
    random,
    schedule,
    cancel,
    now = () => Date.now(),
    ackTimeoutMs = 2500,
  } = {}) {
    this.#now = now;
    this.#startedAt = now();
    this.#ackTimeoutMs = ackTimeoutMs;
    this.log = [];
    this.network = new SimulatedNetwork({
      random,
      schedule,
      cancel,
      onEvent: (event) => this.#onNetworkEvent(event),
    });
    this.server = new PlaygroundServer(this, { ops: [{ insert: initialText }] });
    this.users = names.map((name) => new PlaygroundSocket(this, name));
    this.server.sockets = this.users;
  }

  /** Starts the real SyncSession for user `index` and connects its socket. `callbacks` are the editor's. */
  connectUser(index, callbacks) {
    const socket = this.users[index];
    const session = new SyncSession({
      socket,
      documentId: DOCUMENT_ID,
      clientId: `${socket.name.toLowerCase()}-${String(index)}`,
      ackTimeoutMs: this.#ackTimeoutMs,
      callbacks: {
        ...callbacks,
        onStatus: (status) => {
          callbacks.onStatus?.(status);
          this.#changed();
        },
        onProblem: (message) => {
          this.record("info", `${socket.name}'s app: ${message}`);
          callbacks.onProblem?.(message);
        },
      },
    });
    this.#sessions[index] = session;
    session.start();
    socket.connect();
    return session;
  }

  setOffline(index, offline) {
    const socket = this.users[index];
    if (offline === !socket.connected) return;
    this.record("info", `${socket.name} went ${offline ? "offline" : "back online"}`);
    if (offline) socket.disconnect();
    else socket.connect();
    this.#changed();
  }

  setConditions(conditions) {
    this.network.setConditions(conditions);
    this.#changed();
  }

  record(kind, text) {
    this.log.push({ id: this.#nextLogId++, at: this.#now() - this.#startedAt, kind, text });
    if (this.log.length > MAX_LOG) this.log.splice(0, this.log.length - MAX_LOG);
    this.#changed();
  }

  /** Tells every user and the server to stop and forgets messages in flight. */
  stop() {
    this.network.clear();
    for (const session of this.#sessions) session?.stop();
    this.#sessions = [];
    this.#listeners.clear();
  }

  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Everything the debug overlay shows, as plain data. */
  getState() {
    const server = this.server.doc.snapshot();
    const serverFingerprint = fingerprintJSON(server.content);
    const users = this.users.map((socket, index) => {
      const session = this.#sessions[index];
      const debug = session?.debug ?? { revision: null, state: "not started" };
      const content = session?.content ?? { ops: [] };
      return {
        name: socket.name,
        online: socket.connected,
        revision: debug.revision,
        state: debug.state,
        text: textOf(content.ops),
        matchesServer: session ? fingerprintJSON(content) === serverFingerprint : false,
      };
    });
    const verdict = verdictOf({
      inFlight: this.network.inFlight,
      serverRevision: server.revision,
      users,
    });
    return {
      server: { revision: server.revision, text: textOf(server.content.ops) },
      users,
      inFlight: this.network.inFlight,
      verdict,
    };
  }

  #onNetworkEvent(event) {
    if (event.kind === "dropped") {
      this.record("drop", `${event.from} → ${event.to}: ${event.text} (LOST on the network)`);
    } else if (event.kind === "duplicated" && event.copy === 0) {
      this.record("duplicate", `${event.from} → ${event.to}: ${event.text} (will arrive TWICE)`);
    } else if (event.kind === "sent" && event.copy === 0) {
      this.record(
        "send",
        `${event.from} → ${event.to}: ${event.text} (arrives in ${String(event.delayMs)} ms)`,
      );
    }
  }

  #changed() {
    for (const listener of this.#listeners) listener();
  }
}
