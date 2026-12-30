import Delta from "quill-delta";
import request from "supertest";
import type { Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HeadlessClient } from "./headlessClient.js";
import {
  bearer,
  createUser,
  Document,
  nextEvent,
  openSocket,
  sleep,
  startApp,
  type TestApp,
  type TestUser,
} from "./helpers.js";

const j = (delta: Delta) => ({ ops: delta.ops });

// Restoring a version while people are editing must change what they see, and must survive the next save.
describe("restoring a version while a document is open", () => {
  let t: TestApp;
  let owner: TestUser;
  let friend: TestUser;
  const open: Socket[] = [];

  const join = async (user: TestUser, documentId: string, name: string) => {
    const socket = openSocket(t.baseUrl, user.token);
    open.push(socket);
    await nextEvent(socket, "connect");
    const client = new HeadlessClient(socket, documentId, name);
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

  async function documentWithVersion(): Promise<{ id: string; versionId: string }> {
    const created = await request(t.app)
      .post("/api/documents")
      .set(...bearer(owner))
      .send({ title: "Restore" });
    const id = created.body._id as string;
    await request(t.app)
      .post(`/api/documents/${id}/collaborators`)
      .set(...bearer(owner))
      .send({ email: friend.email });
    await request(t.app)
      .put(`/api/documents/${id}/content`)
      .set(...bearer(owner))
      .send({ content: JSON.stringify(j(new Delta().insert("original text\n"))) });
    const list = await request(t.app)
      .get(`/api/documents/${id}/versions`)
      .set(...bearer(owner));
    return { id, versionId: list.body.versions[0]._id as string };
  }

  it("changes every connected editor's text and survives the session's next save", async () => {
    const { id, versionId } = await documentWithVersion();
    const alice = await join(owner, id, "alice");
    const bob = await join(friend, id, "bob");
    alice.edit(j(new Delta().retain(13).insert(" plus later edits")));
    await alice.waitUntilSynced();
    await sleep(100);
    expect(bob.text()).toBe("original text plus later edits\n");

    const restored = await request(t.app)
      .post(`/api/documents/${id}/versions/${versionId}/restore`)
      .set(...bearer(owner));
    expect(restored.status).toBe(200);
    await sleep(200);

    expect(alice.text()).toBe("original text\n");
    expect(bob.text()).toBe("original text\n");

    alice.socket.emit("leave-document", id); // forces the session to save right now
    bob.socket.emit("leave-document", id);
    await sleep(300);
    expect((await Document.findById(id))?.content).toContain("original text");
    expect((await Document.findById(id))?.content).not.toContain("later edits");
  });

  // Bigger than one socket message: it must reach open editors in pieces, without dropping their connection.
  it("sends a very large server-side change to open editors and saves all of it", async () => {
    const { id } = await documentWithVersion();
    const bob = await join(friend, id, "bob");
    const big = `${"é".repeat(700_000)}END\n`; // 1.4 MB as bytes
    const saved = await request(t.app)
      .put(`/api/documents/${id}/content`)
      .set(...bearer(owner))
      .send({ content: JSON.stringify(j(new Delta().insert(big))) });
    expect(saved.status).toBe(200);
    await expect.poll(() => bob.text().length, { timeout: 10_000 }).toBe(big.length);
    expect(bob.socket.connected).toBe(true);

    const tooBig = await request(t.app)
      .put(`/api/documents/${id}/content`)
      .set(...bearer(owner))
      .send({ content: JSON.stringify(j(new Delta().insert("x".repeat(5_100_000)))) });
    expect(tooBig.status).toBe(413);
    await sleep(200);
    expect(bob.text().length).toBe(big.length); // refused whole, not applied in part
    bob.socket.emit("leave-document", id);
    await sleep(500);
    expect((await Document.findById(id))?.content).toContain("END");
  });

  it("still restores a document nobody has open", async () => {
    const { id, versionId } = await documentWithVersion();
    await request(t.app)
      .put(`/api/documents/${id}/content`)
      .set(...bearer(owner))
      .send({ content: JSON.stringify(j(new Delta().insert("changed\n"))) });
    const restored = await request(t.app)
      .post(`/api/documents/${id}/versions/${versionId}/restore`)
      .set(...bearer(owner));
    expect(restored.status).toBe(200);
    expect((await Document.findById(id))?.content).toContain("original text");
  });

  it("lets a collaborator who is not the owner neither restore nor disturb the live text", async () => {
    const { id, versionId } = await documentWithVersion();
    const alice = await join(owner, id, "alice");
    const revisionBefore = alice.revision; // not 0: the session already holds the edit that created the version
    const denied = await request(t.app)
      .post(`/api/documents/${id}/versions/${versionId}/restore`)
      .set(...bearer(friend));
    expect(denied.status).toBe(403);
    await sleep(100);
    expect(alice.text()).toBe("original text\n");
    expect(alice.revision).toBe(revisionBefore);
  });
});
