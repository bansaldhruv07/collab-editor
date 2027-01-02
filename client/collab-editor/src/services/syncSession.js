import { ORDERED_ID_MARK, SyncClient, fingerprintJSON, jsonBytes } from "@converge/sync-engine";

/**
 * Connects one document's editor to the server's sync protocol. No React and no Quill in here, so it can be
 * tested with a fake socket. It owns a SyncClient (the engine's per-user state machine) and handles
 * everything around it: joining, acknowledgements, catching up after a gap or reconnect, and starting over.
 *
 * Callbacks:
 *   onReset(contentJSON, { discardedEdits })  replace the whole editor with this document
 *   onRemote(deltaJSON)                       apply someone else's edit to the editor
 *   onStatus(status)                          "connecting" | "synced" | "saving" | "offline"
 *   onProblem(message)                        something went wrong that the user should hear about
 */
/** If an edit has not been acknowledged after this long, assume the message was lost and send it again. */
const ACK_TIMEOUT_MS = 8000;
/** The server can say "you are not in this document" (for example after it restarted); rejoin at most this often. */
const REJOIN_MIN_GAP_MS = 1000;
/** The server's limit for the preview, which also has to fit in one message. */
const MAX_HTML_BYTES = 900_000;

export class SyncSession {
  #socket;
  #documentId;
  #baseClientId;
  #callbacks;
  #client = null;
  #sessionId = "";
  #joined = false;
  #generation = 0;
  #hadPendingEdits = false;
  /** Sequence numbers already sent on the current connection, so a catch-up never sends one twice. */
  #sentThisConnection = new Set();
  /** What to do once the next catch-up reply has been applied. */
  #afterCatchUp = null;
  #lastStatus = "";
  #listeners = [];
  #ackTimer = null;
  #lastRejoinAt = 0;
  #ackTimeoutMs;

  constructor({ socket, documentId, clientId, callbacks, ackTimeoutMs = ACK_TIMEOUT_MS }) {
    this.#ackTimeoutMs = ackTimeoutMs;
    this.#socket = socket;
    this.#documentId = documentId;
    this.#baseClientId = clientId;
    this.#callbacks = callbacks;
  }

