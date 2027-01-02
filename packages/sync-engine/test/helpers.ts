import Delta from "quill-delta";
import {
  ServerDocument,
  SyncClient,
  fingerprint,
  type ClientOp,
  type DeltaJSON,
  type ServerOp,
} from "../src/index.js";

/** Small deterministic PRNG so a failing run can be replayed from its seed. */
export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const int = (rng: Rng, min: number, max: number): number =>
  min + Math.floor(rng() * (max - min + 1));
const pick = <T>(rng: Rng, items: readonly T[]): T => items[Math.floor(rng() * items.length)] as T;
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const INSERT_ATTRS = [
  undefined,
  undefined,
  { bold: true },
  { italic: true },
  { color: "red" },
] as const;
const FORMAT_ATTRS = [
  { bold: true },
  { bold: null },
  { italic: true },
  { color: "red" },
  { color: null },
  { header: 1 },
  { header: null },
] as const;
const LETTERS = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"] as const;

export const j = (delta: Delta): DeltaJSON => ({ ops: delta.ops });

/** Plain text of a document (embeds shown as a placeholder), ignoring formatting. */
export const text = (doc: Delta): string =>
  doc.ops.map((op) => (typeof op.insert === "string" ? op.insert : "￼")).join("");

// Frozen so that any in-place mutation of an input by the engine throws instead of silently corrupting later runs.
const deepFreeze = <T>(value: T): T => {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};

export const START: DeltaJSON = deepFreeze(
  j(
    new Delta()
      .insert("The quick ")
      .insert("brown", { bold: true })
      .insert(" fox\nsecond line")
      .insert({ image: "dog.png" })
      .insert("\n", { header: 1 }),
  ),
);

/** One random insert: letters (sometimes formatted), a line break (sometimes a heading), or an embed. */
function randomInsert(rng: Rng, edit: Delta): void {
  const roll = rng();
  if (roll < 0.07) edit.insert({ image: `${pick(rng, LETTERS)}.png` });
  else if (roll < 0.17) edit.insert("\n", rng() < 0.5 ? { header: int(rng, 1, 2) } : undefined);
  else {
    const word = Array.from({ length: int(rng, 1, 3) }, () => pick(rng, LETTERS)).join("");
    edit.insert(word, pick(rng, INSERT_ATTRS));
  }
}

/** A random 1-3 step edit that is valid for a document of `docLength` characters. */
export function randomEdit(rng: Rng, docLength: number): DeltaJSON {
  const edit = new Delta();
  let position = 0;
  const steps = int(rng, 1, 3);
  for (let i = 0; i < steps; i++) {
    const remaining = docLength - position;
    const roll = rng();
    if (roll < 0.1 && remaining > 0) {
      const n = int(rng, 1, remaining);
      edit.retain(n);
      position += n;
    } else if (roll < 0.55 || remaining === 0) {
      randomInsert(rng, edit);
    } else if (roll < 0.8) {
      const n = int(rng, 1, Math.min(4, remaining));
      edit.delete(n);
      position += n;
    } else {
      const n = int(rng, 1, Math.min(6, remaining));
      edit.retain(n, pick(rng, FORMAT_ATTRS));
      position += n;
    }
  }
  const result = edit.chop();
  return result.ops.length > 0 ? j(result) : j(new Delta().insert("x"));
}

export interface NetworkOptions {
  start?: DeltaJSON;
  historyLimit?: number;
  /** A tiny budget makes clients cut their edits into many pieces. */
  maxEditBytes?: number;
  /** Start of each client's id, by position. Clients whose ids start with "~" break ties between themselves. */
  prefixes?: readonly string[];
}

/**
 * A simulated network between one server and several clients. Each direction of each connection is a
 * FIFO queue (like TCP), but deliveries across connections happen in any order the caller chooses.
 * The chaos methods (duplicate, reorder, reconnect) model what real networks add on top of that.
 */
export class Network {
  readonly server: ServerDocument;
  clients: SyncClient[];
  readonly toServer: ClientOp[][];
  readonly toClient: ServerOp[][];
  /** How many times a client had to throw its state away and reload (it fell behind the history window). */
  reloads = 0;
  /** How many times an edit had to be rebased after the server forgot its base revision. */
  rebases = 0;
  readonly #budget: { maxEditBytes?: number };
  readonly #prefixes: readonly string[];

