import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bearer, createUser, startApp, type TestApp, type TestUser } from "./helpers.js";

// Regression tests for audit S4 (users routes were mounted before body parsing and CORS)
// and S6 (a JWT was accepted from the URL query string).
describe("user profile and token handling", () => {
  let t: TestApp;
  let user: TestUser;

  beforeAll(async () => {
    t = await startApp();
    user = await createUser("Rita");
  });
  afterAll(async () => {
    await t.stop();
  });

  it("updates the profile name (used to crash with HTTP 500)", async () => {
    const res = await request(t.app)
      .put("/api/users/me")
      .set(...bearer(user))
      .send({ name: "Rita Renamed" });
    expect(res.status).toBe(200);
    expect(res.body.name).toBe("Rita Renamed");
  });

  it("changes the password and the new one works for login (used to always return 400)", async () => {
    const res = await request(t.app)
      .put("/api/users/me/password")
      .set(...bearer(user))
      .send({ currentPassword: "password123", newPassword: "newpass456" });
    expect(res.status).toBe(200);
    const login = await request(t.app)
      .post("/api/auth/login")
      .send({ email: user.email, password: "newpass456" });
    expect(login.status).toBe(200);
  });

  it("rejects a wrong current password", async () => {
    const res = await request(t.app)
      .put("/api/users/me/password")
      .set(...bearer(user))
      .send({ currentPassword: "not-it", newPassword: "another789" });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Current password is incorrect");
  });

  it("answers CORS preflight for the allowed origin on /api/users", async () => {
    const res = await request(t.app)
      .options("/api/users/me")
      .set("Origin", "http://localhost:5173")
      .set("Access-Control-Request-Method", "PUT");
    expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
  });

  it("does not accept a JWT from the URL query string", async () => {
    const res = await request(t.app).get(`/api/users/me?token=${user.token}`);
    expect(res.status).toBe(401);
  });
});
