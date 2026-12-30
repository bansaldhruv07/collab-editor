import request from "supertest";
import type { Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HeadlessClient } from "./headlessClient.js";
import {
  bearer,
  createUser,
  Document,
  expectNoEvent,
  loadServerModule,
  nextEvent,
  openSocket,
  sleep,
  startApp,
  type TestApp,
  type TestUser,
} from "./helpers.js";

interface SessionsModule {
  sessions: {
    get(documentId: string): { members: Set<string> } | undefined;
    join(documentId: string, socketId: string): Promise<unknown>;
  };
}
interface PresenceModule {
  listPresence(documentId: string): { userId: string }[];
}

// Regression tests for the findings of the independent review of milestone M3.
describe("M3 review findings", () => {
  let t: TestApp;
  let owner: TestUser;
  let friend: TestUser;
  const open: Socket[] = [];
  const { sessions } = loadServerModule("../src/sync/sessions") as SessionsModule;
  const presence = loadServerModule("../src/presence") as PresenceModule;

  const connect = async (user: TestUser): Promise<Socket> => {
    const socket = openSocket(t.baseUrl, user.token);
    open.push(socket);
    await nextEvent(socket, "connect");
    return socket;
  };
  const newDoc = async (): Promise<string> => {
    const res = await request(t.app)
      .post("/api/documents")
      .set(...bearer(owner))
      .send({ title: "Review" });
    const id = res.body._id as string;
    await request(t.app)
      .post(`/api/documents/${id}/collaborators`)
      .set(...bearer(owner))
      .send({ email: friend.email });
    return id;
  };
  /** An insert at a position (a retain of 0 is not a valid delta op). */
  const at = (position: number, text: string) =>
    position === 0 ? [{ insert: text }] : [{ retain: position }, { insert: text }];
  const joined = async (user: TestUser, documentId: string, name: string) => {
    const client = new HeadlessClient(await connect(user), documentId, name);
    await client.join();
    return client;
  };

  beforeAll(async () => {
    t = await startApp();
    [owner, friend] = await Promise.all([createUser("Owen"), createUser("Fran")]);
  });
  afterAll(async () => {
    open.forEach((s) => s.close());
    await t.stop();
  });

  describe("client ids cannot be forged (review findings 1 and 2)", () => {
    it("rejects an edit sent under another user's client id, and leaves that user's edits intact", async () => {
      const id = await newDoc();
      const alice = await joined(owner, id, "alice");
      const mallory = await joined(friend, id, "mallory");
      alice.edit({ ops: [{ insert: "A1" }] });
      await alice.waitUntilSynced();

      const rejected = nextEvent<{ reason: string }>(mallory.socket, "sync:reject");
      mallory.socket.emit("sync:op", {
        documentId: id,
        sessionId: mallory.sessionId,
        op: {
          clientId: alice.client?.clientId,
          seq: 2,
          baseRevision: mallory.revision,
          delta: { ops: [{ insert: "EVIL" }] },
        },
      });
      expect((await rejected).reason).toBe("forbidden-client");

      alice.edit({ ops: [{ insert: "A2" }] });
      await alice.waitUntilSynced();
      await sleep(150);
      expect(alice.text()).toContain("A1");
      expect(alice.text()).toContain("A2");
      expect(alice.text()).not.toContain("EVIL");
      expect(mallory.text()).toBe(alice.text());
    });

    it("reserves the client id 'server' for the server's own edits", async () => {
      const id = await newDoc();
      const mallory = await joined(friend, id, "mallory");
      const rejected = nextEvent<{ reason: string }>(mallory.socket, "sync:reject");
      mallory.socket.emit("sync:op", {
        documentId: id,
        sessionId: mallory.sessionId,
        op: { clientId: "server", seq: 1, baseRevision: 0, delta: { ops: [{ insert: "X" }] } },
      });
      expect((await rejected).reason).toBe("forbidden-client");
    });

    it("still lets one user reconnect with their own client id", async () => {
      const id = await newDoc();
      const first = await joined(owner, id, "same");
      first.edit({ ops: [{ insert: "one" }] });
      await first.waitUntilSynced();
      const second = new HeadlessClient(await connect(owner), id, "same"); // same user, same client id base
      await second.join();
      second.client?.edit({ ops: [{ insert: "ignored: this is a fresh client with its own id" }] });
      expect(second.rejections).toEqual([]);
    });
  });

  describe("saving (review findings 4 to 6)", () => {
    it("saves a revoked editor's valid edits instead of discarding everyone's work", async () => {
      const id = await newDoc();
      const alice = await joined(owner, id, "alice");
      const fran = await joined(friend, id, "fran");
      alice.edit({ ops: [{ insert: "alice-text " }] });
      await alice.waitUntilSynced();
      fran.edit({ ops: [{ insert: "fran-text " }] }); // Fran is the LAST editor
      await fran.waitUntilSynced();
      await request(t.app)
        .delete(`/api/documents/${id}/collaborators/${friend.id}`)
        .set(...bearer(owner));
      alice.socket.emit("leave-document", id); // the session saves now, with Fran's access already gone
      await sleep(500);
      const stored = (await Document.findById(id))?.content ?? "";
      expect(stored).toContain("alice-text");
      expect(stored).toContain("fran-text");
    });
  });

  describe("document and catch-up size (review finding 9)", () => {
    it("refuses an edit that would make the document larger than the limit", async () => {
      const id = await newDoc();
      const alice = await joined(owner, id, "alice");
      const chunk = "x".repeat(900_000);
      // 5 chunks of 900,000 = 4.5 million: allowed. The 6th would pass the 5 million limit.
      for (let i = 0; i < 5; i++) {
        alice.edit({ ops: at(i * 900_000, chunk) });
        await alice.waitUntilSynced();
      }
      alice.edit({ ops: at(4_500_000, chunk) });
      await sleep(1500);
      expect(alice.rejections).toContain("too-large");
    }, 30_000);

    it("opens a stored document with more than 10,000 formatting runs as a document, not as raw text", async () => {
      const id = await newDoc();
      const ops = Array.from({ length: 6000 }, (_, i) => [
        { insert: `item ${String(i)}` },
        { insert: "\n", attributes: { list: "bullet" } },
      ]).flat();
      await Document.findByIdAndUpdate(id, { content: JSON.stringify({ ops }) });
      const alice = await joined(owner, id, "alice");
      expect(alice.client?.content.ops).toHaveLength(12_000);
    }, 30_000);

    it("answers a catch-up request for a huge history with a snapshot instead of megabytes of edits", async () => {
      const id = await newDoc();
      const alice = await joined(owner, id, "alice");
      const fran = await joined(friend, id, "fran");
      fran.paused = true; // Fran misses everything
      const chunk = "y".repeat(400_000);
      for (let i = 0; i < 3; i++) {
        alice.edit({ ops: at(i * 400_000, chunk) });
        await alice.waitUntilSynced();
      }
      const statesBefore = fran.states;
      const snapshot = nextEvent<{ reason: string }>(fran.socket, "sync:state");
      fran.socket.emit("sync:catch-up", { documentId: id, sessionId: fran.sessionId, revision: 0 });
      expect((await snapshot).reason).toBe("too-old");
      expect(fran.states).toBeGreaterThan(statesBefore);
    }, 30_000);
  });

  describe("access is re-checked after joining (review finding 3)", () => {
    it("does not give content to someone revoked while their join was still loading", async () => {
      const id = await newDoc();
      const original = sessions.join.bind(sessions);
      // Make loading slow, so the owner can revoke between "access checked" and "joined".
      sessions.join = async (documentId: string, socketId: string) => {
        await sleep(400);
        return original(documentId, socketId);
      };
      try {
        const fran = await connect(friend);
        const stateSeen: unknown[] = [];
        fran.on("sync:state", (s: unknown) => stateSeen.push(s));
        fran.emit("join-document", id);
        await sleep(100);
        await request(t.app)
          .delete(`/api/documents/${id}/collaborators/${friend.id}`)
          .set(...bearer(owner));
        await sleep(900);
        expect(stateSeen).toEqual([]);
        await expectNoEvent(fran, "sync:ops", 200);
      } finally {
        sessions.join = original;
      }
    });
  });

  describe("eviction and join bookkeeping (review findings 7 and 8)", () => {
    it("trashing a document removes every tab of a user, even after one tab closed", async () => {
      const id = await newDoc();
      const tab1 = await joined(owner, id, "tab1");
      const tab2 = await joined(owner, id, "tab2");
      tab2.socket.close();
      await sleep(200);
      const evicted = nextEvent<{ code: string }>(tab1.socket, "doc-error");
      await request(t.app)
        .delete(`/api/documents/${id}`)
        .set(...bearer(owner));
      expect(["forbidden", "not-found"]).toContain((await evicted).code);
      await sleep(200);
      expect(sessions.get(id)?.members.size ?? 0).toBe(0);
    });

    it("a join followed at once by a leave leaves no ghost member or presence entry", async () => {
      const id = await newDoc();
      const socket = await connect(owner);
      socket.emit("join-document", id);
      socket.emit("leave-document", id);
      await sleep(700);
      expect(sessions.get(id)?.members.size ?? 0).toBe(0);
      expect(presence.listPresence(id)).toEqual([]);
    });

    it("a user with two tabs stays present when one tab closes", async () => {
      const id = await newDoc();
      const tab1 = await joined(owner, id, "tab1");
      const tab2 = await joined(owner, id, "tab2");
      tab2.socket.close();
      await sleep(300);
      expect(presence.listPresence(id).map((p) => p.userId)).toEqual([owner.id]);
      expect(tab1.socket.connected).toBe(true);
    });
  });
});
