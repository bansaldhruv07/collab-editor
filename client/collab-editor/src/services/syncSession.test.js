import { ServerDocument } from "@converge/sync-engine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SyncSession } from "./syncSession";

/**
 * A fake of the server's sync protocol, built on the real engine. Messages travel through a queue that the
 * test pumps by hand, so loss, delay and reconnects are deterministic.
 */
class FakeServer {
  constructor(content = { ops: [{ insert: "Hello" }] }, options = {}) {
    this.options = options;
    this.content = content;
    this.restart();
    this.sockets = new Set();
    this.queue = [];
  }

  restart() {
    this.sessionId = `session-${Math.random().toString(36).slice(2)}`;
    this.applied ??= new Map();
    this.doc = new ServerDocument({ content: this.content, ...this.options });
  }

  socket() {
    const socket = new FakeSocket(this);
    this.sockets.add(socket);
    return socket;
  }

  /** Delivers queued messages until nothing is left to deliver. */
  pump() {
    while (this.queue.length > 0) this.queue.shift()();
  }

  handle(socket, event, payload) {
    const reply = (name, body) => this.queue.push(() => socket.receive(name, body));
    const base = { documentId: "doc1", sessionId: this.sessionId };
    if (event === "join-document") {
      socket.inRoom = true;
      const { savedRevision } = this;
      reply("sync:state", { ...base, reason: "join", ...this.doc.snapshot(), savedRevision });
    } else if (event === "sync:recover") {
      const { clientId } = payload;
      reply("sync:recover", { ...base, clientId, seq: this.applied.get(clientId) ?? 0 });
    } else if (event === "sync:op") {
      this.#onOp(socket, payload, base, reply);
    } else if (event === "sync:catch-up") {
      const ops = this.doc.opsSince(payload.revision);
      if (ops === null) reply("sync:state", { ...base, reason: "too-old", ...this.doc.snapshot() });
      else reply("sync:ops", { ...base, ops });
    }
  }

  #onOp(socket, payload, base, reply) {
    if (payload.sessionId !== this.sessionId) {
      reply("sync:state", { ...base, reason: "stale-session", ...this.doc.snapshot() });
      return;
    }
    const result = this.doc.receive(payload.op);
    if (result.status === "applied") {
      this.applied.set(payload.op.clientId, payload.op.seq);
      for (const target of this.sockets) {
        if (target.inRoom) {
          this.queue.push(() => target.receive("sync:ops", { ...base, ops: [result.op] }));
        }
      }
    } else if (result.status === "duplicate") {
      const original = this.doc.opsSince(result.revision - 1)[0];
      reply("sync:ops", { ...base, ops: [original] });
    } else {
      reply("sync:reject", {
        ...base,
        reason: result.status === "stale" ? "stale" : result.reason,
      });
    }
  }
}

class FakeSocket {
  constructor(server) {
    this.server = server;
    this.connected = false;
    this.inRoom = false;
    this.handlers = new Map();
    /** Messages to the server are held here while `holdOutgoing` is true. */
    this.holdOutgoing = false;
    this.held = [];
    /** While true, messages from the server to this socket are lost. */
    this.loseIncoming = false;
    /** The next this-many "sync:op" messages are silently lost on the way to the server (no disconnect). */
    this.dropOps = 0;
    this.emitted = [];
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
    this.emitted.push(event);
    if (event === "sync:op" && this.dropOps > 0) {
      this.dropOps -= 1;
      return;
    }
    const send = () => this.server.handle(this, event, payload);
    if (this.holdOutgoing) this.held.push(send);
    else this.server.queue.push(send);
  }

  receive(event, payload) {
    if (this.loseIncoming || !this.connected) return;
    for (const handler of this.handlers.get(event) ?? []) handler(payload);
  }

  release() {
    this.holdOutgoing = false;
    for (const send of this.held.splice(0)) this.server.queue.push(send);
  }

  connect() {
    this.connected = true;
    for (const handler of this.handlers.get("connect") ?? []) handler();
  }

  disconnect() {
    this.connected = false;
    this.inRoom = false;
    for (const handler of this.handlers.get("disconnect") ?? []) handler();
  }
}

