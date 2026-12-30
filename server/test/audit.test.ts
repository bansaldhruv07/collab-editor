import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  bearer,
  createUser,
  loadServerModule,
  startApp,
  type TestApp,
  type TestUser,
} from "./helpers.js";

interface Entry {
  action: string;
  actorName: string;
  targetName: string;
  detail: Record<string, unknown>;
  at: string;
}
interface Rows {
  countDocuments(filter: object): Promise<number>;
}

describe("audit log", () => {
  let t: TestApp;
  let owner: TestUser;
  let editor: TestUser;
  let viewer: TestUser;
  let guest: TestUser;
  const auditRows = loadServerModule("../models/AuditLog.js") as Rows;
  const linkRows = loadServerModule("../models/ShareLink.js") as Rows;

  const call = (
    method: "get" | "post" | "put" | "patch" | "delete",
    path: string,
    user: TestUser,
    body?: object,
  ) => {
    const req = request(t.app)
      [method](`/api${path}`)
      .set(...bearer(user));
    return body ? req.send(body) : req;
  };
  const entries = async (id: string, query = ""): Promise<Entry[]> => {
    const res = await call("get", `/documents/${id}/audit${query}`, owner);
    expect(res.status).toBe(200);
    return res.body.entries as Entry[];
  };
  const newDoc = async (): Promise<string> =>
    (await call("post", "/documents", owner, { title: "Audited" })).body._id as string;
  const invite = (id: string, user: TestUser, role: string) =>
    call("post", `/documents/${id}/collaborators`, owner, { email: user.email, role });

  beforeAll(async () => {
    t = await startApp();
    [owner, editor, viewer, guest] = await Promise.all([
      createUser("Orla"),
      createUser("Eve"),
      createUser("Vic"),
      createUser("Gwen"),
    ]);
  });
  afterAll(async () => {
    await t.stop();
  });

  it("records who changed access, newest first, with names and details", async () => {
    const id = await newDoc();
    await invite(id, editor, "editor");
    await call("patch", `/documents/${id}/collaborators/${editor.id}`, owner, { role: "viewer" });
    await call("delete", `/documents/${id}/collaborators/${editor.id}`, owner);
    const log = await entries(id);
    expect(log.map((e) => e.action)).toEqual([
      "collaborator.removed",
      "collaborator.role-changed",
      "collaborator.added",
    ]);
    expect(log[0]).toMatchObject({ actorName: "Orla", targetName: "Eve" });
    expect(log[1]?.detail).toMatchObject({ from: "editor", to: "viewer" });
    expect(log[2]?.detail).toMatchObject({ role: "editor" });
  });

  it("records share links being created, used and revoked, without ever storing the token", async () => {
    const id = await newDoc();
    const made = await call("post", `/documents/${id}/share-links`, owner, {
      role: "viewer",
      maxUses: 5,
    });
    const link = made.body as { _id: string; token: string };
    await request(t.app)
      .post("/api/share-links/redeem")
      .set(...bearer(guest))
      .send({ token: link.token });
    await call("delete", `/documents/${id}/share-links/${link._id}`, owner);
    const log = await entries(id);
    expect(log.map((e) => e.action)).toEqual([
      "share-link.revoked",
      "share-link.redeemed",
      "share-link.created",
    ]);
    expect(log[1]).toMatchObject({ actorName: "Gwen" });
    expect(log[2]?.detail).toMatchObject({ role: "viewer", maxUses: 5 });
    expect(JSON.stringify(log)).not.toContain(link.token);
  });

  it("records restores and moving to the trash and back", async () => {
    const id = await newDoc();
    const stored = (text: string) => JSON.stringify({ ops: [{ insert: text }] });
    await call("put", `/documents/${id}/content`, owner, { content: stored("one\n") });
    await call("put", `/documents/${id}/content`, owner, { content: stored("two\n") });
    const versions = await call("get", `/documents/${id}/versions`, owner);
    const first = (versions.body.versions as { _id: string }[]).at(-1);
    await call("post", `/documents/${id}/versions/${first?._id ?? ""}/restore`, owner);
    await call("delete", `/documents/${id}`, owner);
    await call("post", `/documents/${id}/restore`, owner);
    expect((await entries(id)).map((e) => e.action)).toEqual([
      "document.restored",
      "document.trashed",
      "version.restored",
    ]);
  });

  it("is for the owner only", async () => {
    const id = await newDoc();
    await invite(id, editor, "editor");
    await invite(id, viewer, "viewer");
    expect((await call("get", `/documents/${id}/audit`, editor)).status).toBe(403);
    expect((await call("get", `/documents/${id}/audit`, viewer)).status).toBe(403);
    expect((await call("get", `/documents/${id}/audit`, guest)).status).toBe(403);
  });

  it("does not record actions that were refused", async () => {
    const id = await newDoc();
    await invite(id, viewer, "viewer");
    await call("patch", `/documents/${id}/collaborators/${viewer.id}`, viewer, { role: "editor" });
    expect((await entries(id)).map((e) => e.action)).toEqual(["collaborator.added"]);
  });

  it("pages backwards with `before` and `limit`", async () => {
    const id = await newDoc();
    await invite(id, viewer, "viewer");
    await call("patch", `/documents/${id}/collaborators/${viewer.id}`, owner, { role: "editor" });
    const firstPage = await entries(id, "?limit=1");
    expect(firstPage.map((e) => e.action)).toEqual(["collaborator.role-changed"]);
    const older = await entries(
      id,
      `?limit=10&before=${encodeURIComponent(firstPage[0]?.at ?? "")}`,
    );
    expect(older.map((e) => e.action)).toEqual(["collaborator.added"]);
  });

  it("is deleted together with the document, along with its share links", async () => {
    const id = await newDoc();
    await invite(id, viewer, "viewer");
    await call("post", `/documents/${id}/share-links`, owner, { role: "viewer" });
    await call("delete", `/documents/${id}`, owner);
    expect(await auditRows.countDocuments({ documentId: id })).toBeGreaterThan(0);
    await call("delete", `/documents/${id}/permanent`, owner);
    expect(await auditRows.countDocuments({ documentId: id })).toBe(0);
    expect(await linkRows.countDocuments({ documentId: id })).toBe(0);
  });
});