  constructor(clientCount: number, options: NetworkOptions | DeltaJSON = {}) {
    const opts: NetworkOptions = "ops" in options ? { start: options } : options;
    const start = opts.start ?? START;
    this.server = new ServerDocument({
      content: start,
      ...(opts.historyLimit === undefined ? {} : { historyLimit: opts.historyLimit }),
    });
    this.#budget = opts.maxEditBytes === undefined ? {} : { maxEditBytes: opts.maxEditBytes };
    this.#prefixes = opts.prefixes ?? [];
    this.clients = Array.from(
      { length: clientCount },
      (_, i) =>
        new SyncClient({
          clientId: `${this.#prefixes[i] ?? ""}c${String(i)}`,
          revision: 0,
          content: start,
          ...this.#budget,
        }),
    );
    this.toServer = this.clients.map(() => []);
    this.toClient = this.clients.map(() => []);
  }

  edit(index: number, delta: DeltaJSON): void {
    const op = this.clients[index]?.edit(delta);
    if (op) this.toServer[index]?.push(op);
  }

  deliverToServer(index: number): void {
    const op = this.toServer[index]?.shift();
    if (!op) return;
    const result = this.server.receive(op);
    if (result.status === "applied") {
      for (const queue of this.toClient) queue.push(result.op);
    } else if (result.status === "rejected" && result.reason === "resync-required") {
      this.#rebase(index);
    }
  }

  deliverToClient(index: number): void {
    const op = this.toClient[index]?.shift();
    if (op) this.#feed(index, op);
  }

  /** The network repeats a message that is waiting in a queue. */
  duplicate(index: number, direction: "toServer" | "toClient"): void {
    if (direction === "toServer") {
      const head = this.toServer[index]?.[0];
      if (head) this.toServer[index]?.push(copy(head));
    } else {
      const head = this.toClient[index]?.[0];
      if (head) this.toClient[index]?.push(copy(head));
    }
  }

  /** The first two messages to a client swap places: the client sees a gap and must catch up. */
  reorder(index: number): void {
    const queue = this.toClient[index];
    const [first, second] = queue ?? [];
    if (queue && first && second) queue.splice(0, 2, second, first);
  }

  /** The connection drops: everything in flight is lost. The client then catches up and resends. */
  reconnect(index: number): void {
    this.toServer[index]?.splice(0);
    this.toClient[index]?.splice(0);
    this.#catchUp(index);
    const resend = this.clients[index]?.resend();
    if (resend) this.toServer[index]?.push(resend);
  }

  #feed(index: number, op: ServerOp): void {
    const client = this.clients[index];
    if (!client) return;
    const outcome = client.receive(op);
    if (outcome.kind === "ack" && outcome.send) this.toServer[index]?.push(outcome.send);
    if (outcome.kind === "gap") this.#catchUp(index);
    if (outcome.kind === "error") throw new Error(`client ${String(index)}: ${outcome.reason}`);
  }

  #catchUp(index: number): void {
    const client = this.clients[index];
    if (!client) return;
    const missing = this.server.opsSince(client.revision);
    if (missing === null) {
      this.#reload(index);
      return;
    }
    for (const op of missing) this.#feed(index, op);
  }

  /** Server said our base revision is too old: catch up, then resend the same edit rewritten for now. */
  #rebase(index: number): void {
    this.rebases += 1;
    this.#catchUp(index);
    const op = this.clients[index]?.rebase();
    if (op) this.toServer[index]?.push(op);
  }

  /** Fell out of the history window: start over from the server's snapshot. Pending edits are lost. */
  #reload(index: number): void {
    const { revision, content } = this.server.snapshot();
    this.reloads += 1;
    this.toServer[index]?.splice(0);
    this.toClient[index]?.splice(0);
    this.clients[index] = new SyncClient({
      clientId: `${this.#prefixes[index] ?? ""}c${String(index)}r${String(this.reloads)}`,
      revision,
      content,
      ...this.#budget,
    });
  }

  /** Deliver every pending message in a random order until the network is quiet. */
  drain(rng: Rng): void {
    for (let guard = 0; guard < 100_000; guard++) {
      const moves = this.#pendingMoves();
      if (moves.length === 0) return;
      pick(rng, moves)();
    }
    throw new Error("network did not settle");
  }

  #pendingMoves(): (() => void)[] {
    const moves: (() => void)[] = [];
    this.clients.forEach((_, i) => {
      if ((this.toServer[i]?.length ?? 0) > 0) {
        moves.push(() => {
          this.deliverToServer(i);
        });
      }
      if ((this.toClient[i]?.length ?? 0) > 0) {
        moves.push(() => {
          this.deliverToClient(i);
        });
      }
    });
    return moves;
  }

  /** Empty string when everything agrees, otherwise a description of the first disagreement. */
  disagreement(): string {
    const expected = fingerprint(this.server.content);
    for (const [i, client] of this.clients.entries()) {
      if (fingerprint(client.content) !== expected)
        return `client ${String(i)} content differs from server`;
      if (client.state !== "synced") return `client ${String(i)} is ${client.state}`;
      if (client.revision !== this.server.revision) {
        return `client ${String(i)} revision ${String(client.revision)}`;
      }
    }
    return "";
  }
}