/** What draftStore.js offers, in memory. `alive` stands for the locks held by open tabs. */
function memoryDrafts() {
  const records = new Map();
  const alive = new Set();
  return {
    records,
    save: async (draft) => void records.set(draft.key, structuredClone(draft)),
    remove: async (key) => void records.delete(key),
    list: async (userId, documentId) =>
      [...records.values()].filter((d) => d.userId === userId && d.documentId === documentId),
    claim: async (owner) => {
      if (alive.has(owner)) return null;
      alive.add(owner);
      return () => alive.delete(owner);
    },
  };
}

function makeUser(server, name, options = {}) {
  const socket = server.socket();
  const view = { text: "", resets: [], problems: [], statuses: [], unsent: [], recovered: 0 };
  const apply = (ops, base) => {
    // A minimal "editor": plain text only, enough to check what the user would see.
    let text = base;
    let position = 0;
    for (const op of ops) {
      if (op.retain) position += op.retain;
      else if (typeof op.insert === "string") {
        text = text.slice(0, position) + op.insert + text.slice(position);
        position += op.insert.length;
      } else if (op.delete) text = text.slice(0, position) + text.slice(position + op.delete);
    }
    return text;
  };
  const session = new SyncSession({
    socket,
    documentId: "doc1",
    clientId: name,
    userId: "me",
    draftDelayMs: 0,
    ...options,
    callbacks: {
      onReset: (content) => {
        view.text = content.ops.map((op) => op.insert).join("");
        view.resets.push(true);
      },
      onRemote: (delta) => {
        view.text = apply(delta.ops, view.text);
      },
      onStatus: (status) => view.statuses.push(status),
      onRecovered: () => (view.recovered += 1),
      onUnsent: (items) => (view.unsent = items),
      onProblem: (message) => view.problems.push(message),
    },
  });
  const type = (delta) => {
    view.text = apply(delta.ops, view.text);
    return session.edit(delta);
  };
  session.start();
  socket.connect();
  return { socket, session, view, type };
}

const insertAt = (position, text) => ({
  ops: [...(position > 0 ? [{ retain: position }] : []), { insert: text }],
});

