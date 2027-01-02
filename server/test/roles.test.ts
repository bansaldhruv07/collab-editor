import request from "supertest";
import type { Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HeadlessClient } from "./headlessClient.js";
import {
  bearer,
  createUser,
  Document,
  expectNoEvent,
  loadServerModule,
  nextEvent,
  openSocket,
  sleep,
  startApp,
  type TestApp,
  type TestUser,
  versionsOf,
} from "./helpers.js";

interface DocError {
  code: string;
  documentId: string;
}
interface Snapshot {
  title: string;
  content: string;
  deleted: boolean;
  versions: { _id: string; label: string }[];
  collaborators: unknown[];
  viewers: unknown[];
}
interface Layer {
  route?: { path: string; methods: Record<string, boolean> };
}
type Method = "get" | "post" | "put" | "patch" | "delete";

/**
 * M5: a viewer can read and nothing else. Every way of changing a document is tried as a viewer (and, where it is
 * owner-only, as an editor), and the document is compared before and after.
 */
describe("roles: owner, editor, viewer", () => {
  let t: TestApp;
  let owner: TestUser;
  let editor: TestUser;
  let viewer: TestUser;
  let outsider: TestUser;
  let docId: string;
  let versionId: string;
  let linkId: string;
  const assetId = "0123456789abcdef01234567";
  const open: Socket[] = [];

  const api = (method: Method, path: string, user: TestUser | null, body?: object) => {
    const call = request(t.app)[method](`/api${path}`);
    if (user) void call.set(...bearer(user));
    return body ? call.send(body) : call;
  };
  const stored = (text: string): string => JSON.stringify({ ops: [{ insert: text }] });
  const snapshot = async (id = docId): Promise<Snapshot> => {
    const document = (await Document.findById(id)) as unknown as { toObject(): Snapshot };
    const versions = (await versionsOf(id)).map((v) => ({ _id: String(v._id), label: v.label }));
    return { ...document.toObject(), versions };
  };
  const connect = async (user: TestUser): Promise<Socket> => {
    const socket = openSocket(t.baseUrl, user.token);
    open.push(socket);
    await nextEvent(socket, "connect");
    return socket;
  };
  const joinAs = async (user: TestUser, name: string, id = docId): Promise<HeadlessClient> => {
    const client = new HeadlessClient(await connect(user), id, name);
    await client.join();
    return client;
  };
  const newDoc = async (): Promise<string> => {
    const res = await api("post", "/documents", owner, { title: "Roles" });
    const id = res.body._id as string;
    await api("put", `/documents/${id}/content`, owner, { content: stored("original\n") });
    return id;
  };
  const invite = (id: string, user: TestUser, role: "editor" | "viewer") =>
    api("post", `/documents/${id}/collaborators`, owner, { email: user.email, role });

  beforeAll(async () => {
    t = await startApp();
    [owner, editor, viewer, outsider] = await Promise.all([
      createUser("Olive"),
      createUser("Edith"),
      createUser("Vera"),
      createUser("Otto"),
    ]);
    docId = await newDoc();
    expect((await invite(docId, editor, "editor")).status).toBe(200);
    expect((await invite(docId, viewer, "viewer")).status).toBe(200);
    // Something to restore, rename and revoke.
    await api("put", `/documents/${docId}/content`, owner, { content: stored("second\n") });
    versionId = (await snapshot()).versions[0]?._id ?? "";
    const link = await api("post", `/documents/${docId}/share-links`, owner, { role: "viewer" });
    linkId = link.body._id as string;
  });
  afterAll(async () => {
    open.forEach((s) => s.close());
    await t.stop();
  });

  describe("what a viewer can do", () => {
    it("opens the document and is told their role", async () => {
      const res = await api("get", `/documents/${docId}`, viewer);
      expect(res.status).toBe(200);
      expect(res.body.role).toBe("viewer");
      expect((await api("get", `/documents/${docId}`, editor)).body.role).toBe("editor");
      expect((await api("get", `/documents/${docId}`, owner)).body.role).toBe("owner");
    });

    it("sees it in their list, and can read versions, activity and the people list", async () => {
      const list = await api("get", "/documents", viewer);
      expect((list.body.documents as { _id: string }[]).map((d) => d._id)).toContain(docId);
      expect((await api("get", `/documents/${docId}/versions`, viewer)).status).toBe(200);
      expect((await api("get", `/documents/${docId}/versions/${versionId}`, viewer)).status).toBe(
        200,
      );
      expect((await api("get", `/documents/${docId}/activity`, viewer)).status).toBe(200);
      const people = await api("get", `/documents/${docId}/collaborators`, viewer);
      expect(people.status).toBe(200);
      expect((people.body.viewers as { _id: string }[]).map((p) => p._id)).toContain(viewer.id);
    });

    it("can make a private copy, which they then own", async () => {
      const copy = await api("post", `/documents/${docId}/duplicate`, viewer);
      expect(copy.status).toBe(201);
      const mine = await api("get", `/documents/${copy.body._id as string}`, viewer);
      expect(mine.body.role).toBe("owner");
    });
  });

  // Each row is a way of changing something. `who` lists who must be refused (everybody else listed is tested too).
  describe("REST: nobody below the required role can change anything", () => {
    interface Attempt {
      name: string;
      method: Method;
      path: () => string;
      body?: () => object;
      /** Roles that must be refused. */
      refused: ("viewer" | "editor" | "outsider")[];
    }
    const attempts: Attempt[] = [
      {
        name: "replace the content",
        method: "put",
        path: () => `/documents/${docId}/content`,
        body: () => ({ content: stored("hijacked\n") }),
        refused: ["viewer", "outsider"],
      },
      {
        name: "name the current text as a version",
        method: "post",
        path: () => `/documents/${docId}/versions`,
        body: () => ({ label: "mine now" }),
        refused: ["viewer", "outsider"],
      },
      {
        name: "rename a version",
        method: "patch",
        path: () => `/documents/${docId}/versions/${versionId}`,
        body: () => ({ label: "renamed" }),
        refused: ["viewer", "outsider"],
      },
      {
        name: "restore a version",
        method: "post",
        path: () => `/documents/${docId}/versions/${versionId}/restore`,
        refused: ["viewer", "editor", "outsider"],
      },
      {
        name: "change the title",
        method: "patch",
        path: () => `/documents/${docId}/title`,
        body: () => ({ title: "Not yours" }),
        refused: ["viewer", "editor", "outsider"],
      },
      {
        name: "move it to the trash",
        method: "delete",
        path: () => `/documents/${docId}`,
        refused: ["viewer", "editor", "outsider"],
      },
      {
        name: "invite someone",
        method: "post",
        path: () => `/documents/${docId}/collaborators`,
        body: () => ({ email: outsider.email, role: "editor" }),
        refused: ["viewer", "editor", "outsider"],
      },
      {
        name: "promote themselves",
        method: "patch",
        path: () => `/documents/${docId}/collaborators/${viewer.id}`,
        body: () => ({ role: "editor" }),
        refused: ["viewer", "editor", "outsider"],
      },
      {
        name: "remove the editor",
        method: "delete",
        path: () => `/documents/${docId}/collaborators/${editor.id}`,
        refused: ["viewer", "editor", "outsider"],
      },
      {
        name: "create a share link",
        method: "post",
        path: () => `/documents/${docId}/share-links`,
        body: () => ({ role: "editor" }),
        refused: ["viewer", "editor", "outsider"],
      },
      {
        name: "list share links",
        method: "get",
        path: () => `/documents/${docId}/share-links`,
        refused: ["viewer", "editor", "outsider"],
      },
      {
        name: "revoke a share link",
        method: "delete",
        path: () => `/documents/${docId}/share-links/${linkId}`,
        refused: ["viewer", "editor", "outsider"],
      },
      {
        name: "read the audit log",
        method: "get",
        path: () => `/documents/${docId}/audit`,
        refused: ["viewer", "editor", "outsider"],
      },
      {
        name: "move or archive it",
        method: "patch",
        path: () => `/documents/${docId}/organize`,
        body: () => ({ archived: true }),
        refused: ["viewer", "editor", "outsider"],
      },
      {
        name: "star it",
        method: "put",
        path: () => `/documents/${docId}/star`,
        refused: ["outsider"],
      },
      {
        name: "unstar it",
        method: "delete",
        path: () => `/documents/${docId}/star`,
        refused: ["outsider"],
      },
      {
        name: "add an image",
        method: "post",
        path: () => `/documents/${docId}/assets`,
        refused: ["viewer", "outsider"],
      },
      {
        name: "show someone else's image in it",
        method: "put",
        path: () => `/documents/${docId}/assets/${assetId}`,
        refused: ["viewer", "outsider"],
      },
      {
        name: "read the document",
        method: "get",
        path: () => `/documents/${docId}`,
        refused: ["outsider"],
      },
      {
        name: "read one version",
        method: "get",
        path: () => `/documents/${docId}/versions/${versionId}`,
        refused: ["outsider"],
      },
      {
        name: "read versions",
        method: "get",
        path: () => `/documents/${docId}/versions`,
        refused: ["outsider"],
      },
      {
        name: "read activity",
        method: "get",
        path: () => `/documents/${docId}/activity`,
        refused: ["outsider"],
      },
      {
        name: "read the people list",
        method: "get",
        path: () => `/documents/${docId}/collaborators`,
        refused: ["outsider"],
      },
      {
        name: "make a copy",
        method: "post",
        path: () => `/documents/${docId}/duplicate`,
        refused: ["outsider"],
      },
    ];
    const asRole = { viewer: () => viewer, editor: () => editor, outsider: () => outsider };

    for (const attempt of attempts) {
      for (const role of attempt.refused) {
        it(`${role} cannot ${attempt.name}`, async () => {
          const before = JSON.stringify(await snapshot());
          const res = await api(attempt.method, attempt.path(), asRole[role](), attempt.body?.());
          expect(res.status).toBe(403);
          expect(JSON.stringify(await snapshot())).toBe(before);
        });
      }
    }

    it("a viewer cannot change anything in the trash either", async () => {
      const id = await newDoc();
      await invite(id, viewer, "viewer");
      await api("delete", `/documents/${id}`, owner);
      for (const [method, path] of [
        ["post", `/documents/${id}/restore`],
        ["delete", `/documents/${id}/permanent`],
      ] as const) {
        const res = await api(method, path, viewer);
        expect([403, 404]).toContain(res.status);
      }
      const doc = await snapshot(id);
      expect(doc.deleted).toBe(true);
    });

    it("a request with no token is refused everywhere", async () => {
      for (const attempt of attempts) {
        const res = await api(attempt.method, attempt.path(), null, attempt.body?.());
        expect(res.status, attempt.name).toBe(401);
      }
    });

    // The safety net: a route added later without deciding who may use it fails here, instead of being silently open.
    it("every route is covered by the table above or is deliberately open to any signed-in person", () => {
      type Factory = (io: object) => { stack: Layer[] };
      // The documents router is mounted at /api/documents, the sharing router at /api.
      const mounted: [Factory, string][] = [
        [loadServerModule("../routes/documents.js") as Factory, ""],
        [loadServerModule("../routes/shareLinks.js") as Factory, "/documents"],
      ];
      // A plain router, not a factory. GET /assets/:assetId is covered in assets.test.ts: it belongs to no one route's
      // document, and answers "not found" rather than "forbidden".
      const assets = loadServerModule("../routes/assets.js") as { stack: Layer[] };
      mounted.push([() => assets, "/documents"]);
      const strip = (path: string, prefix: string): string =>
        path.startsWith(prefix) ? path.slice(prefix.length) : path;
      const routes = mounted.flatMap(([factory, prefix]) =>
        factory({}).stack.flatMap((layer) =>
          layer.route
            ? Object.keys(layer.route.methods).map(
                (m) => `${m.toUpperCase()} ${strip(layer.route?.path ?? "", prefix)}`,
              )
            : [],
        ),
      );
      const shape = (m: Method, p: string): string =>
        `${m.toUpperCase()} ${p
          .replace(/^\/documents/, "")
          .replace(new RegExp(docId, "g"), ":id")
          .replace(new RegExp(versionId, "g"), ":versionId")
          .replace(new RegExp(linkId, "g"), ":linkId")
          .replace(new RegExp(assetId, "g"), ":assetId")
          .replace(new RegExp(viewer.id, "g"), ":userId")
          .replace(new RegExp(editor.id, "g"), ":userId")}`;
      const tested = new Set(attempts.map((a) => shape(a.method, a.path())));
      // Open to any signed-in person on purpose: they only ever touch the caller's own documents, or (redeem) are checked
      // by the link itself. Each has its own tests (the library ones in library.test.ts).
      const openOnPurpose = new Set([
        "GET /",
        "POST /",
        "GET /home",
        "POST /stars/import",
        "GET /trash",
        "POST /:id/restore",
        "DELETE /:id/permanent",
        "POST /share-links/redeem",
        "GET /assets/:assetId",
      ]);
      const uncovered = routes.filter((r) => !tested.has(r) && !openOnPurpose.has(r));
      expect(uncovered).toEqual([]);
    });
  });

  describe("sockets: a viewer receives, and cannot send edits", () => {
    it("joins, gets the text, and sees other people type", async () => {
      const id = await newDoc();
      await invite(id, editor, "editor");
      await invite(id, viewer, "viewer");
      const watcher = await joinAs(viewer, "viewer", id);
      const typist = await joinAs(editor, "editor", id);
      expect(watcher.text()).toContain("original");
      typist.edit({ ops: [{ insert: "live " }] });
      await typist.waitUntilSynced();
      await sleep(200);
      expect(watcher.text()).toContain("live original");
    });

    it("cannot send an edit: it is refused and the document is unchanged for everyone", async () => {
      const id = await newDoc();
      await invite(id, editor, "editor");
      await invite(id, viewer, "viewer");
      const watcher = await joinAs(viewer, "viewer", id);
      const other = await joinAs(editor, "editor", id);
      const refused = nextEvent<DocError>(watcher.socket, "doc-error");
      watcher.edit({ ops: [{ insert: "VIEWER WAS HERE" }] });
      expect((await refused).code).toBe("forbidden");
      await sleep(300);
      expect(other.text()).not.toContain("VIEWER");
      expect((await joinAs(owner, "fresh", id)).text()).not.toContain("VIEWER");
    });

    it("cannot send the html snapshot either", async () => {
      const id = await newDoc();
      await invite(id, viewer, "viewer");
      const watcher = await joinAs(viewer, "viewer", id);
      const refused = nextEvent<DocError>(watcher.socket, "doc-error");
      watcher.socket.emit("sync:html", {
        documentId: id,
        sessionId: watcher.sessionId,
        revision: 0,
        html: "<p>VIEWER HTML</p>",
      });
      expect((await refused).code).toBe("forbidden");
      await sleep(300);
      expect((await snapshot(id)).content).not.toContain("VIEWER");
    });

    it("cannot announce typing or claim a section, but its cursor is shown", async () => {
      const id = await newDoc();
      await invite(id, editor, "editor");
      await invite(id, viewer, "viewer");
      const watcher = await joinAs(viewer, "viewer", id);
      const other = await joinAs(editor, "editor", id);
      const range = { index: 0, length: 0 };

      const cursor = nextEvent(other.socket, "cursor-update");
      watcher.socket.emit("cursor-move", { documentId: id, range });
      expect(await cursor).toMatchObject({ userId: viewer.id });

      const quiet = [
        expectNoEvent(other.socket, "user-typing"),
        expectNoEvent(other.socket, "section-locked"),
      ];
      watcher.socket.emit("typing-start", { documentId: id });
      watcher.socket.emit("section-focus", { documentId: id, lineIndex: 0 });
      await Promise.all(quiet);
    });

    it("cannot announce a restore", async () => {
      const id = await newDoc();
      await invite(id, editor, "editor");
      await invite(id, viewer, "viewer");
      const watcher = await joinAs(viewer, "viewer", id);
      const other = await joinAs(editor, "editor", id);
      const quiet = expectNoEvent(other.socket, "version-restored");
      watcher.socket.emit("restore-version", { documentId: id });
      await quiet;
    });
  });

  describe("changing a role while the person has the document open", () => {
    it("downgrading an editor stops their very next edit, and upgrading lets them type again", async () => {
      const id = await newDoc();
      await invite(id, editor, "editor");
      const typist = await joinAs(editor, "editor", id);
      typist.edit({ ops: [{ insert: "before " }] });
      await typist.waitUntilSynced();

      const told = nextEvent<{ role: string }>(typist.socket, "role-changed");
      const down = await api("patch", `/documents/${id}/collaborators/${editor.id}`, owner, {
        role: "viewer",
      });
      expect(down.status).toBe(200);
      expect((await told).role).toBe("viewer");

      const refused = nextEvent<DocError>(typist.socket, "doc-error");
      typist.edit({ ops: [{ insert: "after-downgrade " }] });
      expect((await refused).code).toBe("forbidden");
      await sleep(200);
      expect((await joinAs(owner, "check", id)).text()).not.toContain("after-downgrade");

      const upAgain = nextEvent<{ role: string }>(typist.socket, "role-changed");
      await api("patch", `/documents/${id}/collaborators/${editor.id}`, owner, { role: "editor" });
      expect((await upAgain).role).toBe("editor");
      const fresh = await joinAs(editor, "editor-2", id);
      fresh.edit({ ops: [{ insert: "back " }] });
      await fresh.waitUntilSynced();
      expect(fresh.text()).toContain("back");
    });

    it("removing a person disconnects them from the live document", async () => {
      const id = await newDoc();
      await invite(id, viewer, "viewer");
      const watcher = await joinAs(viewer, "viewer", id);
      const evicted = nextEvent<DocError>(watcher.socket, "doc-error");
      await api("delete", `/documents/${id}/collaborators/${viewer.id}`, owner);
      expect((await evicted).code).toBe("forbidden");
      expect((await api("get", `/documents/${id}`, viewer)).status).toBe(403);
    });
  });

  describe("rules for who is in which list", () => {
    it("a person can hold only one role: inviting twice is refused, changing role moves them", async () => {
      const id = await newDoc();
      expect((await invite(id, viewer, "viewer")).status).toBe(200);
      expect((await invite(id, viewer, "editor")).status).toBe(400);
      await api("patch", `/documents/${id}/collaborators/${viewer.id}`, owner, { role: "editor" });
      let doc = await snapshot(id);
      expect(doc.collaborators.map(String)).toContain(viewer.id);
      expect(doc.viewers.map(String)).not.toContain(viewer.id);
      await api("patch", `/documents/${id}/collaborators/${viewer.id}`, owner, { role: "viewer" });
      doc = await snapshot(id);
      expect(doc.collaborators.map(String)).not.toContain(viewer.id);
      expect(doc.viewers.map(String)).toContain(viewer.id);
    });

    it("refuses unknown roles and people without access", async () => {
      const id = await newDoc();
      expect(
        (
          await api("post", `/documents/${id}/collaborators`, owner, {
            email: viewer.email,
            role: "admin",
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await api("patch", `/documents/${id}/collaborators/${outsider.id}`, owner, {
            role: "viewer",
          })
        ).status,
      ).toBe(404);
      await invite(id, viewer, "viewer");
      expect(
        (
          await api("patch", `/documents/${id}/collaborators/${viewer.id}`, owner, {
            role: "owner",
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await api("patch", `/documents/${id}/collaborators/${owner.id}`, owner, {
            role: "viewer",
          })
        ).status,
      ).toBe(404);
    });

    it("an invite with no role means editor, as before", async () => {
      const id = await newDoc();
      await api("post", `/documents/${id}/collaborators`, owner, { email: editor.email });
      expect((await snapshot(id)).collaborators.map(String)).toContain(editor.id);
    });
  });
});
