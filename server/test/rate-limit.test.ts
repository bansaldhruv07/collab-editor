import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, type TestApp } from "./helpers.js";

describe("auth rate limiter", () => {
  let t: TestApp;
  beforeAll(async () => {
    // Must be set before the server code loads: the limiter reads it once at startup.
    process.env.RATE_LIMIT_AUTH_MAX = "3";
    t = await startApp();
  });
  afterAll(async () => {
    await t.stop();
  });

  it("blocks the 4th login attempt from one IP with a 429", async () => {
    const attempt = () =>
      request(t.app).post("/api/auth/login").send({ email: "a@test.local", password: "whatever1" });
    for (let i = 0; i < 3; i++) expect((await attempt()).status).toBe(401);
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(blocked.body.message).toBe("Too many login attempts, please try again after 15 minutes");
  });
});
