import Delta from "quill-delta";
import request from "supertest";
import type { Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HeadlessClient } from "./headlessClient.js";
import {
  bearer,
  createUser,
  Document,
  expectNoEvent,
  nextEvent,
  openSocket,
  sleep,
  startApp,
  type TestApp,
  type TestUser,
} from "./helpers.js";

const j = (delta: Delta) => ({ ops: delta.ops });

describe("sync protocol over real sockets", () => {
  let t: TestApp;
  let owner: TestUser;
  let friend: TestUser;
  let stranger: TestUser;
  const open: Socket[] = [];

  const connect = async (user: TestUser): Promise<Socket> => {
    const socket = openSocket(t.baseUrl, user.token);
    open.push(socket);
    await nextEvent(socket, "connect");
    return socket;
  };
  const newDoc = async (content?: string): Promise<string> => {
    const res = await request(t.app)
      .post("/api/documents")
      .set(...bearer(owner))
      .send({ title: "Sync" });
    const id = res.body._id as string;
    if (content !== undefined) {
      await request(t.app)
        .put(`/api/documents/${id}/content`)
        .set(...bearer(owner))
        .send({ content });
    }
    await request(t.app)
      .post(`/api/documents/${id}/collaborators`)
      .set(...bearer(owner))
      .send({ email: friend.email });
    return id;
  };
  const headless = async (user: TestUser, documentId: string, name: string) => {
    const client = new HeadlessClient(await connect(user), documentId, name);
    await client.join();
    return client;
  };

  beforeAll(async () => {
    t = await startApp();
    [owner, friend, stranger] = await Promise.all([
      createUser("Owen"),
      createUser("Fran"),
      createUser("Sam"),
    ]);
  });
  afterAll(async () => {
    open.forEach((s) => s.close());
    await t.stop();
  });

  it("starts a client from the stored document, adding the trailing line break Quill expects", async () => {
    const id = await newDoc("plain legacy text");
    const a = await headless(owner, id, "a");
    expect(a.text()).toBe("plain legacy text\n");
    const empty = await headless(owner, await newDoc(), "e");
    expect(empty.text()).toBe("\n");
  });

  it("merges simultaneous typing from two users so both end with identical text (the old bug)", async () => {
    const id = await newDoc(JSON.stringify(j(new Delta().insert("Hello\n"))));
    const alice = await headless(owner, id, "alice");
    const bob = await headless(friend, id, "bob");
    // Both type at the same instant, from the same starting text.
    alice.edit(j(new Delta().retain(5).insert(" Alice")));
    bob.edit(j(new Delta().insert("Bob says: ")));
    await Promise.all([alice.waitUntilSynced(), bob.waitUntilSynced()]);
    await sleep(100); // let the last broadcast land
    expect(alice.text()).toBe(bob.text());
    expect(alice.text()).toBe("Bob says: Hello Alice\n");
    expect(alice.revision).toBe(bob.revision);
  });

  it("catches a client up on edits it missed, with no snapshot reload (the old protocol recovered none)", async () => {
    const id = await newDoc(JSON.stringify(j(new Delta().insert("\n"))));
    const alice = await headless(owner, id, "alice");
    const bob = await headless(friend, id, "bob");
    bob.paused = true; // Bob's connection loses everything from here
    alice.edit(j(new Delta().insert("one ")));
    await alice.waitUntilSynced();
    alice.edit(j(new Delta().retain(4).insert("two ")));
    await alice.waitUntilSynced();
    await sleep(100);
    expect(bob.text()).toBe("\n"); // he really did miss both edits

    bob.paused = false;
    bob.catchUp();
    await sleep(200);
    expect(bob.text()).toBe("one two \n");
    expect(bob.states).toBe(1); // recovered from the edit list alone, not by reloading a snapshot
  });

  it("answers an explicit catch-up with exactly the missing edits", async () => {
    const id = await newDoc(JSON.stringify(j(new Delta().insert("\n"))));
    const alice = await headless(owner, id, "alice");
    const bob = await headless(friend, id, "bob");
    const bobBefore = bob.revision;
    alice.edit(j(new Delta().insert("x")));
    await alice.waitUntilSynced();
    bob.socket.off("sync:ops"); // pretend Bob never received the broadcast
    const catchUp = nextEvent<{ ops: { revision: number }[] }>(bob.socket, "sync:ops");
    bob.socket.emit("sync:catch-up", {
      documentId: id,
      sessionId: bob.sessionId,
      revision: bobBefore,
    });
    const { ops } = await catchUp;
    expect(ops.map((o) => o.revision)).toEqual([bobBefore + 1]);
  });

  it("ignores a duplicated edit but still acknowledges it", async () => {
    const id = await newDoc(JSON.stringify(j(new Delta().insert("\n"))));
    const alice = await headless(owner, id, "alice");
    const op = alice.client?.edit(j(new Delta().insert("dup")));
    if (!op) throw new Error("expected an edit to send");
    const payload = { documentId: id, sessionId: alice.sessionId, op };
    alice.socket.emit("sync:op", payload);
    alice.socket.emit("sync:op", payload); // the network repeats it
    await alice.waitUntilSynced();
    await sleep(150);
    expect(alice.text()).toBe("dup\n");
    expect(alice.revision).toBe(1);
  });

  it("tells a client from an older session to start over, instead of applying its edit", async () => {
    const id = await newDoc(JSON.stringify(j(new Delta().insert("\n"))));
    const alice = await headless(owner, id, "alice");
    const state = nextEvent(alice.socket, "sync:state");
    alice.socket.emit("sync:op", {
      documentId: id,
      sessionId: "a-session-that-no-longer-exists",
      op: { clientId: "x", seq: 1, baseRevision: 0, delta: j(new Delta().insert("stale")) },
    });
    await state;
    await sleep(100);
    expect(alice.revision).toBe(0);
  });

  it("rejects malformed and oversized edits without applying them or crashing", async () => {
    const id = await newDoc(JSON.stringify(j(new Delta().insert("safe\n"))));
    const alice = await headless(owner, id, "alice");
    const send = (op: unknown) =>
      alice.socket.emit("sync:op", { documentId: id, sessionId: alice.sessionId, op });
    send(null);
    send({ clientId: "x", seq: 1, baseRevision: 0, delta: { ops: [{ retain: 1.5 }] } });
    send({
      clientId: "y",
      seq: 1,
      baseRevision: 0,
      delta: { ops: [{ insert: "z", attributes: JSON.parse('{"__proto__":{"p":1}}') }] },
    });
    await sleep(300);
    expect(alice.rejections).toEqual(["malformed", "invalid-delta", "invalid-delta"]);
    expect(alice.text()).toBe("safe\n");
    expect((await Document.findById(id))?.content).toContain("safe");
  });

  it("does not let a non-collaborator, or someone who has not joined, send edits", async () => {
    const id = await newDoc(JSON.stringify(j(new Delta().insert("secret\n"))));
    const alice = await headless(owner, id, "alice");
    const intruder = await connect(stranger);
    const denied = nextEvent<{ code: string }>(intruder, "doc-error");
    intruder.emit("sync:op", {
      documentId: id,
      sessionId: alice.sessionId,
      op: { clientId: "i", seq: 1, baseRevision: 0, delta: j(new Delta().insert("pwn")) },
    });
    expect((await denied).code).toBe("not-joined");
    await expectNoEvent(alice.socket, "sync:ops");
    expect(alice.text()).toBe("secret\n");
  });

  it("keeps working when the browser joins a document it is already in (React re-runs effects)", async () => {
    const id = await newDoc(JSON.stringify(j(new Delta().insert("\n"))));
    const alice = await headless(owner, id, "alice");
    const sessionBefore = alice.sessionId;
    const again = nextEvent(alice.socket, "sync:state");
    alice.socket.emit("join-document", id); // second join, no leave in between
    await again;
    await sleep(100);
    expect(alice.sessionId).toBe(sessionBefore); // same live session, not a reload
    alice.edit(j(new Delta().insert("still works")));
    await alice.waitUntilSynced();
    expect(alice.rejections).toEqual([]);
  });

  it("saves the document the moment the last person leaves, then reloads it intact", async () => {
    const id = await newDoc(JSON.stringify(j(new Delta().insert("\n"))));
    const alice = await headless(owner, id, "alice");
    alice.edit(j(new Delta().insert("kept")));
    await alice.waitUntilSynced();
    alice.socket.emit("leave-document", id); // no waiting for the 2 s debounce
    await sleep(300);
    expect((await Document.findById(id))?.content).toContain("kept");
    const again = await headless(owner, id, "again");
    expect(again.text()).toBe("kept\n");
  });
});