  start() {
    this.#listen("sync:state", (message) => this.#onState(message));
    this.#listen("sync:ops", (message) => this.#onOps(message));
    this.#listen("sync:reject", (message) => this.#onReject(message));
    this.#listen("doc-error", (message) => this.#onDocError(message));
    this.#listen("connect", () => this.#join());
    this.#listen("disconnect", () => {
      this.#joined = false;
      this.#publishStatus();
    });
    if (this.#socket.connected) this.#join();
    this.#publishStatus();
  }

  stop() {
    this.#clearAckTimer();
    for (const [event, handler] of this.#listeners) this.#socket.off(event, handler);
    this.#listeners = [];
  }

  /** The user typed. Returns false if the session is not ready (the editor should be read-only then). */
  edit(delta) {
    if (!this.#client) return false;
    try {
      const op = this.#client.edit(delta);
      if (op) this.#send(op);
    } catch {
      // The editor and the engine disagree about the document. Start over rather than guess.
      this.requestReload("The editor and server disagreed; reloading the document.");
      return false;
    }
    this.#publishStatus();
    return true;
  }

  /** Our view of the document, for comparing against what the editor shows. */
  get content() {
    return this.#client ? { ops: this.#client.content.ops } : { ops: [] };
  }

  /** What the engine currently believes, for the playground's debug overlay. Read-only. */
  get debug() {
    if (!this.#client) return { revision: null, state: "not joined" };
    return { revision: this.#client.revision, state: this.#client.state };
  }

  /** True when the editor's contents are identical to the engine's. Used as a safety net after remote edits. */
  matches(editorOps) {
    if (!this.#client) return true;
    return fingerprintJSON({ ops: editorOps }) === fingerprintJSON(this.content);
  }

  /** Throws away local state and fetches the document again. Unsent edits are lost, and the user is told. */
  requestReload(message) {
    this.#hadPendingEdits = this.#hadPendingEdits || this.#hasPendingEdits();
    this.#client = null;
    this.#afterCatchUp = null;
    this.#clearAckTimer();
    this.#callbacks.onProblem?.(message);
    this.#join();
  }

  /** Sends the rendered HTML for the version preview, only when everything is acknowledged. */
  sendHtml(html) {
    if (this.#status() !== "synced") return;
    this.#socket.emit("sync:html", {
      documentId: this.#documentId,
      sessionId: this.#sessionId,
      revision: this.#client.revision,
      // Too big to send (several pictures): send none, and the preview shows the version's text instead.
      html: jsonBytes(html) <= MAX_HTML_BYTES ? html : "",
    });
  }

  #listen(event, handler) {
    this.#socket.on(event, handler);
    this.#listeners.push([event, handler]);
  }

  #join() {
    this.#joined = false;
    this.#socket.emit("join-document", this.#documentId);
    this.#publishStatus();
  }

  #onDocError(message) {
    // Only "not-joined" for this document is recoverable here (the server forgot us). Fatal codes are handled by the page.
    if (message?.documentId !== this.#documentId || message.code !== "not-joined") return;
    const now = Date.now();
    if (now - this.#lastRejoinAt < REJOIN_MIN_GAP_MS || !this.#socket.connected) return;
    this.#lastRejoinAt = now;
    this.#join();
  }

  #onState(message) {
    if (message.documentId !== this.#documentId) return;
    this.#joined = true;
    this.#sentThisConnection.clear();
    const rejoinedSameSession =
      this.#client && message.reason === "join" && message.sessionId === this.#sessionId;
    if (rejoinedSameSession) {
      // Same live session: keep our pending edits, fetch what we missed, then resend.
      this.#afterCatchUp = "resend";
      this.#catchUp();
    } else {
      this.#reset(message);
    }
    this.#publishStatus();
  }

  #reset(message) {
    const discardedEdits = this.#hadPendingEdits || this.#hasPendingEdits();
    this.#hadPendingEdits = false;
    this.#generation += 1;
    this.#sessionId = message.sessionId;
    this.#afterCatchUp = null;
    this.#clearAckTimer();
    this.#client = new SyncClient({
      // A new id every time: the server remembers ids, and reusing one would make it ignore us. The mark keeps words
      // typed at the same spot from interleaving (see ORDERED_ID_MARK).
      clientId: `${ORDERED_ID_MARK}${this.#baseClientId}-${String(this.#generation)}`,
      revision: message.revision,
      content: message.content,
    });
    this.#callbacks.onReset(message.content, { discardedEdits });
  }

  #hasPendingEdits() {
    return this.#client !== null && this.#client.state !== "synced";
  }

  #onOps(message) {
    if (!this.#client) return;
    if (message.documentId !== this.#documentId || message.sessionId !== this.#sessionId) return;
    for (const op of message.ops) {
      if (!this.#apply(op)) return;
    }
    this.#finishCatchUp();
    if (this.#client.state === "synced") this.#clearAckTimer();
    this.#publishStatus();
  }

  /** Returns false when processing must stop because a catch-up or reload was started. */
  #apply(op) {
    const outcome = this.#client.receive(op);
    switch (outcome.kind) {
      case "remote":
        this.#callbacks.onRemote(outcome.remote);
        return true;
      case "ack":
        if (outcome.send) this.#send(outcome.send);
        return true;
      case "gap":
        this.#catchUp();
        return false;
      case "error":
        this.requestReload("The server sent something unexpected; reloading the document.");
        return false;
      default:
        return true;
    }
  }

  #onReject(message) {
    if (!this.#client || message.sessionId !== this.#sessionId) return;
    // "stale" means the server saw an OLD edit of ours again (a late duplicate after a retry). We have already
    // moved past it, so it says nothing about our current edit. Reloading here would discard what we typed since.
    if (message.reason === "stale") return;
    if (message.reason === "resync-required") {
      // Our edit was based on history the server has forgotten. Catch up, then resend it rebased.
      this.#afterCatchUp = "rebase";
      this.#catchUp();
      return;
    }
    const explanation =
      message.reason === "too-large"
        ? "The document has reached its size limit, so your last edit was not kept."
        : "The server rejected an edit; reloading the document.";
    this.requestReload(explanation);
  }

  #finishCatchUp() {
    const mode = this.#afterCatchUp;
    if (!mode || !this.#client) return;
    this.#afterCatchUp = null;
    const op = mode === "rebase" ? this.#client.rebase() : this.#client.resend();
    // "retry" is a deliberate resend of something that may never have arrived, so the sent-already check does not apply.
    const alreadySent = op !== null && this.#sentThisConnection.has(op.seq) && mode === "resend";
    if (op && !alreadySent) this.#send(op);
  }

  #catchUp() {
    if (!this.#canSend()) return;
    this.#socket.emit("sync:catch-up", {
      documentId: this.#documentId,
      sessionId: this.#sessionId,
      revision: this.#client.revision,
    });
  }

  #canSend() {
    return this.#socket.connected && this.#joined && this.#client !== null;
  }

  #send(op) {
    if (!this.#canSend()) return; // offline: the edit stays in flight and is resent after reconnecting
    this.#sentThisConnection.add(op.seq);
    this.#socket.emit("sync:op", { documentId: this.#documentId, sessionId: this.#sessionId, op });
    this.#armAckTimer();
  }

  #armAckTimer() {
    this.#clearAckTimer();
    this.#ackTimer = setTimeout(() => {
      this.#ackTimer = null;
      if (!this.#client || this.#client.state === "synced" || !this.#canSend()) return;
      // No acknowledgement: the message or its reply was lost without the connection dropping. Fetch what we missed
      // and send the edit again; the server ignores a duplicate it has already applied.
      this.#afterCatchUp = "retry";
      this.#catchUp();
      this.#armAckTimer(); // if this reply is lost too, try again
    }, this.#ackTimeoutMs);
  }

  #clearAckTimer() {
    if (this.#ackTimer !== null) clearTimeout(this.#ackTimer);
    this.#ackTimer = null;
  }

  #status() {
    if (!this.#socket.connected) return "offline";
    if (!this.#client || !this.#joined) return "connecting";
    return this.#client.state === "synced" ? "synced" : "saving";
  }

  #publishStatus() {
    const status = this.#status();
    if (status === this.#lastStatus) return;
    this.#lastStatus = status;
    this.#callbacks.onStatus?.(status);
  }
}
