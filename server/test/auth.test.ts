import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, type TestApp } from "./helpers.js";

// Characterization tests: these lock in how the API behaves today.
describe("auth and platform basics", () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(async () => {
    await t.stop();
  });

  const creds = { name: "Ada Lovelace", email: "ada@test.local", password: "secret123" };

  it("registers a user and returns a token without the password", async () => {
    const res = await request(t.app).post("/api/auth/register").send(creds);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: creds.name, email: creds.email });
    expect(typeof res.body.token).toBe("string");
    expect(res.body).not.toHaveProperty("password");
  });

  it("rejects a duplicate email", async () => {
    const res = await request(t.app).post("/api/auth/register").send(creds);
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("User already exists");
  });

  it("validates registration input", async () => {
    const badEmail = await request(t.app)
      .post("/api/auth/register")
      .send({ ...creds, email: "nope" });
    expect(badEmail.status).toBe(400);
    expect(badEmail.body.message).toBe("Please enter a valid email");
    const shortPw = await request(t.app)
      .post("/api/auth/register")
      .send({ ...creds, email: "x@test.local", password: "123" });
    expect(shortPw.body.message).toBe("Password must be at least 6 characters");
  });

  it("logs in with correct credentials", async () => {
    const res = await request(t.app)
      .post("/api/auth/login")
      .send({ email: creds.email, password: creds.password });
    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe("string");
  });

  it("gives the same error for a wrong password and an unknown email", async () => {
    const wrong = await request(t.app)
      .post("/api/auth/login")
      .send({ email: creds.email, password: "wrongpass" });
    const unknown = await request(t.app)
      .post("/api/auth/login")
      .send({ email: "ghost@test.local", password: "whatever1" });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.message).toBe("Invalid email or password");
    expect(unknown.body.message).toBe("Invalid email or password");
  });

  it("protects routes with a bearer token", async () => {
    const none = await request(t.app).get("/api/documents");
    expect(none.status).toBe(401);
    expect(none.body.message).toBe("Not authorized, no token");
    const bad = await request(t.app).get("/api/documents").set("Authorization", "Bearer garbage");
    expect(bad.status).toBe(401);
    expect(bad.body.message).toBe("Not authorized, token failed");
  });

  it("serves /health and a JSON 404 for unknown routes", async () => {
    const health = await request(t.app).get("/health");
    expect(health.status).toBe(200);
    expect(health.body.status).toBe("ok");
    const missing = await request(t.app).get("/nope");
    expect(missing.status).toBe(404);
    expect(missing.body.message).toBe("Route not found: /nope");
  });
});
