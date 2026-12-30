import request from "supertest";
import type { Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HeadlessClient } from "./headlessClient.js";
import {
  bearer,
  createUser,
  Document,
  loadServerModule,
  nextEvent,
  openSocket,
  startApp,
  type TestApp,
  type TestUser,
} from "./helpers.js";

interface LinkRow {
  tokenHash: string;
  uses: number;
  expiresAt: Date;
  revokedAt: Date | null;
}
interface LinkModel {
  findById(id: string): Promise<LinkRow | null>;
  updateOne(filter: object, update: object): Promise<unknown>;
  countDocuments(filter: object): Promise<number>;
}
interface People {
  collaborators: unknown[];
  viewers: unknown[];
}

describe("share links", () => {
  let t: TestApp;
  let owner: TestUser;
  let editor: TestUser;
  let guest: TestUser;
  let guest2: TestUser;
  let guest3: TestUser;
  const open: Socket[] = [];
  const Links = loadServerModule("../models/ShareLink.js") as LinkModel;
  const MAX_ACTIVE = 20;

  const call = (
    method: "get" | "post" | "put" | "delete",
    path: string,
    user: TestUser | null,
    body?: object,
  ) => {
    const req = request(t.app)[method](`/api${path}`);
    if (user) void req.set(...bearer(user));
    return body ? req.send(body) : req;
  };
  const newDoc = async (): Promise<string> => {
    const res = await call("post", "/documents", owner, { title: "Linked" });
    return res.body._id as string;
  };
  const makeLink = async (id: string, body: object = { role: "viewer" }) => {
    const res = await call("post", `/documents/${id}/share-links`, owner, body);
    expect(res.status).toBe(201);
    return res.body as { _id: string; token: string; role: string; expiresAt: string };
  };
  const redeem = (token: unknown, user: TestUser | null) =>
    call("post", "/share-links/redeem", user, { token });
  const people = async (id: string): Promise<People> =>
    (await Document.findById(id)) as unknown as People;

  beforeAll(async () => {
    t = await startApp();
    [owner, editor, guest, guest2, guest3] = await Promise.all([
      createUser("Opal"),
      createUser("Ed"),
      createUser("Gus"),
      createUser("Gail"),
      createUser("Gene"),
    ]);
  });
  afterAll(async () => {
    open.forEach((s) => s.close());
    await t.stop();
  });

  describe("creating", () => {
    it("returns the token once, and stores only its hash", async () => {
      const id = await newDoc();
      const link = await makeLink(id);
      expect(link.token).toHaveLength(43);
      const row = await Links.findById(link._id);
      expect(row?.tokenHash).toBeDefined();
      expect(row?.tokenHash).not.toContain(link.token);
      const listed = await call("get", `/documents/${id}/share-links`, owner);
      expect(listed.status).toBe(200);
      expect(JSON.stringify(listed.body)).not.toContain(link.token);
      expect((listed.body.links as { _id: string }[]).map((l) => l._id)).toContain(link._id);
    });

    it("defaults to a read-only link that expires in a week", async () => {
      const link = await makeLink(await newDoc(), {});
      expect(link.role).toBe("viewer");
      const days = (new Date(link.expiresAt).getTime() - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(6.9);
      expect(days).toBeLessThan(7.1);
    });

    it("rejects nonsense terms", async () => {
      const id = await newDoc();
      for (const body of [
        { role: "owner" },
        { role: "viewer", expiresInHours: 0 },
        { role: "viewer", expiresInHours: 24 * 31 },
        { role: "viewer", expiresInHours: "soon" },
        { role: "viewer", maxUses: 0 },
        { role: "viewer", maxUses: 1.5 },
      ]) {
        const res = await call("post", `/documents/${id}/share-links`, owner, body);
        expect(res.status, JSON.stringify(body)).toBe(400);
      }
    });

    it("caps the number of active links on a document", async () => {
      const id = await newDoc();
      for (let i = 0; i < MAX_ACTIVE; i++) await makeLink(id);
      const res = await call("post", `/documents/${id}/share-links`, owner, { role: "viewer" });
      expect(res.status).toBe(400);
    });

    it("cannot be created for a document in the trash", async () => {
      const id = await newDoc();
      await call("delete", `/documents/${id}`, owner);
      const res = await call("post", `/documents/${id}/share-links`, owner, { role: "viewer" });
      expect(res.status).toBe(404);
    });
  });

  describe("redeeming", () => {
    it("a viewer link makes the person a viewer, and a use is counted", async () => {
      const id = await newDoc();
      const link = await makeLink(id, { role: "viewer" });
      const res = await redeem(link.token, guest);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ documentId: id, role: "viewer", changed: true });
      expect((await people(id)).viewers.map(String)).toContain(guest.id);
      expect((await Links.findById(link._id))?.uses).toBe(1);
      expect((await call("get", `/documents/${id}`, guest)).body.role).toBe("viewer");
    });

    it("an editor link makes the person an editor who can actually type", async () => {
      const id = await newDoc();
      const link = await makeLink(id, { role: "editor" });
      expect((await redeem(link.token, guest)).body.role).toBe("editor");
      expect((await people(id)).collaborators.map(String)).toContain(guest.id);
      const put = await call("put", `/documents/${id}/content`, guest, {
        content: JSON.stringify({ ops: [{ insert: "by link\n" }] }),
      });
      expect(put.status).toBe(200);
    });

    it("upgrades a viewer with an editor link, and moves them out of the viewers list", async () => {
      const id = await newDoc();
      await redeem((await makeLink(id, { role: "viewer" })).token, guest);
      await redeem((await makeLink(id, { role: "editor" })).token, guest);
      const now = await people(id);
      expect(now.collaborators.map(String)).toContain(guest.id);
      expect(now.viewers.map(String)).not.toContain(guest.id);
    });

    it("never takes access away: a viewer link does nothing to an editor or the owner, and costs no use", async () => {
      const id = await newDoc();
      await call("post", `/documents/${id}/collaborators`, owner, {
        email: editor.email,
        role: "editor",
      });
      const link = await makeLink(id, { role: "viewer" });
      const asEditor = await redeem(link.token, editor);
      expect(asEditor.body).toMatchObject({ role: "editor", changed: false });
      const asOwner = await redeem(link.token, owner);
      expect(asOwner.body).toMatchObject({ role: "owner", changed: false });
      expect((await people(id)).collaborators.map(String)).toContain(editor.id);
      expect((await Links.findById(link._id))?.uses).toBe(0);
    });

    it("needs a signed-in person", async () => {
      const link = await makeLink(await newDoc());
      expect((await redeem(link.token, null)).status).toBe(401);
    });

    it("gives the same answer for every kind of bad link", async () => {
      const id = await newDoc();
      const expired = await makeLink(id);
      await Links.updateOne({ _id: expired._id }, { expiresAt: new Date(Date.now() - 1000) });
      const revoked = await makeLink(id);
      await call("delete", `/documents/${id}/share-links/${revoked._id}`, owner);
      const usedUp = await makeLink(id, { role: "viewer", maxUses: 1 });
      await redeem(usedUp.token, guest2);
      const trashedDoc = await newDoc();
      const onTrashed = await makeLink(trashedDoc);
      await call("delete", `/documents/${trashedDoc}`, owner);

      const answers = await Promise.all(
        [
          expired.token,
          revoked.token,
          usedUp.token,
          onTrashed.token,
          "a".repeat(43), // well formed, unknown
          "short",
          "../../etc/passwd",
          { $ne: null },
          null,
          12345,
        ].map((token) => redeem(token, guest)),
      );
      for (const res of answers) expect(res.status).toBe(404);
      expect(new Set(answers.map((r) => JSON.stringify(r.body))).size).toBe(1);
      expect((await people(id)).viewers.map(String)).not.toContain(guest.id);
    });

    it("lets exactly maxUses people in, even when they arrive at the same moment", async () => {
      const id = await newDoc();
      const link = await makeLink(id, { role: "viewer", maxUses: 1 });
      const results = await Promise.all([
        redeem(link.token, guest),
        redeem(link.token, guest2),
        redeem(link.token, guest3),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 404, 404]);
      expect((await people(id)).viewers).toHaveLength(1);
      expect((await Links.findById(link._id))?.uses).toBe(1);
    });

    it("a revoked link stops working but does not remove people who already used it", async () => {
      const id = await newDoc();
      const link = await makeLink(id);
      await redeem(link.token, guest);
      const revoke = await call("delete", `/documents/${id}/share-links/${link._id}`, owner);
      expect(revoke.status).toBe(200);
      expect((await redeem(link.token, guest2)).status).toBe(404);
      expect((await call("get", `/documents/${id}`, guest)).status).toBe(200);
      const listed = await call("get", `/documents/${id}/share-links`, owner);
      expect((listed.body.links as unknown[]).length).toBe(0);
    });

    it("a link only works for its own document", async () => {
      const idA = await newDoc();
      const idB = await newDoc();
      const link = await makeLink(idA);
      await redeem(link.token, guest);
      expect((await call("get", `/documents/${idB}`, guest)).status).toBe(403);
      // And another document's owner endpoint cannot revoke it.
      const res = await call("delete", `/documents/${idB}/share-links/${link._id}`, owner);
      expect(res.status).toBe(404);
      expect((await Links.findById(link._id))?.revokedAt).toBeNull();
    });

    it("tells the person's open tab immediately", async () => {
      const id = await newDoc();
      await call("post", `/documents/${id}/collaborators`, owner, {
        email: guest.email,
        role: "viewer",
      });
      const socket = openSocket(t.baseUrl, guest.token);
      open.push(socket);
      await nextEvent(socket, "connect");
      await new HeadlessClient(socket, id, "guest").join();
      const told = nextEvent<{ role: string }>(socket, "role-changed");
      await redeem((await makeLink(id, { role: "editor" })).token, guest);
      expect((await told).role).toBe("editor");
    });

    it("expiry does not depend on the database's cleanup job", async () => {
      const id = await newDoc();
      const link = await makeLink(id);
      await Links.updateOne({ _id: link._id }, { expiresAt: new Date(Date.now() - 1) });
      expect(await Links.countDocuments({ _id: link._id })).toBe(1); // still in the database
      expect((await redeem(link.token, guest)).status).toBe(404);
    });
  });
});
