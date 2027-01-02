import { SyncClient, type ClientOp, type DeltaJSON, type ServerOp } from "@converge/sync-engine";
import type { Socket } from "socket.io-client";
import { sleep } from "./helpers.js";

interface StateMessage {
  documentId: string;
  sessionId: string;
  revision: number;
  content: DeltaJSON;
}

interface OpsMessage {
  documentId: string;
  sessionId: string;
  ops: ServerOp[];
}

const plainText = (content: DeltaJSON): string =>
  content.ops.map((op) => (typeof op.insert === "string" ? op.insert : "￼")).join("");

/**
 * A real SyncClient driving a real socket, with the same protocol handling the browser client has.
 * Tests use it to type "as a user" without a browser.
 */
export class HeadlessClient {
  client: SyncClient | undefined;
  sessionId = "";
  readonly rejections: string[] = [];
  /** How many times the server told us to start over from a snapshot. */
  states = 0;
  /** While true, incoming edits are dropped, as if the network lost them. */
  paused = false;

  constructor(
    readonly socket: Socket,
    readonly documentId: string,
    private readonly clientId: string,
  ) {
    socket.on("sync:state", (message: StateMessage) => {
      this.#reload(message);
    });
    socket.on("sync:ops", (message: OpsMessage) => {
      if (!this.paused && message.sessionId === this.sessionId) this.#applyAll(message.ops);
    });
    socket.on("sync:reject", (message: { reason: string }) => {
      this.rejections.push(message.reason);
    });
  }

  /** Joins the document and waits for the starting snapshot. */
  async join(): Promise<void> {
    this.socket.emit("join-document", this.documentId);
    await this.#waitFor(() => this.client !== undefined, "initial sync:state");
  }

  edit(delta: DeltaJSON): void {
    const op = this.#need().edit(delta);
    if (op) this.#send(op);
  }

  /** Reconnect-style recovery: ask for everything after our revision, then resend what is still pending. */
  catchUp(): void {
    this.socket.emit("sync:catch-up", {
      documentId: this.documentId,
      sessionId: this.sessionId,
      revision: this.#need().revision,
    });
  }

  resend(): void {
    const op = this.#need().resend();
    if (op) this.#send(op);
  }

  text(): string {
    return plainText({ ops: this.#need().content.ops });
  }

  get content(): DeltaJSON {
    return { ops: this.#need().content.ops };
  }

  get state(): string {
    return this.client?.state ?? "not-joined";
  }

  get revision(): number {
    return this.#need().revision;
  }

  async waitUntilSynced(): Promise<void> {
    await this.#waitFor(() => this.client?.state === "synced", "all edits acknowledged");
  }

  #need(): SyncClient {
    if (!this.client) throw new Error("not joined yet");
    return this.client;
  }

  #send(op: ClientOp): void {
    this.socket.emit("sync:op", { documentId: this.documentId, sessionId: this.sessionId, op });
  }

  #reload(message: StateMessage): void {
    this.states += 1;
    this.sessionId = message.sessionId;
    this.client = new SyncClient({
      clientId: `~${this.clientId}-${String(this.states)}`,
      revision: message.revision,
      content: message.content,
    });
  }

  #applyAll(ops: ServerOp[]): void {
    for (const op of ops) {
      const outcome = this.#need().receive(op);
      if (outcome.kind === "ack" && outcome.send) this.#send(outcome.send);
      if (outcome.kind === "gap") {
        this.catchUp();
        return;
      }
    }
  }

  async #waitFor(condition: () => boolean, what: string, timeoutMs = 4000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!condition()) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
      await sleep(10);
    }
  }
}