/**
 * Which clients order ties by id, varied by seed: none (the server's order alone), all, or a mixture as during an
 * upgrade, when some tabs still run the earlier release.
 */
const prefixesFor = (seed: number, clientCount: number): string[] =>
  Array.from({ length: clientCount }, (_, i) =>
    seed % 3 === 1 || (seed % 3 === 2 && (seed + i) % 2 === 0) ? "~" : "",
  );

/**
 * One reproducible scenario over a reliable-but-unordered network: random edits and random deliveries,
 * then everything is delivered. Returns "" when all agree, else a description of the disagreement.
 * To replay a fuzz failure, call this with the printed seed, client count and step count.
 */
export function runScenario(
  seed: number,
  clientCount: number,
  steps: number,
  maxEditBytes?: number,
): string {
  const rng = mulberry32(seed);
  const net = new Network(clientCount, {
    prefixes: prefixesFor(seed, clientCount),
    ...(maxEditBytes === undefined ? {} : { maxEditBytes }),
  });
  for (let step = 0; step < steps; step++) {
    const index = Math.floor(rng() * clientCount);
    const roll = rng();
    if (roll < 0.5) net.edit(index, randomEdit(rng, net.clients[index]?.content.length() ?? 0));
    else if (roll < 0.75) net.deliverToServer(index);
    else net.deliverToClient(index);
  }
  net.drain(rng);
  return net.disagreement();
}

export interface ChaosResult {
  problem: string;
  reloads: number;
  rebases: number;
}

/**
 * Like `runScenario`, but the network also duplicates, reorders and drops messages (a drop is a reconnect:
 * the client catches up from the server's history and resends). A small `historyLimit` forces the
 * "fell behind the window" paths (rebase and reload).
 */
export function runChaosScenario(
  seed: number,
  clientCount: number,
  steps: number,
  historyLimit: number,
  maxEditBytes?: number,
): ChaosResult {
  const rng = mulberry32(seed);
  const net = new Network(clientCount, {
    historyLimit,
    prefixes: prefixesFor(seed, clientCount),
    ...(maxEditBytes === undefined ? {} : { maxEditBytes }),
  });
  for (let step = 0; step < steps; step++) {
    const index = Math.floor(rng() * clientCount);
    const roll = rng();
    if (roll < 0.4) net.edit(index, randomEdit(rng, net.clients[index]?.content.length() ?? 0));
    else if (roll < 0.55) net.deliverToServer(index);
    else if (roll < 0.7) net.deliverToClient(index);
    else if (roll < 0.78) net.duplicate(index, rng() < 0.5 ? "toServer" : "toClient");
    else if (roll < 0.86) net.reorder(index);
    else net.reconnect(index);
  }
  // Connections that dropped silently are found and healed by a final reconnect of every client.
  for (let i = 0; i < clientCount; i++) net.reconnect(i);
  net.drain(rng);
  return { problem: net.disagreement(), reloads: net.reloads, rebases: net.rebases };
}
