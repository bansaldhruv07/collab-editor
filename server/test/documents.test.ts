import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bearer, createUser, startApp, type TestApp, type TestUser } from "./helpers.js";

// Characterization tests for document CRUD, sharing and access rules as they behave today.
describe("documents REST API", () => {
  let t: TestApp;
  let owner: TestUser;
  let friend: TestUser;
  let stranger: TestUser;

  beforeAll(async () => {
    t = await startApp();
    [owner, friend, stranger] = await Promise.all([
      createUser("Owen"),
      createUser("Fran"),
      createUser("Sam"),
    ]);
  });
  afterAll(async () => {
    await t.stop();
  });

  const create = async (user: TestUser, title?: string): Promise<string> => {
    const res = await request(t.app)
      .post("/api/documents")
      .set(...bearer(user))
      .send(title === undefined ? {} : { title });
    return res.body._id as string;
  };

  it("creates a document owned by the caller with a default title", async () => {
    const res = await request(t.app)
      .post("/api/documents")
      .set(...bearer(owner))
      .send({});
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ title: "Untitled Document", content: "", owner: owner.id });
  });

  it("lists only documents the caller can access, with pagination info", async () => {
    await create(owner, "Mine");
    const mine = await request(t.app)
      .get("/api/documents")
      .set(...bearer(owner));
    const theirs = await request(t.app)
      .get("/api/documents")
      .set(...bearer(stranger));
    expect(mine.status).toBe(200);
    expect(mine.body.documents.length).toBeGreaterThan(0);
    expect(mine.body.pagination).toMatchObject({ page: 1, limit: 20, hasMore: false });
    expect(theirs.body.documents).toHaveLength(0);
  });

  it("only lets the owner or a collaborator read a document", async () => {
    const id = await create(owner);
    const ok = await request(t.app)
      .get(`/api/documents/${id}`)
      .set(...bearer(owner));
    expect(ok.status).toBe(200);
    expect(ok.body.owner).not.toHaveProperty("password");
    const denied = await request(t.app)
      .get(`/api/documents/${id}`)
      .set(...bearer(stranger));
    expect(denied.status).toBe(403);
    expect(denied.body.message).toBe("Access denied");
  });

  it("returns 404 for a missing id and 400 for a malformed id", async () => {
    const missing = await request(t.app)
      .get("/api/documents/64b000000000000000000000")
      .set(...bearer(owner));
    expect(missing.status).toBe(404);
    const malformed = await request(t.app)
      .get("/api/documents/not-an-id")
      .set(...bearer(owner));
    expect(malformed.status).toBe(400);
    expect(malformed.body.message).toBe("Invalid ID format");
  });

  it("saves content, adds a version only when content changed", async () => {
    const id = await create(owner);
    const save = (content: string) =>
      request(t.app)
        .put(`/api/documents/${id}/content`)
        .set(...bearer(owner))
        .send({ content, htmlContent: `<p>${content}</p>` });
    expect((await save("one")).body).toMatchObject({ message: "Saved", versionCount: 1 });
    expect((await save("one")).body.versionCount).toBe(1);
    expect((await save("two")).body.versionCount).toBe(2);
  });

  it("caps version history at 50 entries", async () => {
    const id = await create(owner);
    let last = 0;
    for (let i = 0; i < 52; i++) {
      const res = await request(t.app)
        .put(`/api/documents/${id}/content`)
        .set(...bearer(owner))
        .send({ content: `v${String(i)}` });
      last = res.body.versionCount as number;
    }
    expect(last).toBe(50);
    // 52 saves in a row, each through the live session (M4): about 12 s alone, so it needs more than the default 20 s
    // when the whole suite runs in parallel.
  }, 90_000);

  it("lets only the owner rename", async () => {
    const id = await create(owner);
    await request(t.app)
      .post(`/api/documents/${id}/collaborators`)
      .set(...bearer(owner))
      .send({ email: friend.email });
    const byFriend = await request(t.app)
      .patch(`/api/documents/${id}/title`)
      .set(...bearer(friend))
      .send({ title: "Hijack" });
    expect(byFriend.status).toBe(403);
    expect(byFriend.body.message).toBe("Only the owner can rename");
    const byOwner = await request(t.app)
      .patch(`/api/documents/${id}/title`)
      .set(...bearer(owner))
      .send({ title: "Renamed" });
    expect(byOwner.body.title).toBe("Renamed");
  });

  it("manages collaborators and enforces its edge cases", async () => {
    const id = await create(owner);
    const add = (user: TestUser, body: object) =>
      request(t.app)
        .post(`/api/documents/${id}/collaborators`)
        .set(...bearer(user))
        .send(body);
    expect((await add(owner, {})).body.message).toBe("Email is required");
    expect((await add(owner, { email: "ghost@test.local" })).status).toBe(404);
    expect((await add(owner, { email: owner.email })).body.message).toBe(
      "You are already the owner",
    );
    expect((await add(friend, { email: stranger.email })).status).toBe(403);
    const added = await add(owner, { email: friend.email });
    expect(added.status).toBe(200);
    expect(added.body.collaborators).toHaveLength(1);
    expect((await add(owner, { email: friend.email })).body.message).toBe(
      "User already has access",
    );

    const read = await request(t.app)
      .get(`/api/documents/${id}`)
      .set(...bearer(friend));
    expect(read.status).toBe(200);

    await request(t.app)
      .delete(`/api/documents/${id}/collaborators/${friend.id}`)
      .set(...bearer(owner));
    const after = await request(t.app)
      .get(`/api/documents/${id}`)
      .set(...bearer(friend));
    expect(after.status).toBe(403);
  });

  it("lets a collaborator save content", async () => {
    const id = await create(owner);
    await request(t.app)
      .post(`/api/documents/${id}/collaborators`)
      .set(...bearer(owner))
      .send({ email: friend.email });
    const res = await request(t.app)
      .put(`/api/documents/${id}/content`)
      .set(...bearer(friend))
      .send({ content: "from friend" });
    expect(res.status).toBe(200);
    const denied = await request(t.app)
      .put(`/api/documents/${id}/content`)
      .set(...bearer(stranger))
      .send({ content: "from stranger" });
    expect(denied.status).toBe(403);
  });

  it("duplicates a document for the caller", async () => {
    const id = await create(owner, "Original");
    await request(t.app)
      .put(`/api/documents/${id}/content`)
      .set(...bearer(owner))
      .send({ content: "body" });
    const copy = await request(t.app)
      .post(`/api/documents/${id}/duplicate`)
      .set(...bearer(owner));
    expect(copy.status).toBe(201);
    // Content is stored in its canonical form (Delta JSON ending in a newline), however it was written.
    expect(copy.body).toMatchObject({
      title: "Original (Copy)",
      content: JSON.stringify({ ops: [{ insert: "body\n" }] }),
      owner: owner.id,
    });
    const denied = await request(t.app)
      .post(`/api/documents/${id}/duplicate`)
      .set(...bearer(stranger));
    expect(denied.status).toBe(403);
  });

  it("records activity for the document", async () => {
    const id = await create(owner);
    const res = await request(t.app)
      .get(`/api/documents/${id}/activity`)
      .set(...bearer(owner));
    expect(res.status).toBe(200);
    expect(res.body.activity[0].type).toBe("document_created");
    const denied = await request(t.app)
      .get(`/api/documents/${id}/activity`)
      .set(...bearer(stranger));
    expect(denied.status).toBe(403);
  });
});
