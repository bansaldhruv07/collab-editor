import {
  ORDERED_ID_MARK,
  SyncClient,
  fingerprintJSON,
  jsonBytes,
  toDelta,
  toJSON,
} from "@converge/sync-engine";
import { draftKey } from "./draftStore";
import { mergeDraft } from "./offlineMerge";

/**
 * Connects one document's editor to the server's sync protocol. No React and no Quill in here, so it can be
 * tested with a fake socket. It owns a SyncClient (the engine's per-user state machine) and handles
 * everything around it: joining, acknowledgements, catching up after a gap or reconnect, and starting over.
 *
 * Typing is never thrown away. Work that the server has not taken is copied to `drafts` (see draftStore.js), and when a
 * session has to start over, or a later one finds such a copy, it is merged back in (offlineMerge.js). Where merging
 * would not be trustworthy it is handed to the person instead.
 *
 * Callbacks:
 *   onReset(contentJSON)    replace the whole editor with this document
 *   onRemote(deltaJSON)     apply an edit to the editor: someone else's, or unsent work being put back
 *   onStatus(status)        "connecting" | "recovering" | "saving" | "failed" | "synced" | "offline"
 *   onProblem(message)      something went wrong that the user should hear about
 *   onRecovered()           unsent work from earlier was added to the document
 *   onUnsent(list)          work that could not be added: [{ key, content, reason }], where `reason` is
 *                           "changed" | "refused" | "read-only"
 */
/** If an edit has not been acknowledged after this long, assume the message was lost and send it again. */
const ACK_TIMEOUT_MS = 8000;
/** The server can say "you are not in this document" (for example after it restarted); rejoin at most this often. */
const REJOIN_MIN_GAP_MS = 1000;
/** The server's limit for the preview, which also has to fit in one message. */
const MAX_HTML_BYTES = 900_000;
/** How long typing waits before it is copied to the device. Online it is usually acknowledged first, and not copied. */
const DRAFT_DELAY_MS = 300;

export class SyncSession {
  #socket;
  #documentId;
  #baseClientId;
  #callbacks;
  #client = null;
  #sessionId = "";
  #joined = false;
  #generation = 0;
  /** Sequence numbers already sent on the current connection, so a catch-up never sends one twice. */
  #sentThisConnection = new Set();
  /** What to do once the next catch-up reply has been applied. */
  #afterCatchUp = null;
  #lastStatus = "";
  #listeners = [];
  #ackTimer = null;
  #lastRejoinAt = 0;
  #ackTimeoutMs;
  /** The document as the server has it at the client's revision, without our unacknowledged edits. */
  #confirmed = null;
  /** The revision of our latest acknowledged edit, and the latest one the server says is in its database. */
  #ackedRevision = 0;
  #savedRevision = null;
  #saveFailed = false;
  #stalled = false;

  #drafts;
  #userId;
  #canWrite;
  #draftDelayMs;
  #draftTimer = null;
  /** The key under which the live client's unsent work is currently stored. */
  #storedKey = null;
  /** True until the stored records have been read. */
  #loading = false;
  /** Records waiting to be merged back, and the one the server is being asked about. */
  #queue = [];
  #recovering = null;
  #recoverTimer = null;
  #held = new Map();
  #claims = new Map();
  #stopped = false;