describe("SyncSession", () => {
  it("loads the document and reports it as synced", () => {
    const server = new FakeServer();
    const a = makeUser(server, "a");
    server.pump();
    expect(a.view.text).toBe("Hello");
    expect(a.view.resets).toEqual([true]);
    expect(a.view.statuses.at(-1)).toBe("synced");
  });

  it("merges two people typing at the same instant into identical text", () => {
    const server = new FakeServer();
    const a = makeUser(server, "a");
    const b = makeUser(server, "b");
    server.pump();
    a.type(insertAt(5, " Alice"));
    b.type(insertAt(0, "Bob says: "));
    server.pump();
    expect(a.view.text).toBe("Bob says: Hello Alice");
    expect(b.view.text).toBe(a.view.text);
    expect(a.view.statuses.at(-1)).toBe("synced");
  });

  it("keeps typing while an edit is waiting for its acknowledgement", () => {
    const server = new FakeServer();
    const a = makeUser(server, "a");
    server.pump();
    a.type(insertAt(5, "!"));
    a.type(insertAt(6, "?"));
    a.type(insertAt(7, "?"));
    expect(a.view.statuses.at(-1)).toBe("saving");
    server.pump();
    expect(a.view.statuses.at(-1)).toBe("synced");
    expect(server.doc.content.ops).toEqual([{ insert: "Hello!??" }]);
  });

  it("recovers edits it missed when the network loses messages, using catch-up", () => {
    const server = new FakeServer();
    const a = makeUser(server, "a");
    const b = makeUser(server, "b");
    server.pump();
    b.socket.loseIncoming = true; // everything to b is lost
    a.type(insertAt(5, "!"));
    server.pump();
    expect(b.view.text).toBe("Hello");
    b.socket.loseIncoming = false;
    a.type(insertAt(6, "?")); // b now sees a revision it cannot apply: a gap
    server.pump();
    expect(b.view.text).toBe("Hello!?");
    expect(b.view.resets).toHaveLength(1); // recovered without reloading the document
  });

  it("keeps edits typed while offline and sends them after reconnecting", () => {
    const server = new FakeServer();
    const a = makeUser(server, "a");
    const b = makeUser(server, "b");
    server.pump();
    a.socket.disconnect();
    expect(a.view.statuses.at(-1)).toBe("offline");
    a.type(insertAt(5, " offline"));
    b.type(insertAt(0, ">> "));
    server.pump();

    a.socket.connect();
    server.pump();
    expect(a.view.text).toBe(">> Hello offline");
    expect(b.view.text).toBe(a.view.text);
    expect(a.view.resets).toHaveLength(1); // without reloading
    expect(a.view.statuses.at(-1)).toBe("synced");
  });

  it("does not apply an edit twice when its acknowledgement was lost", () => {
    const server = new FakeServer();
    const a = makeUser(server, "a");
    server.pump();
    a.socket.loseIncoming = true;
    a.type(insertAt(5, "!")); // the server applies it, but we never hear back
    server.pump();
    a.socket.disconnect();
    a.socket.loseIncoming = false;
    a.socket.connect();
    server.pump();
    expect(server.doc.content.ops).toEqual([{ insert: "Hello!" }]);
    expect(a.view.text).toBe("Hello!");
    expect(a.view.statuses.at(-1)).toBe("synced");
  });

  it("puts unsent edits back when the server restarted while they were waiting", () => {
    const server = new FakeServer();
    const a = makeUser(server, "a");
    server.pump();
    a.socket.disconnect();
    a.type(insertAt(5, " kept"));
    server.restart(); // a new server session: old revision numbers mean nothing
    a.socket.connect();
    server.pump();
    expect(a.view.text).toBe("Hello kept");
    expect(server.doc.content.ops).toEqual([{ insert: "Hello kept" }]);
    expect(a.view.statuses.at(-1)).toBe("synced");
  });

  it("rebases its edit when the server has forgotten the revision it was based on", () => {
    const server = new FakeServer({ ops: [{ insert: "Hello" }] }, { historyLimit: 2 });
    const a = makeUser(server, "a");
    const b = makeUser(server, "b");
    server.pump();
    a.socket.holdOutgoing = true; // a's edit is delayed in transit
    a.type(insertAt(5, " A"));
    for (let i = 0; i < 4; i++) {
      b.type(insertAt(0, `${String(i)}`));
      server.pump();
    }
    a.socket.release();
    server.pump();
    expect(server.doc.content.ops[0].insert).toContain(" A");
    expect(a.view.text).toBe(b.view.text);
    expect(a.view.statuses.at(-1)).toBe("synced");
    expect(a.view.problems).toEqual([]);
  });

  describe("when the server goes quiet", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("resends an edit that was never acknowledged, instead of staying in 'saving' forever", () => {
      // Found in the M3 review: a message dropped by a rate limit or a validation failure was never resent.
      const server = new FakeServer();
      const a = makeUser(server, "a");
      server.pump();
      a.socket.dropOps = 1;
      a.type(insertAt(5, "!"));
      server.pump();
      expect(a.view.statuses.at(-1)).toBe("saving");
      expect(server.doc.content.ops).toEqual([{ insert: "Hello" }]); // it never arrived

      vi.advanceTimersByTime(9000);
      server.pump();
      expect(server.doc.content.ops).toEqual([{ insert: "Hello!" }]);
      expect(a.view.statuses.at(-1)).toBe("synced");
    });

    it("does not resend anything once the edit has been acknowledged", () => {
      const server = new FakeServer();
      const a = makeUser(server, "a");
      server.pump();
      a.type(insertAt(5, "!"));
      server.pump();
      const sent = a.socket.emitted.filter((e) => e === "sync:op").length;
      vi.advanceTimersByTime(60_000);
      server.pump();
      expect(a.socket.emitted.filter((e) => e === "sync:op").length).toBe(sent);
    });

    it("re-joins by itself when the server says it is not in the document", () => {
      // EditorPage promised this for the 'not-joined' refusal; it must actually happen.
      const server = new FakeServer();
      const a = makeUser(server, "a");
      server.pump();
      a.socket.receive("doc-error", { documentId: "doc1", code: "not-joined" });
      server.pump();
      expect(a.socket.emitted.filter((e) => e === "join-document")).toHaveLength(2);
      a.type(insertAt(5, "!"));
      server.pump();
      expect(server.doc.content.ops).toEqual([{ insert: "Hello!" }]);
      expect(a.view.problems).toEqual([]);
    });

    it("ignores doc-errors about other documents and fatal ones (the page handles those)", () => {
      const server = new FakeServer();
      const a = makeUser(server, "a");
      server.pump();
      a.socket.receive("doc-error", { documentId: "somewhere-else", code: "not-joined" });
      a.socket.receive("doc-error", { documentId: "doc1", code: "forbidden" });
      server.pump();
      expect(a.socket.emitted.filter((e) => e === "join-document")).toHaveLength(1);
    });
  });

  it("ignores a 'stale' rejection: a late duplicate of an old edit must not wipe out newer pending edits", () => {
    // Regression found by the real-transport chaos test. The server answers a delayed copy of an edit it already
    // processed with "stale". That is noise to a client that has moved on, not a reason to reload.
    const server = new FakeServer();
    const a = makeUser(server, "a");
    server.pump();
    a.type(insertAt(5, "!")); // an edit is in flight
    a.socket.receive("sync:reject", {
      documentId: "doc1",
      sessionId: server.sessionId,
      reason: "stale",
    });
    server.pump();
    expect(a.view.problems).toEqual([]);
    expect(a.view.resets).toHaveLength(1); // never reloaded
    expect(server.doc.content.ops).toEqual([{ insert: "Hello!" }]); // and the pending edit still got through
    expect(a.view.statuses.at(-1)).toBe("synced");
  });

  it("tells the user when an edit is refused because the document is full", () => {
    const server = new FakeServer();
    const a = makeUser(server, "a");
    server.pump();
    a.socket.receive("sync:reject", {
      documentId: "doc1",
      sessionId: server.sessionId,
      reason: "too-large",
    });
    expect(a.view.problems).toEqual([
      "The document has reached its size limit, so your last edit was not kept.",
    ]);
  });

  it("reloads from the server when told its session is stale", () => {
    const server = new FakeServer();
    const a = makeUser(server, "a");
    server.pump();
    server.restart();
    a.type(insertAt(5, "!")); // sent with the old session id
    server.pump();
    expect(a.view.resets).toHaveLength(2);
    expect(a.view.text).toBe("Hello!");
    expect(server.doc.content.ops).toEqual([{ insert: "Hello!" }]);
  });

  it("reports whether the editor's contents still match the engine's", () => {
    const server = new FakeServer();
    const a = makeUser(server, "a");
    server.pump();
    expect(a.session.matches([{ insert: "Hello" }])).toBe(true);
    expect(a.session.matches([{ insert: "Hellp" }])).toBe(false);
    expect(a.session.matches([{ insert: "Hello", attributes: { bold: true } }])).toBe(false);
  });

  it("stops listening when stopped", () => {
    const server = new FakeServer();
    const a = makeUser(server, "a");
    server.pump();
    a.session.stop();
    const onRemote = vi.fn();
    expect(a.socket.handlers.get("sync:ops")).toEqual([]);
    expect(onRemote).not.toHaveBeenCalled();
  });
});

