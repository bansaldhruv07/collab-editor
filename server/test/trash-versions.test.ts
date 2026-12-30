import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  bearer,
  cleanupTrash,
  createUser,
  Document,
  startApp,
  type TestApp,
  type TestUser,
} from "./helpers.js";

// Characterization tests for the recycle bin and version history as they behave today.
describe("trash and version history", () => {
  let t: TestApp;
  let owner: TestUser;
  let friend: TestUser;

  beforeAll(async () => {
    t = await startApp();
    [owner, friend] = await Promise.all([createUser("Owen"), createUser("Fran")]);
  });
  afterAll(async () => {
    await t.stop();
  });

  const as = (user: TestUser) => bearer(user);
  const create = async (): Promise<string> => {
    const res = await request(t.app)
      .post("/api/documents")
      .set(...as(owner))
      .send({ title: "T" });
    return res.body._id as string;
  };
  const save = (id: string, content: string) =>
    request(t.app)
      .put(`/api/documents/${id}/content`)
      .set(...as(owner))
      .send({ content, htmlContent: `<p>${content}</p>` });

  it("moves a document to the trash, hides it, and lists it with 30 days remaining", async () => {
    const id = await create();
    const byOther = await request(t.app)
      .delete(`/api/documents/${id}`)
      .set(...as(friend));
    expect(byOther.status).toBe(403);
    expect(byOther.body.message).toBe("Access denied"); // a stranger is told nothing about roles

    const del = await request(t.app)
      .delete(`/api/documents/${id}`)
      .set(...as(owner));
    expect(del.body.message).toBe("Document moved to recycle bin");
    const hidden = await request(t.app)
      .get(`/api/documents/${id}`)
      .set(...as(owner));
    expect(hidden.status).toBe(404);

    const trash = await request(t.app)
      .get("/api/documents/trash")
      .set(...as(owner));
    const entry = (trash.body.documents as { _id: string; daysRemaining: number }[]).find(
      (d) => d._id === id,
    );
    expect(entry?.daysRemaining).toBe(30);
  });

  it("restores from the trash and permanently deletes only trashed documents", async () => {
    const id = await create();
    const notTrashed = await request(t.app)
      .delete(`/api/documents/${id}/permanent`)
      .set(...as(owner));
    expect(notTrashed.status).toBe(404);

    await request(t.app)
      .delete(`/api/documents/${id}`)
      .set(...as(owner));
    const restored = await request(t.app)
      .post(`/api/documents/${id}/restore`)
      .set(...as(owner));
    expect(restored.body.message).toBe("Document restored");
    expect(
      (
        await request(t.app)
          .get(`/api/documents/${id}`)
          .set(...as(owner))
      ).status,
    ).toBe(200);

    await request(t.app)
      .delete(`/api/documents/${id}`)
      .set(...as(owner));
    const gone = await request(t.app)
      .delete(`/api/documents/${id}/permanent`)
      .set(...as(owner));
    expect(gone.body.message).toBe("Document permanently deleted");
    expect(await Document.findById(id)).toBeNull();
  });

  it("purges only documents trashed more than 30 days ago", async () => {
    const day = 24 * 60 * 60 * 1000;
    const base = { owner: owner.id, deleted: true };
    const old = await Document.create({ ...base, deletedAt: new Date(Date.now() - 31 * day) });
    const fresh = await Document.create({ ...base, deletedAt: new Date(Date.now() - 29 * day) });
    await cleanupTrash();
    expect(await Document.findById(old._id)).toBeNull();
    expect(await Document.findById(fresh._id)).not.toBeNull();
  });

  it("lists versions newest first and returns a version's content", async () => {
    const id = await create();
    await save(id, "first");
    await save(id, "second");
    const list = await request(t.app)
      .get(`/api/documents/${id}/versions`)
      .set(...as(owner));
    expect(list.body.total).toBe(2);
    const indexes = (list.body.versions as { versionIndex: number }[]).map((v) => v.versionIndex);
    expect(indexes).toEqual([1, 0]);

    const oldest = list.body.versions[1]._id as string;
    const one = await request(t.app)
      .get(`/api/documents/${id}/versions/${oldest}`)
      .set(...as(owner));
    expect(one.body).toMatchObject({
      content: JSON.stringify({ ops: [{ insert: "first\n" }] }),
      htmlContent: "<p>first</p>",
    });
  });

  it("restores a version (owner only) and keeps the pre-restore state as a new version", async () => {
    const id = await create();
    await save(id, "first");
    await save(id, "second");
    const list = await request(t.app)
      .get(`/api/documents/${id}/versions`)
      .set(...as(owner));
    const firstVersion = list.body.versions[1]._id as string;
    await request(t.app)
      .post(`/api/documents/${id}/collaborators`)
      .set(...as(owner))
      .send({ email: friend.email });

    const byFriend = await request(t.app)
      .post(`/api/documents/${id}/versions/${firstVersion}/restore`)
      .set(...as(friend));
    expect(byFriend.status).toBe(403);
    expect(byFriend.body.message).toBe("Only the owner can restore versions");

    const restored = await request(t.app)
      .post(`/api/documents/${id}/versions/${firstVersion}/restore`)
      .set(...as(owner));
    expect(restored.body).toMatchObject({
      message: "Version restored",
      content: JSON.stringify({ ops: [{ insert: "first\n" }] }),
    });

    const doc = await request(t.app)
      .get(`/api/documents/${id}`)
      .set(...as(owner));
    expect(doc.body.content).toBe(JSON.stringify({ ops: [{ insert: "first\n" }] }));
    const after = await request(t.app)
      .get(`/api/documents/${id}/versions`)
      .set(...as(owner));
    expect(after.body.total).toBe(3);
    expect(after.body.versions[0].label).toMatch(/^Before restore to /);
  });
});
