import request from "supertest";
import type { Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HeadlessClient } from "./headlessClient.js";
import {
  bearer,
  createUser,
  Document,
  loadServerModule,
  nextEvent,
  openSocket,
  sleep,
  startApp,
  type TestApp,
  type TestUser,
} from "./helpers.js";

interface OpLogModule {
  appendOp(
    documentId: string,
    entry: { seq: number; clientId: string; userId: string; delta: unknown },
  ): void;
  flushLog(documentId: string): Promise<void>;
  readTail(
    documentId: string,
    afterSeq: number,
  ): Promise<{ entries: { seq: number }[]; droppedAfter: number | undefined }>;
}
interface SessionsModule {
  SessionStore: new () => {
    join(
      documentId: string,
      socketId: string,
    ): Promise<{
      doc: { snapshot(): { content: { ops: { insert?: unknown }[] } } };
      logSeq: number;
    }>;
  };
}
interface OpLogRows {
  find(filter: object): { sort(spec: object): Promise<{ seq: number }[]> };
  insertMany(rows: object[]): Promise<unknown>;
  countDocuments(filter: object): Promise<number>;
}
interface SnapshotDoc {
  content: string;
  snapshotSeq?: number;
}

const textOf = (ops: { insert?: unknown }[]): string =>
  ops.map((op) => (typeof op.insert === "string" ? op.insert : "")).join("");