/** Lets stored records be read and written, and every message arrive. */
async function settle(server) {
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 2));
    server.pump();
  }
}

describe("unsent work", () => {
  const start = async (server, drafts, name, options) => {
    const user = makeUser(server, name, { drafts, ...options });
    await settle(server);
    return user;
  };
  /** The tab goes away without a word, as on a reload or a crash. */
  const close = async (server, user) => {
    user.socket.disconnect();
    user.session.stop();
    server.sockets.delete(user.socket);
    await settle(server);
  };
  const text = (server) => server.doc.content.ops.map((op) => op.insert).join("");

  it("is kept on the device while offline, and dropped once the server has it", async () => {
    const server = new FakeServer();
    const drafts = memoryDrafts();
    const a = await start(server, drafts, "a");
    a.socket.disconnect();
    a.type(insertAt(5, " offline"));
    await settle(server);
    expect(drafts.records.size).toBe(1);

    a.socket.connect();
    await settle(server);
    expect(text(server)).toBe("Hello offline");
    expect(drafts.records.size).toBe(0);
  });

  it("is merged by the next session after a reload, with what others did meanwhile", async () => {
    const server = new FakeServer();
    const drafts = memoryDrafts();
    const a = await start(server, drafts, "a");
    a.socket.disconnect();
    a.type(insertAt(5, " offline"));
    await close(server, a);
    const b = await start(server, drafts, "b-other", { drafts: memoryDrafts() });
    b.type(insertAt(0, ">> "));
    await settle(server);

    const again = await start(server, drafts, "a-again");
    expect(text(server)).toBe(">> Hello offline");
    expect(again.view.text).toBe(">> Hello offline");
    expect(again.view.recovered).toBe(1);
    expect(again.view.statuses).toContain("recovering");
    expect(again.view.statuses.at(-1)).toBe("synced");
    expect(drafts.records.size).toBe(0);
  });

  it("is not typed twice when it had arrived but the answer never did", async () => {
    const server = new FakeServer();
    const drafts = memoryDrafts();
    const a = await start(server, drafts, "a");
    a.socket.loseIncoming = true;
    a.type(insertAt(5, "!"));
    await settle(server);
    await close(server, a);
    expect(drafts.records.size).toBe(1);

    const again = await start(server, drafts, "a-again");
    expect(text(server)).toBe("Hello!");
    expect(again.view.recovered).toBe(0);
    expect(drafts.records.size).toBe(0);
  });

  it("belongs to the tab that wrote it for as long as that tab is open", async () => {
    const server = new FakeServer();
    const drafts = memoryDrafts();
    const a = await start(server, drafts, "a");
    a.socket.disconnect();
    a.type(insertAt(5, " mine"));
    await settle(server);

    const second = await start(server, drafts, "second");
    expect(text(server)).toBe("Hello");
    expect(second.view.recovered).toBe(0);
    expect(drafts.records.size).toBe(1);
  });

  it("is handed to the person, not merged, once they can only view", async () => {
    const server = new FakeServer();
    const drafts = memoryDrafts();
    const a = await start(server, drafts, "a");
    a.socket.disconnect();
    a.type(insertAt(5, " too late"));
    await close(server, a);

    const viewer = await start(server, drafts, "a-again", { canWrite: () => false });
    expect(text(server)).toBe("Hello");
    expect(viewer.view.unsent).toHaveLength(1);
    expect(viewer.view.unsent[0].reason).toBe("read-only");
    expect(viewer.view.statuses.at(-1)).toBe("synced");

    viewer.session.discardUnsent(viewer.view.unsent[0].key);
    await settle(server);
    expect(viewer.view.unsent).toEqual([]);
    expect(drafts.records.size).toBe(0);
  });

  it("is handed to the person when the server would not take it, and stays so after a reload", async () => {
    const server = new FakeServer();
    const drafts = memoryDrafts();
    const a = await start(server, drafts, "a");
    a.socket.holdOutgoing = true;
    a.type(insertAt(5, " refused"));
    a.socket.receive("sync:reject", {
      documentId: "doc1",
      sessionId: server.sessionId,
      reason: "too-large",
    });
    await settle(server);
    expect(a.view.unsent.map((item) => item.reason)).toEqual(["refused"]);
    expect(a.view.unsent[0].content.ops).toEqual([{ insert: "Hello refused" }]);

    await close(server, a);
    const again = await start(server, drafts, "a-again");
    expect(text(server)).toBe("Hello");
    expect(again.view.unsent.map((item) => item.reason)).toEqual(["refused"]);
  });
});

describe("saved means in the database", () => {
  const report = (server, socket, event, extra) =>
    socket.receive(event, { documentId: "doc1", sessionId: server.sessionId, ...extra });

  it("is not claimed until the server says the edit has been written", () => {
    const server = new FakeServer();
    server.savedRevision = 0; // a server that says what it has written
    const a = makeUser(server, "a");
    server.pump();
    a.type(insertAt(5, "!"));
    server.pump();
    expect(a.view.statuses.at(-1)).toBe("saving");

    report(server, a.socket, "sync:save-failed");
    expect(a.view.statuses.at(-1)).toBe("failed");
    a.session.retry();
    expect(a.socket.emitted).toContain("sync:flush");

    report(server, a.socket, "sync:saved", { revision: 1 });
    expect(a.view.statuses.at(-1)).toBe("synced");
  });
});
