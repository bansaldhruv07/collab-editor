import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bearer, createUser, startApp, type TestApp, type TestUser } from "./helpers.js";

// Characterization tests for notifications and the parts of /api/users that work today.
describe("notifications and profile", () => {
  let t: TestApp;
  let owner: TestUser;
  let friend: TestUser;
  let notificationId = "";

  beforeAll(async () => {
    t = await startApp();
    [owner, friend] = await Promise.all([createUser("Owen"), createUser("Fran")]);
  });
  afterAll(async () => {
    await t.stop();
  });

  it("sharing a document notifies the collaborator, and only them", async () => {
    const doc = await request(t.app)
      .post("/api/documents")
      .set(...bearer(owner))
      .send({ title: "Plan" });
    await request(t.app)
      .post(`/api/documents/${String(doc.body._id)}/collaborators`)
      .set(...bearer(owner))
      .send({ email: friend.email });

    const inbox = await request(t.app)
      .get("/api/notifications")
      .set(...bearer(friend));
    expect(inbox.body.unreadCount).toBe(1);
    expect(inbox.body.notifications[0]).toMatchObject({
      type: "document_shared",
      senderName: "Owen",
      read: false,
    });
    notificationId = inbox.body.notifications[0]._id as string;

    const ownerInbox = await request(t.app)
      .get("/api/notifications")
      .set(...bearer(owner));
    expect(ownerInbox.body.notifications).toHaveLength(0);
  });

  it("marks a notification read and deletes it", async () => {
    const read = await request(t.app)
      .put(`/api/notifications/${notificationId}/read`)
      .set(...bearer(friend));
    expect(read.body.read).toBe(true);
    const inbox = await request(t.app)
      .get("/api/notifications")
      .set(...bearer(friend));
    expect(inbox.body.unreadCount).toBe(0);

    await request(t.app)
      .delete(`/api/notifications/${notificationId}`)
      .set(...bearer(friend));
    const empty = await request(t.app)
      .get("/api/notifications")
      .set(...bearer(friend));
    expect(empty.body.notifications).toHaveLength(0);
  });

  it("does not let one user touch another user's notification", async () => {
    const res = await request(t.app)
      .put(`/api/notifications/${notificationId}/read`)
      .set(...bearer(owner));
    expect(res.status).toBe(404);
  });

  it("returns the caller's profile without a password", async () => {
    const res = await request(t.app)
      .get("/api/users/me")
      .set(...bearer(owner));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ _id: owner.id, name: "Owen", email: owner.email });
    expect(res.body).not.toHaveProperty("password");
  });
});
