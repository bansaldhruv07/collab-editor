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
  versionsOf,
} from "./helpers.js";

interface VersionRow {
  _id: string;
  label: string;
}

describe("named versions and version retention", () => {
  let t: TestApp;
  let owner: TestUser;
  let friend: TestUser;
  let stranger: TestUser;
  const open: Socket[] = [];

  const newDoc = async (): Promise<string> => {
    const res = await request(t.app)
      .post("/api/documents")
      .set(...bearer(owner))
      .send({ title: "Versions" });
    const id = res.body._id as string;
    await request(t.app)
      .post(`/api/documents/${id}/collaborators`)
      .set(...bearer(owner))
      .send({ email: friend.email });
    return id;
  };
  const list = async (id: string): Promise<VersionRow[]> => {
    const res = await request(t.app)
      .get(`/api/documents/${id}/versions`)
      .set(...bearer(owner));
    return res.body.versions as VersionRow[];
  };
  const name = (id: string, user: TestUser, label: unknown) =>
    request(t.app)
      .post(`/api/documents/${id}/versions`)
      .set(...bearer(user))
      .send({ label });
  const save = (id: string, text: string) =>
    request(t.app)
      .put(`/api/documents/${id}/content`)
      .set(...bearer(owner))
      .send({ content: JSON.stringify({ ops: [{ insert: `${text}\n` }] }) });

  beforeAll(async () => {
    t = await startApp();
    [owner, friend, stranger] = await Promise.all([
      createUser("Vera"),
      createUser("Fay"),
      createUser("Sid"),
    ]);
  });
  afterAll(async () => {
    open.forEach((s) => s.close());
    await t.stop();
  });

  it("names the document as it is right now, including edits that are not saved yet", async () => {
    const id = await newDoc();
    const socket = openSocket(t.baseUrl, owner.token);
    open.push(socket);
    await nextEvent(socket, "connect");
    const alice = new HeadlessClient(socket, id, "alice");
    await alice.join();
    alice.edit({ ops: [{ insert: "typed a moment ago" }] });
    await alice.waitUntilSynced();

    const res = await name(id, friend, "  First draft  ");
    expect(res.status).toBe(201);
    expect(res.body.label).toBe("First draft");
    const one = await request(t.app)
      .get(`/api/documents/${id}/versions/${String(res.body._id)}`)
      .set(...bearer(owner));
    expect(one.body.content).toContain("typed a moment ago");
  });

  it("checks the name, the person and the document", async () => {
    const id = await newDoc();
    expect((await name(id, owner, "")).status).toBe(400);
    expect((await name(id, owner, "   ")).status).toBe(400);
    expect((await name(id, owner, 42)).status).toBe(400);
    expect((await name(id, owner, "x".repeat(101))).status).toBe(400);
    expect((await name(id, stranger, "nope")).status).toBe(403);
    await request(t.app)
      .delete(`/api/documents/${id}`)
      .set(...bearer(owner));
    expect((await name(id, owner, "too late")).status).toBe(404);
  });

  it("renames a version, and an empty name makes it an ordinary version again", async () => {
    const id = await newDoc();
    const created = await name(id, owner, "Before the rewrite");
    const versionId = String(created.body._id);
    const renamed = await request(t.app)
      .patch(`/api/documents/${id}/versions/${versionId}`)
      .set(...bearer(friend))
      .send({ label: "After review" });
    expect(renamed.body.label).toBe("After review");
    expect((await list(id))[0]?.label).toBe("After review");
    await request(t.app)
      .patch(`/api/documents/${id}/versions/${versionId}`)
      .set(...bearer(owner))
      .send({ label: "" });
    expect((await list(id))[0]?.label).toBe("");
    const denied = await request(t.app)
      .patch(`/api/documents/${id}/versions/${versionId}`)
      .set(...bearer(stranger))
      .send({ label: "mine now" });
    expect(denied.status).toBe(403);
  });

  it("keeps a named version however many ordinary saves follow", async () => {
    const id = await newDoc();
    await save(id, "start");
    const created = await name(id, owner, "Release candidate");
    for (let i = 0; i < 55; i++) await save(id, `edit ${String(i)}`);
    const versions = await list(id);
    expect(versions.some((v) => v.label === "Release candidate")).toBe(true);
    expect(versions.filter((v) => v.label === "").length).toBeLessThanOrEqual(50);
    expect(versions.some((v) => v._id === String(created.body._id))).toBe(true);
  }, 60_000);

  it("typing adds an automatic version only occasionally, not on every save", async () => {
    const id = await newDoc();
    const socket = openSocket(t.baseUrl, owner.token);
    open.push(socket);
    await nextEvent(socket, "connect");
    const alice = new HeadlessClient(socket, id, "alice");
    await alice.join();
    alice.edit({ ops: [{ insert: "one " }] });
    await alice.waitUntilSynced();
    await sleep(2600); // first save: no version exists yet, so one is made
    alice.edit({ ops: [{ retain: 4 }, { insert: "two " }] });
    await alice.waitUntilSynced();
    await sleep(2600); // second save, seconds later: the text is saved but no new version
    const stored = await Document.findById(id);
    expect(stored?.content).toContain("one two");
    expect(await versionsOf(id)).toHaveLength(1);
  }, 30_000);
});
