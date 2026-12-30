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

interface DocError {
  code: string;
  documentId: string;
}

// Regression tests for audit finding S1: socket events used to have no authorization at all.
describe("socket authorization", () => {
  let t: TestApp;
  let owner: TestUser;
  let friend: TestUser;
  let stranger: TestUser;
  let docId: string;
  const open: Socket[] = [];

  const connect = async (user: TestUser): Promise<Socket> => {
    const socket = openSocket(t.baseUrl, user.token);
    open.push(socket);
    await nextEvent(socket, "connect");
    return socket;
  };
  const makeDoc = async (): Promise<string> => {
    const res = await request(t.app)
      .post("/api/documents")
      .set(...bearer(owner))
      .send({ title: "Secret" });
    return res.body._id as string;
  };
  const share = (id: string, user: TestUser) =>
    request(t.app)
      .post(`/api/documents/${id}/collaborators`)
      .set(...bearer(owner))
      .send({ email: user.email });

  beforeAll(async () => {
    t = await startApp();
    [owner, friend, stranger] = await Promise.all([
      createUser("Owen"),
      createUser("Fran"),
      createUser("Sam"),
    ]);
    docId = await makeDoc();
    await share(docId, friend);
  });
  afterAll(async () => {
    open.forEach((s) => s.close());
    await t.stop();
  });

  it("refuses to let a non-collaborator join, and tells them why", async () => {
    const s = await connect(stranger);
    const error = nextEvent<DocError>(s, "doc-error");
    s.emit("join-document", docId);
    expect(await error).toEqual({ code: "forbidden", documentId: docId });
  });

  const joined = async (user: TestUser, documentId: string, name: string) => {
    const client = new HeadlessClient(await connect(user), documentId, name);
    await client.join();
    return client;
  };
  const someEdit = (position: number, text: string) => ({
    clientId: "intruder",
    seq: 1,
    baseRevision: 0,
    delta: { ops: [...(position > 0 ? [{ retain: position }] : []), { insert: text }] },
  });

  it("does not leak a document's live edits to a non-collaborator", async () => {
    const alice = await joined(owner, docId, "alice");
    const s = await connect(stranger);
    s.emit("join-document", docId); // refused
    await sleep(200);
    alice.edit({ ops: [{ insert: "secret" }] });
    await alice.waitUntilSynced();
    await Promise.all([expectNoEvent(s, "sync:ops"), expectNoEvent(s, "sync:state")]);
  });

  it("does not let a non-collaborator inject edits or cursors into someone's editor", async () => {
    const alice = await joined(owner, docId, "alice");
    const before = alice.text();
    const s = await connect(stranger);
    const denied = nextEvent<DocError>(s, "doc-error");
    s.emit("sync:op", { documentId: docId, sessionId: alice.sessionId, op: someEdit(0, "evil") });
    s.emit("cursor-move", { documentId: docId, range: { index: 0, length: 0 } });
    expect((await denied).code).toBe("not-joined");
    await Promise.all([
      expectNoEvent(alice.socket, "sync:ops"),
      expectNoEvent(alice.socket, "cursor-update"),
    ]);
    expect(alice.text()).toBe(before);
  });

  it("does not let a non-collaborator write the stored document, by any event", async () => {
    const id = await makeDoc(); // this test owns its document, so earlier tests cannot affect it
    await request(t.app)
      .put(`/api/documents/${id}/content`)
      .set(...bearer(owner))
      .send({ content: "owner text" });
    const alice = await joined(owner, id, "alice");
    const s = await connect(stranger);
    s.emit("sync:op", { documentId: id, sessionId: alice.sessionId, op: someEdit(0, "PWNED") });
    s.emit("sync:html", {
      documentId: id,
      sessionId: alice.sessionId,
      revision: 0,
      html: "<img onerror=x>",
    });
    await sleep(500);
    expect(alice.text()).toBe("owner text\n");
    alice.socket.emit("leave-document", id); // saves right now
    await sleep(300);
    const stored = await Document.findById(id);
    expect(stored?.htmlContent).not.toContain("onerror");
    expect(stored?.content).not.toContain("PWNED");
  });

  it("ignores the old relay events: they no longer reach anyone or change anything", async () => {
    const alice = await joined(owner, docId, "alice");
    const f = await connect(friend);
    f.emit("join-document", docId);
    await sleep(200);
    f.emit("send-changes", { documentId: docId, delta: { ops: [{ insert: "old protocol" }] } });
    f.emit("save-document", { documentId: docId, content: "old save" });
    await expectNoEvent(alice.socket, "receive-changes");
    await sleep(2300);
    expect(alice.text()).not.toContain("old protocol");
    expect((await Document.findById(docId))?.content).not.toBe("old save");
  });

  it("does not let a collaborator send into a room they have not joined", async () => {
    const other = await makeDoc();
    await share(other, friend);
    const alice = await joined(owner, other, "alice");
    const f = await connect(friend);
    const denied = nextEvent<DocError>(f, "doc-error");
    f.emit("sync:op", { documentId: other, sessionId: alice.sessionId, op: someEdit(0, "x") });
    expect((await denied).code).toBe("not-joined");
    await expectNoEvent(alice.socket, "sync:ops");
  });

  it("rejects malformed ids and payloads without crashing or reaching anyone", async () => {
    const s = await connect(owner);
    const bad = nextEvent<DocError>(s, "doc-error");
    s.emit("join-document", "not-an-id");
    expect((await bad).code).toBe("invalid");

    const alice = await joined(owner, docId, "alice");
    const bob = await joined(friend, docId, "bob");
    for (const op of [
      "not an op",
      { delta: "not a delta" },
      { clientId: "b", seq: 1, baseRevision: 0, delta: { ops: "nope" } },
    ]) {
      bob.socket.emit("sync:op", { documentId: docId, sessionId: bob.sessionId, op });
    }
    await sleep(300);
    expect(bob.rejections).toHaveLength(3);
    await expectNoEvent(alice.socket, "sync:ops");
  });

  it("cannot join another user's private notification room by naming it", async () => {
    const f = await connect(friend);
    const s = await connect(stranger);
    const error = nextEvent<DocError>(s, "doc-error");
    s.emit("join-document", `user:${friend.id}`);
    expect((await error).code).toBe("invalid");

    const note = nextEvent(f, "new-notification");
    await share(await makeDoc(), friend);
    await note; // the real recipient still gets it...
    await expectNoEvent(s, "new-notification"); // ...and the eavesdropper does not
  });

  it("treats a trashed document as not found", async () => {
    const trashed = await makeDoc();
    await request(t.app)
      .delete(`/api/documents/${trashed}`)
      .set(...bearer(owner));
    const a = await connect(owner);
    const error = nextEvent<DocError>(a, "doc-error");
    a.emit("join-document", trashed);
    expect((await error).code).toBe("not-found");
  });

  it("only lets the owner broadcast a version restore", async () => {
    const f = await connect(friend);
    const a = await connect(owner);
    a.emit("join-document", docId);
    f.emit("join-document", docId);
    await sleep(200);
    f.emit("restore-version", { documentId: docId });
    await expectNoEvent(a, "version-restored");
  });

  it("evicts a collaborator from the live room the moment access is removed", async () => {
    const id = await makeDoc();
    await share(id, friend);
    const alice = await joined(owner, id, "alice");
    const fran = await joined(friend, id, "fran");

    const revoked = nextEvent<DocError>(fran.socket, "doc-error");
    await request(t.app)
      .delete(`/api/documents/${id}/collaborators/${friend.id}`)
      .set(...bearer(owner));
    expect((await revoked).code).toBe("forbidden");

    alice.edit({ ops: [{ insert: "after" }] });
    await alice.waitUntilSynced();
    await expectNoEvent(fran.socket, "sync:ops");
    const ghost = nextEvent<DocError>(fran.socket, "doc-error");
    fran.socket.emit("sync:op", {
      documentId: id,
      sessionId: fran.sessionId,
      op: someEdit(0, "ghost"),
    });
    expect((await ghost).code).toBe("not-joined");
    await expectNoEvent(alice.socket, "sync:ops");
  });
});