// Edits are appended to an operation log a fraction of a second after they are accepted, so a crash that happens before
// the next snapshot does not lose them. "Crash" here means a brand-new SessionStore reading the same database while the
// old one's pending snapshot save never happens. (A real kill -9 of the server process is in crash.test.ts.)
describe("operation log", () => {
  let t: TestApp;
  let owner: TestUser;
  let friend: TestUser;
  const open: Socket[] = [];
  const oplog = loadServerModule("../src/oplog") as OpLogModule;
  const { SessionStore } = loadServerModule("../src/sync/sessions") as SessionsModule;
  const rows = loadServerModule("../models/OpLog.js") as OpLogRows;
  const snapshotOf = (id: string) => Document.findById(id) as Promise<SnapshotDoc | null>;

  const newDoc = async (): Promise<string> => {
    const res = await request(t.app)
      .post("/api/documents")
      .set(...bearer(owner))
      .send({ title: "Log" });
    const id = res.body._id as string;
    await request(t.app)
      .post(`/api/documents/${id}/collaborators`)
      .set(...bearer(owner))
      .send({ email: friend.email });
    return id;
  };
  const joined = async (user: TestUser, documentId: string, name: string) => {
    const socket = openSocket(t.baseUrl, user.token);
    open.push(socket);
    await nextEvent(socket, "connect");
    const client = new HeadlessClient(socket, documentId, name);
    await client.join();
    return client;
  };

  beforeAll(async () => {
    t = await startApp();
    [owner, friend] = await Promise.all([createUser("Olga"), createUser("Finn")]);
  });
  afterAll(async () => {
    open.forEach((s) => s.close());
    await t.stop();
  });

  it("recovers edits that were accepted but not yet in a snapshot", async () => {
    const id = await newDoc();
    const alice = await joined(owner, id, "alice");
    alice.edit({ ops: [{ insert: "first " }] });
    await alice.waitUntilSynced();
    alice.edit({ ops: [{ retain: 6 }, { insert: "second" }] });
    await alice.waitUntilSynced();
    await sleep(600); // the log is flushed; the snapshot (2 s debounce) is not
    expect((await snapshotOf(id))?.content).not.toContain("first");

    const afterCrash = new SessionStore();
    const session = await afterCrash.join(id, "someone");
    expect(textOf(session.doc.snapshot().content.ops)).toContain("first second");
    expect(session.logSeq).toBe(2);
  });

  it("replays the merged result of two people typing at the same instant", async () => {
    const id = await newDoc();
    const alice = await joined(owner, id, "alice");
    const bob = await joined(friend, id, "bob");
    alice.edit({ ops: [{ insert: "AAA" }] });
    bob.edit({ ops: [{ insert: "BBB" }] });
    await alice.waitUntilSynced();
    await bob.waitUntilSynced();
    await sleep(600);
    const live = alice.text();
    expect(live).toContain("AAA");
    expect(live).toContain("BBB");

    const session = await new SessionStore().join(id, "someone");
    expect(textOf(session.doc.snapshot().content.ops)).toBe(live);
  });

  it("deletes logged edits once a snapshot contains them, and numbers continue afterwards", async () => {
    const id = await newDoc();
    const alice = await joined(owner, id, "alice");
    alice.edit({ ops: [{ insert: "kept" }] });
    await alice.waitUntilSynced();
    await sleep(300);
    expect(await rows.countDocuments({ documentId: id })).toBe(1);
    alice.socket.emit("leave-document", id); // last member leaves: the session saves a snapshot now
    await sleep(700);
    const stored = await snapshotOf(id);
    expect(stored?.snapshotSeq).toBe(1);
    expect(stored?.content).toContain("kept");
    expect(await rows.countDocuments({ documentId: id })).toBe(0);

    const again = await joined(owner, id, "alice-again");
    again.edit({ ops: [{ insert: "more " }] });
    await again.waitUntilSynced();
    await sleep(300);
    const tail = await oplog.readTail(id, 1);
    expect(tail.entries.map((e) => e.seq)).toEqual([2]);
  });

  describe("REST writes go through the live session", () => {
    const put = (id: string, user: TestUser, content: string) =>
      request(t.app)
        .put(`/api/documents/${id}/content`)
        .set(...bearer(user))
        .send({ content });
    const stored = (text: string) => JSON.stringify({ ops: [{ insert: text }] });

    it("is seen by the next person to open the document, even while the old session is still in its grace period", async () => {
      const id = await newDoc();
      const alice = await joined(owner, id, "alice");
      alice.edit({ ops: [{ insert: "typed " }] });
      await alice.waitUntilSynced();
      alice.socket.emit("leave-document", id); // the session stays in memory for 60 s
      await sleep(300);
      expect((await put(id, friend, stored("written over REST\n"))).status).toBe(200);

      const bob = await joined(friend, id, "bob");
      expect(bob.text()).toBe("written over REST\n");
    });

    it("is shown to editors who have the document open, and survives a crash right afterwards", async () => {
      const id = await newDoc();
      const alice = await joined(owner, id, "alice");
      expect((await put(id, friend, stored("from outside\n"))).status).toBe(200);
      await sleep(200);
      expect(alice.text()).toBe("from outside\n");
      expect((await snapshotOf(id))?.content).toContain("from outside"); // saved before the request returned
    });

    it("refuses to write to a document in the trash", async () => {
      const id = await newDoc();
      await request(t.app)
        .delete(`/api/documents/${id}`)
        .set(...bearer(owner));
      expect((await put(id, owner, stored("nope\n"))).status).toBe(404);
    });

    it("refuses content that cannot be applied, and leaves the document alone", async () => {
      const id = await newDoc();
      const alice = await joined(owner, id, "alice");
      alice.edit({ ops: [{ insert: "safe" }] });
      await alice.waitUntilSynced();
      const res = await put(id, owner, "x".repeat(5_100_000)); // over the document limit
      expect(res.status).toBeGreaterThanOrEqual(400);
      await sleep(200);
      expect(alice.text()).toContain("safe");
      expect(alice.text().length).toBeLessThan(100);
    });
  });

  it("a duplicate copies the text as it is now, including edits not saved yet", async () => {
    const id = await newDoc();
    const alice = await joined(owner, id, "alice");
    alice.edit({ ops: [{ insert: "fresh words" }] });
    await alice.waitUntilSynced();
    const copy = await request(t.app)
      .post(`/api/documents/${id}/duplicate`)
      .set(...bearer(owner));
    expect(copy.status).toBe(201);
    expect(copy.body.content).toContain("fresh words");
  });

  it("deleting a document for good deletes its logged edits too", async () => {
    const id = await newDoc();
    const alice = await joined(owner, id, "alice");
    alice.edit({ ops: [{ insert: "gone soon" }] });
    await alice.waitUntilSynced();
    alice.socket.emit("leave-document", id);
    await sleep(600);
    await request(t.app)
      .delete(`/api/documents/${id}`)
      .set(...bearer(owner));
    const res = await request(t.app)
      .delete(`/api/documents/${id}/permanent`)
      .set(...bearer(owner));
    expect(res.status).toBe(200);
    expect(await rows.countDocuments({ documentId: id })).toBe(0);
  });

  it("writing the same edit twice is harmless", async () => {
    const id = await newDoc();
    const entry = { seq: 1, clientId: "c", userId: "u", delta: { ops: [{ insert: "x" }] } };
    oplog.appendOp(id, entry);
    await oplog.flushLog(id);
    oplog.appendOp(id, entry);
    await expect(oplog.flushLog(id)).resolves.toBeUndefined();
    expect(await rows.countDocuments({ documentId: id })).toBe(1);
  });

  it("stops at a gap instead of replaying edits onto the wrong text, and clears the damaged part", async () => {
    const id = await newDoc();
    const make = (seq: number, text: string) => ({
      documentId: id,
      seq,
      clientId: "c",
      userId: "u",
      delta: JSON.stringify({ ops: [{ insert: text }] }),
    });
    // Edits 1 and 2 are intact; 3 is missing; 4 landed anyway.
    await rows.insertMany([make(1, "a"), make(2, "b"), make(4, "d")]);
    const tail = await oplog.readTail(id, 0);
    expect(tail.entries.map((e) => e.seq)).toEqual([1, 2]);
    expect(tail.droppedAfter).toBe(2);

    const session = await new SessionStore().join(id, "someone");
    expect(textOf(session.doc.snapshot().content.ops)).toBe("ba\n");
    expect(textOf(session.doc.snapshot().content.ops)).not.toContain("d");
    expect(session.logSeq).toBe(2);
    expect((await rows.find({ documentId: id }).sort({ seq: 1 })).map((r) => r.seq)).toEqual([
      1, 2,
    ]);
  });

  it("keeps the usable beginning when a logged edit no longer fits the text", async () => {
    const id = await newDoc();
    const make = (seq: number, ops: object[]) => ({
      documentId: id,
      seq,
      clientId: "c",
      userId: "u",
      delta: JSON.stringify({ ops }),
    });
    await rows.insertMany([
      make(1, [{ insert: "ok" }]),
      make(2, [{ retain: 500 }, { delete: 3 }]), // cannot apply to a 3-character document
      make(3, [{ insert: "later" }]),
    ]);
    const session = await new SessionStore().join(id, "someone");
    expect(textOf(session.doc.snapshot().content.ops)).toContain("ok");
    expect(textOf(session.doc.snapshot().content.ops)).not.toContain("later");
    expect(session.logSeq).toBe(1);
  });
});
