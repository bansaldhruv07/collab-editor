import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bearer, createUser, startApp, type TestApp, type TestUser } from "./helpers.js";

describe("rate limits on sharing", () => {
  let t: TestApp;
  let owner: TestUser;
  let other: TestUser;
  let stranger: TestUser;
  beforeAll(async () => {
    // Read once, when the server code loads.
    process.env.RATE_LIMIT_REDEEM_MAX = "3";
    process.env.RATE_LIMIT_SHARING_MAX = "4";
    t = await startApp();
    [owner, other, stranger] = await Promise.all([
      createUser("Rhea"),
      createUser("Otis"),
      createUser("Stan"),
    ]);
  });
  afterAll(async () => {
    await t.stop();
  });

  it("slows down guessing share links, even before the token is looked at", async () => {
    const attempt = () =>
      request(t.app)
        .post("/api/share-links/redeem")
        .set(...bearer(stranger))
        .send({ token: "a".repeat(43) });
    for (let i = 0; i < 3; i++) expect((await attempt()).status).toBe(404);
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(blocked.body.message).toMatch(/share link/);
  });

  it("limits how often one person can change who has access, without affecting other people", async () => {
    const created = await request(t.app)
      .post("/api/documents")
      .set(...bearer(owner))
      .send({ title: "Busy" });
    const docId = (created.body as { _id: string })._id;
    const invite = (user: TestUser, who: TestUser) =>
      request(t.app)
        .post(`/api/documents/${docId}/collaborators`)
        .set(...bearer(user))
        .send({ email: who.email, role: "viewer" });
    // Refused attempts count too (the first one is already a repeat invite): the budget is about how often.
    for (let i = 0; i < 4; i++) await invite(owner, stranger);
    expect((await invite(owner, other)).status).toBe(429);

    const mine = await request(t.app)
      .post("/api/documents")
      .set(...bearer(other))
      .send({ title: "Mine" });
    const res = await request(t.app)
      .post(`/api/documents/${(mine.body as { _id: string })._id}/collaborators`)
      .set(...bearer(other))
      .send({ email: stranger.email, role: "viewer" });
    expect(res.status).toBe(200);
  });
});
