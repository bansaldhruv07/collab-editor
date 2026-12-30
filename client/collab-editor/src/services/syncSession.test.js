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
      reply("sync:state", { ...base, reason: "join", ...this.doc.snapshot() });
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

function makeUser(server, name) {
  const socket = server.socket();
  const view = { text: "", resets: [], problems: [], statuses: [] };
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
    callbacks: {
      onReset: (content, info) => {
        view.text = content.ops.map((op) => op.insert).join("");
        view.resets.push(info);
      },
      onRemote: (delta) => {
        view.text = apply(delta.ops, view.text);
      },
      onStatus: (status) => view.statuses.push(status),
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
    expect(a.view.resets).toEqual([{ discardedEdits: false }]);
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
    expect(a.view.resets).toEqual([{ discardedEdits: false }]); // nothing was thrown away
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

  it("starts over, and says so, when the server restarted while edits were unsent", () => {
    const server = new FakeServer();
    const a = makeUser(server, "a");
    server.pump();
    a.socket.disconnect();
    a.type(insertAt(5, " lost"));
    server.restart(); // a new server session: old revision numbers mean nothing
    a.socket.connect();
    server.pump();
    expect(a.view.text).toBe("Hello");
    expect(a.view.resets.at(-1)).toEqual({ discardedEdits: true });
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
    expect(a.view.resets).toEqual([{ discardedEdits: false }]); // never reloaded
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
    expect(a.view.text).toBe("Hello");
    expect(a.view.resets.at(-1).discardedEdits).toBe(true);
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