  constructor({
    socket,
    documentId,
    clientId,
    callbacks,
    userId = "",
    drafts = null,
    canWrite = () => true,
    ackTimeoutMs = ACK_TIMEOUT_MS,
    draftDelayMs = DRAFT_DELAY_MS,
  }) {
    this.#ackTimeoutMs = ackTimeoutMs;
    this.#userId = userId;
    this.#drafts = drafts;
    this.#canWrite = canWrite;
    this.#draftDelayMs = draftDelayMs;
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
    this.#listen("sync:saved", (message) => this.#onSaved(message));
    this.#listen("sync:save-failed", (message) => this.#onSaveFailed(message));
    this.#listen("sync:recover", (message) => this.#onRecover(message));
    this.#listen("connect", () => this.#join());
    this.#listen("disconnect", () => {
      this.#joined = false;
      this.#stopRecovering();
      this.#publishStatus();
    });
    if (this.#drafts) {
      this.#loading = true;
      void this.#claim(this.#baseClientId);
      void this.#loadStored();
      globalThis.addEventListener?.("pagehide", this.#writeNow);
    }
    if (this.#socket.connected) this.#join();
    this.#publishStatus();
  }

  stop() {
    this.#stopped = true;
    this.#clearAckTimer();
    this.#stopRecovering();
    globalThis.removeEventListener?.("pagehide", this.#writeNow);
    // Written before the locks are let go, so that a session opened next finds the whole of it.
    const written = this.#writeNow();
    const claims = [...this.#claims.values()];
    void Promise.resolve(written).then(async () => {
      for (const release of await Promise.all(claims)) release?.();
    });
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
    this.#touchDraft();
    this.#publishStatus();
    return true;
  }

  /** "Retry" after a failed save: ask the server to write now, and send again anything it has not acknowledged. */
  retry() {
    if (!this.#canSend()) return;
    this.#socket.emit("sync:flush", { documentId: this.#documentId });
    if (this.#hasPendingEdits()) {
      this.#afterCatchUp = "retry";
      this.#catchUp();
    }
  }

  /** The person has saved or thrown away work that could not be merged. */
  discardUnsent(key) {
    if (!this.#held.delete(key)) return;
    void this.#drafts?.remove(key);
    this.#publishUnsent();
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

  /**
   * Gives up on the local state and fetches the document again. Unsent edits are not merged back, since they may be what
   * went wrong: they are handed to the person, and the message says why.
   */
  requestReload(message, reason = "refused") {
    const orphan = this.#draftFromClient();
    if (orphan) {
      this.#storedKey = null;
      this.#hold(orphan, reason);
    }
    this.#stopRecovering();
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
    if (typeof message.savedRevision === "number") {
      this.#savedRevision = message.savedRevision;
      this.#saveFailed = false;
    }
    if (rejoinedSameSession) {
      // Same live session: keep our pending edits, fetch what we missed, then resend.
      this.#afterCatchUp = "resend";
      this.#catchUp();
    } else {
      this.#reset(message);
    }
    this.#publishStatus();
    this.#processQueue();
  }

  #reset(message) {
    // Pending edits of the session that is gone are put back into the new one once it is set up.
    const orphan = this.#draftFromClient();
    if (orphan) {
      this.#storedKey = null;
      this.#queue.push(orphan);
      void this.#drafts?.save(orphan);
    }
    this.#stopRecovering();
    this.#confirmed = toDelta(message.content);
    this.#ackedRevision = 0;
    if (typeof message.savedRevision !== "number") this.#savedRevision = null;
    this.#stalled = false;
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
    this.#callbacks.onReset(message.content);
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
    this.#touchDraft();
    this.#publishStatus();
    this.#processQueue();
  }

  /** Returns false when processing must stop because a catch-up or reload was started. */
  #apply(op) {
    const outcome = this.#client.receive(op);
    if (outcome.kind === "remote" || outcome.kind === "ack") {
      this.#confirmed = this.#confirmed.compose(toDelta(op.delta));
    }
    switch (outcome.kind) {
      case "remote":
        this.#callbacks.onRemote(outcome.remote);
        return true;
      case "ack":
        this.#ackedRevision = op.revision;
        this.#stalled = false;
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
      this.#stalled = true;
      this.#publishStatus();
      this.#afterCatchUp = "retry";
      this.#catchUp();
      this.#armAckTimer(); // if this reply is lost too, try again
    }, this.#ackTimeoutMs);
  }

  #clearAckTimer() {
    if (this.#ackTimer !== null) clearTimeout(this.#ackTimer);
    this.#ackTimer = null;
  }

  #onSaved(message) {
    if (!this.#isCurrent(message)) return;
    this.#savedRevision = Math.max(this.#savedRevision ?? 0, message.revision);
    this.#saveFailed = false;
    this.#publishStatus();
  }

  #onSaveFailed(message) {
    if (!this.#isCurrent(message)) return;
    this.#saveFailed = true;
    this.#publishStatus();
  }

  #isCurrent(message) {
    return message.documentId === this.#documentId && message.sessionId === this.#sessionId;
  }

  // --- Unsent work -------------------------------------------------------------------------------------------------

  /** The live client's unacknowledged work as a record that can outlive it, or `null` if there is none. */
  #draftFromClient() {
    const pending = this.#client?.pending;
    if (!pending) return null;
    const { clientId } = this.#client;
    return {
      key: draftKey(this.#userId, this.#documentId, clientId),
      owner: this.#baseClientId,
      userId: this.#userId,
      documentId: this.#documentId,
      clientId,
      seq: pending.seq,
      waiting: pending.waiting,
      base: toJSON(this.#confirmed),
      sent: toJSON(this.#confirmed.compose(toDelta(pending.delta))),
      mine: toJSON(this.#client.content),
    };
  }

  #touchDraft() {
    if (!this.#drafts || this.#draftTimer !== null) return;
    this.#draftTimer = setTimeout(() => void this.#writeNow(), this.#draftDelayMs);
  }

  /** Brings the stored record up to date: the pending work, or no record once everything is acknowledged. */
  #writeNow = () => {
    if (this.#draftTimer !== null) clearTimeout(this.#draftTimer);
    this.#draftTimer = null;
    if (!this.#drafts) return undefined;
    const draft = this.#draftFromClient();
    if (draft) {
      this.#storedKey = draft.key;
      return this.#drafts.save(draft);
    }
    const key = this.#storedKey;
    this.#storedKey = null;
    return key ? this.#drafts.remove(key) : undefined;
  };

  /** A promise of the function that releases `owner`, or of `null` if another tab holds it. */
  #claim(owner) {
    if (!this.#claims.has(owner)) this.#claims.set(owner, this.#drafts.claim(owner));
    return this.#claims.get(owner);
  }

  async #loadStored() {
    const found = await this.#drafts.list(this.#userId, this.#documentId);
    for (const draft of found) {
      if (draft.owner === this.#baseClientId) continue;
      if (!(await this.#claim(draft.owner))) continue;
      if (this.#stopped) return;
      if (draft.held) this.#hold(draft, draft.held);
      else this.#queue.push(draft);
    }
    this.#loading = false;
    if (this.#stopped) return;
    this.#publishStatus();
    this.#processQueue();
  }

  /** Asks the server about the next waiting record, when the session is ready to merge it. */
  #processQueue() {
    if (this.#recovering || this.#loading || this.#queue.length === 0) return;
    if (!this.#canSend() || this.#client.state !== "synced") return;
    if (!this.#canWrite()) {
      for (const draft of this.#queue.splice(0)) this.#hold(draft, "read-only");
      this.#publishStatus();
      return;
    }
    this.#recovering = this.#queue[0];
    this.#socket.emit("sync:recover", {
      documentId: this.#documentId,
      sessionId: this.#sessionId,
      clientId: this.#recovering.clientId,
    });
    this.#recoverTimer = setTimeout(() => {
      this.#recovering = null; // the question or the answer was lost: ask again
      this.#processQueue();
    }, this.#ackTimeoutMs);
    this.#publishStatus();
  }

  #stopRecovering() {
    if (this.#recoverTimer !== null) clearTimeout(this.#recoverTimer);
    this.#recoverTimer = null;
    this.#recovering = null;
  }

  #onRecover(message) {
    const draft = this.#recovering;
    if (!draft || !this.#isCurrent(message) || message.clientId !== draft.clientId) return;
    this.#stopRecovering();
    this.#queue.shift();
    const result =
      message.seq === null
        ? { kind: "cannot" }
        : mergeDraft(draft, message.seq, toJSON(this.#client.content));
    if (result.kind === "cannot") this.#hold(draft, "changed");
    else if (result.kind === "change" && result.change.ops.length > 0) this.#putBack(draft, result);
    else void this.#drafts?.remove(draft.key);
    this.#publishStatus();
    this.#processQueue();
  }

  #putBack(draft, { change }) {
    let op;
    try {
      op = this.#client.edit(toJSON(change));
    } catch {
      this.#hold(draft, "refused");
      return;
    }
    this.#callbacks.onRemote(toJSON(change));
    if (op) this.#send(op);
    // The new record holds this work before the old one goes.
    void Promise.resolve(this.#writeNow()).then(() => this.#drafts?.remove(draft.key));
    this.#callbacks.onRecovered?.();
  }

  #hold(draft, reason) {
    void this.#drafts?.save({ ...draft, held: reason });
    this.#held.set(draft.key, { key: draft.key, content: draft.mine, reason });
    this.#publishUnsent();
  }

  #publishUnsent() {
    this.#callbacks.onUnsent?.([...this.#held.values()]);
  }

  // --- Status ------------------------------------------------------------------------------------------------------

  #status() {
    if (!this.#socket.connected) return "offline";
    if (!this.#client || !this.#joined || this.#loading) return "connecting";
    if (this.#queue.length > 0 && this.#canWrite()) return "recovering";
    // "Saved" means in the database, where the server says how far that is.
    const unsaved = this.#savedRevision !== null && this.#savedRevision < this.#ackedRevision;
    if (this.#client.state === "synced" && !unsaved) return "synced";
    return this.#saveFailed || this.#stalled ? "failed" : "saving";
  }

  #publishStatus() {
    const status = this.#status();
    if (status === this.#lastStatus) return;
    this.#lastStatus = status;
    this.#callbacks.onStatus?.(status);
  }
}
