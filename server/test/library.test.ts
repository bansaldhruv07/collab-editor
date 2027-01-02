import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  bearer,
  createUser,
  Document,
  loadServerModule,
  openSocket,
  nextEvent,
  startApp,
  type TestApp,
  type TestUser,
} from "./helpers.js";

type Method = "get" | "post" | "put" | "patch" | "delete";
interface Listed {
  _id: string;
  title: string;
  starred: boolean;
  archived: boolean;
  folderId: string | null;
  snippet?: string;
}
interface Folder {
  _id: string;
  name: string;
  parent: string | null;
  documents: number;
}

/** Phase 3: each person's own library: folders, stars, recently opened, archive, search and the dashboard numbers. */
describe("the library", () => {
  let t: TestApp;
  let ana: TestUser;
  let ben: TestUser;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(async () => {
    await t.stop();
  });

  const api = (method: Method, path: string, user: TestUser, body?: object) => {
    const call = request(t.app)[method](`/api${path}`);
    void call.set(...bearer(user));
    return body ? call.send(body) : call;
  };
  const stored = (text: string): string => JSON.stringify({ ops: [{ insert: `${text}\n` }] });
  const newDoc = async (user: TestUser, title: string, text?: string): Promise<string> => {
    const res = await api("post", "/documents", user, { title });
    expect(res.status).toBe(201);
    const id = res.body._id as string;
    if (text !== undefined) {
      await api("put", `/documents/${id}/content`, user, { content: stored(text) });
    }
    return id;
  };
  const share = (id: string, owner: TestUser, person: TestUser) =>
    api("post", `/documents/${id}/collaborators`, owner, { email: person.email, role: "editor" });
  const list = async (user: TestUser, query = ""): Promise<Listed[]> => {
    const res = await api("get", `/documents${query}`, user);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body.documents as Listed[];
  };
  const titles = async (user: TestUser, query = "") =>
    (await list(user, query)).map((d) => d.title);
  const folders = async (user: TestUser) =>
    (await api("get", "/folders", user)).body.folders as Folder[];
  const newFolder = async (user: TestUser, name: string, parent?: string): Promise<string> => {
    const res = await api("post", "/folders", user, { name, parent });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body._id as string;
  };
  const updatedAtOf = async (id: string) =>
    ((await Document.findById(id)) as unknown as { updatedAt: Date }).updatedAt.getTime();

  describe("search", () => {
    beforeAll(async () => {
      [ana, ben] = await Promise.all([createUser("Ana"), createUser("Ben")]);
      await newDoc(ana, "Quarterly planning", "We will ship the dashboard in March.");
      await newDoc(ana, "Dashboard notes", "Nothing much here.");
      await newDoc(ana, "Prices", "Costs (approx) are 40% higher [see appendix].");
      await newDoc(ben, "Ben's dashboard", "Private to Ben.");
    });

    it("finds part of a word in the title or the text, title matches first", async () => {
      expect(await titles(ana, "?search=dashb")).toEqual(["Dashboard notes", "Quarterly planning"]);
      expect(await titles(ana, "?search=ARCH")).toEqual(["Quarterly planning"]);
    });

    it("needs every word, wherever each one is", async () => {
      expect(await titles(ana, "?search=quarter%20march")).toEqual(["Quarterly planning"]);
      expect(await titles(ana, "?search=quarter%20april")).toEqual([]);
    });

    it("shows the text around the match", async () => {
      const [found] = await list(ana, "?search=march");
      expect(found?.snippet).toContain("ship the dashboard in March");
    });

    it("does not match the markup the text is stored in", async () => {
      expect(await titles(ana, "?search=insert")).toEqual([]);
      expect(await titles(ana, "?search=ops")).toEqual([]);
    });

    it("treats special characters as ordinary text", async () => {
      expect(await titles(ana, `?search=${encodeURIComponent("(approx)")}`)).toEqual(["Prices"]);
      expect(await titles(ana, `?search=${encodeURIComponent("[see")}`)).toEqual(["Prices"]);
      expect(await titles(ana, `?search=${encodeURIComponent(".*")}`)).toEqual([]);
    });

    it("never returns a document the person cannot open", async () => {
      expect(await titles(ben, "?search=dashboard")).toEqual(["Ben's dashboard"]);
      expect(await titles(ben, "?search=march")).toEqual([]);
    });

    it("pages through title matches and text matches without repeating or missing one", async () => {
      const first = await titles(ana, "?search=dashboard&limit=1&page=1");
      const second = await titles(ana, "?search=dashboard&limit=1&page=2");
      expect([...first, ...second]).toEqual(["Dashboard notes", "Quarterly planning"]);
    });

    it("keeps the search text out of documents that are sent to the browser", async () => {
      const [doc] = await list(ana, "?search=march");
      const opened = await api("get", `/documents/${doc?._id ?? ""}`, ana);
      expect(opened.body.plainText).toBeUndefined();
      expect((await list(ana))[0]).not.toHaveProperty("plainText");
    });

    it("prepares documents saved by an earlier release, once, without changing when they were edited", async () => {
      const id = await newDoc(ana, "Old one", "Written long ago about zeppelins.");
      const model = Document as unknown as {
        collection: { updateOne(filter: object, update: object): Promise<unknown> };
        findById(id: string): Promise<{ _id: unknown }>;
      };
      const { _id } = await model.findById(id);
      await model.collection.updateOne({ _id }, { $unset: { plainText: "" } });
      expect(await titles(ana, "?search=zeppelin")).toEqual([]);
      const before = await updatedAtOf(id);

      const { migratePlainText } = loadServerModule("../utils/migratePlainText.js") as {
        migratePlainText: () => Promise<number>;
      };
      expect(await migratePlainText()).toBe(1);
      expect(await migratePlainText()).toBe(0);
      expect(await titles(ana, "?search=zeppelin")).toEqual(["Old one"]);
      expect(await updatedAtOf(id)).toBe(before);
    });
  });

  describe("folders", () => {
    let docId: string;
    let work: string;
    let reports: string;

    beforeAll(async () => {
      [ana, ben] = await Promise.all([createUser("Ana"), createUser("Ben")]);
      docId = await newDoc(ana, "Report");
      work = await newFolder(ana, "Work");
      reports = await newFolder(ana, "Reports", work);
    });

    it("holds documents, and moving one does not count as editing it", async () => {
      const before = await updatedAtOf(docId);
      const moved = await api("patch", `/documents/${docId}/organize`, ana, { folderId: reports });
      expect(moved.status).toBe(200);
      expect(await titles(ana, `?folder=${reports}`)).toEqual(["Report"]);
      expect(await titles(ana, `?folder=${work}`)).toEqual([]);
      expect(await folders(ana)).toEqual([
        { _id: reports, name: "Reports", parent: work, documents: 1 },
        { _id: work, name: "Work", parent: null, documents: 0 },
      ]);
      expect(await updatedAtOf(docId)).toBe(before);
    });

    it("can be given when the document is made", async () => {
      const res = await api("post", "/documents", ana, { title: "Born here", folderId: work });
      expect(res.status).toBe(201);
      expect(await titles(ana, `?folder=${work}`)).toEqual(["Born here"]);
    });

    it("belongs to one person: nobody else can see it, use it or change it", async () => {
      expect(await folders(ben)).toEqual([]);
      expect((await api("patch", `/folders/${work}`, ben, { name: "Mine" })).status).toBe(404);
      expect((await api("delete", `/folders/${work}`, ben)).status).toBe(404);
      expect((await api("get", `/documents?folder=${work}`, ben)).status).toBe(404);
      expect((await api("post", "/folders", ben, { name: "In", parent: work })).status).toBe(404);
      expect((await api("post", "/documents", ben, { folderId: work })).status).toBe(404);
      const own = await newDoc(ben, "Ben's");
      const into = await api("patch", `/documents/${own}/organize`, ben, { folderId: work });
      expect(into.status).toBe(404);
    });

    it("says nothing about the owner's folders to a collaborator", async () => {
      expect((await share(docId, ana, ben)).status).toBe(200);
      const [seen] = (await list(ben)).filter((d) => d._id === docId);
      expect(seen?.folderId).toBeNull();
      expect((await api("get", `/documents/${docId}`, ben)).body.folderId).toBeUndefined();
    });

    it("cannot be moved inside itself, nested too deeply, or left unnamed", async () => {
      expect((await api("patch", `/folders/${work}`, ana, { parent: reports })).status).toBe(400);
      expect((await api("patch", `/folders/${work}`, ana, { parent: work })).status).toBe(400);
      expect((await api("post", "/folders", ana, { name: "  " })).status).toBe(400);
      expect((await api("patch", `/folders/${work}`, ana, { name: "x".repeat(81) })).status).toBe(
        400,
      );
      let deepest = reports;
      for (const name of ["c", "d", "e"]) deepest = await newFolder(ana, name, deepest);
      const sixth = await api("post", "/folders", ana, { name: "f", parent: deepest });
      expect(sixth.status).toBe(400);
      // Nor by moving a folder that has folders of its own.
      const other = await newFolder(ana, "Other");
      await newFolder(ana, "Inside other", other);
      const fourth = (await folders(ana)).find((f) => f.name === "d")?._id;
      expect((await api("patch", `/folders/${other}`, ana, { parent: fourth })).status).toBe(400);
    });

    it("can be renamed and moved", async () => {
      const res = await api("patch", `/folders/${reports}`, ana, { name: "Q1", parent: null });
      expect(res.body).toEqual({ _id: reports, name: "Q1", parent: null });
    });

    it("hands its contents to the folder above when deleted", async () => {
      await api("patch", `/folders/${reports}`, ana, { parent: work });
      const binned = await newDoc(ana, "Binned");
      await api("patch", `/documents/${binned}/organize`, ana, { folderId: reports });
      await api("delete", `/documents/${binned}`, ana);

      expect((await api("delete", `/folders/${reports}`, ana)).status).toBe(200);
      expect(await titles(ana, `?folder=${work}`)).toEqual(
        expect.arrayContaining(["Report", "Born here"]),
      );
      expect((await folders(ana)).find((f) => f.name === "c")?.parent).toBe(work);
      await api("post", `/documents/${binned}/restore`, ana);
      expect(await titles(ana, `?folder=${work}`)).toContain("Binned");
    });

    it("keeps a copy of your own document beside it, and puts a copy of someone else's at the top", async () => {
      const mine = await api("post", `/documents/${docId}/duplicate`, ana);
      expect(mine.body.folderId).toBe(work);
      const theirs = await api("post", `/documents/${docId}/duplicate`, ben);
      expect(theirs.body.folderId).toBeNull();
      expect(theirs.body.plainText).toBeUndefined();
    });
  });

  describe("stars, recently opened and archive", () => {
    let first: string;
    let second: string;

    beforeAll(async () => {
      [ana, ben] = await Promise.all([createUser("Ana"), createUser("Ben")]);
      first = await newDoc(ana, "First");
      second = await newDoc(ana, "Second");
      await share(first, ana, ben);
    });

    it("keeps a star for the person who set it only", async () => {
      expect((await api("put", `/documents/${first}/star`, ben)).status).toBe(200);
      expect(await titles(ben, "?view=starred")).toEqual(["First"]);
      expect(await titles(ana, "?view=starred")).toEqual([]);
      expect((await api("get", `/documents/${first}`, ben)).body.starred).toBe(true);
      await api("delete", `/documents/${first}/star`, ben);
      expect(await titles(ben, "?view=starred")).toEqual([]);
    });

    it("takes over the stars kept in the browser, ignoring what the person cannot open", async () => {
      const res = await api("post", "/documents/stars/import", ben, {
        ids: [first, second, "not-an-id", 7],
      });
      expect(res.body).toEqual({ imported: 1 });
      expect(await titles(ben, "?view=starred")).toEqual(["First"]);
      expect((await api("post", "/documents/stars/import", ben, { ids: "x" })).status).toBe(400);
    });

    it("lists what was opened in the editor, latest first", async () => {
      const socket = openSocket(t.baseUrl, ana.token);
      await nextEvent(socket, "connect");
      const open = async (id: string) => {
        const state = nextEvent(socket, "sync:state");
        socket.emit("join-document", id);
        await state;
      };
      await open(second);
      await expect.poll(() => titles(ana, "?view=recent")).toEqual(["Second"]);
      await open(first);
      await expect.poll(() => titles(ana, "?view=recent")).toEqual(["First", "Second"]);
      socket.close();
    });

    it("takes an archived document out of the owner's lists, and nobody else's", async () => {
      const done = await api("patch", `/documents/${first}/organize`, ana, { archived: true });
      expect(done.status).toBe(200);
      expect(await titles(ana)).toEqual(["Second"]);
      expect(await titles(ana, "?view=mine")).toEqual(["Second"]);
      expect(await titles(ana, "?view=recent")).toEqual(["Second"]);
      expect(await titles(ana, "?view=archived")).toEqual(["First"]);
      expect(await titles(ben)).toEqual(["First"]);
      expect(await titles(ben, "?view=archived")).toEqual([]);
      // Search still finds it, marked as archived.
      expect((await list(ana, "?search=first"))[0]?.archived).toBe(true);

      await api("patch", `/documents/${first}/organize`, ana, { archived: false });
      expect(await titles(ana)).toContain("First");
      expect((await api("patch", `/documents/${first}/organize`, ana, {})).status).toBe(400);
    });

    it("still lists a document whose owner's account is missing", async () => {
      const orphan = await newDoc(ana, "Orphan");
      await share(orphan, ana, ben);
      const model = Document as unknown as {
        collection: { updateOne(filter: object, update: object): Promise<unknown> };
        findById(id: string): Promise<{ _id: unknown; owner: unknown }>;
      };
      const { _id, owner } = await model.findById(orphan);
      const nobody = loadServerModule("mongoose") as { Types: { ObjectId: new () => unknown } };
      await model.collection.updateOne({ _id }, { $set: { owner: new nobody.Types.ObjectId() } });
      expect(await titles(ben)).toContain("Orphan");
      await model.collection.updateOne({ _id }, { $set: { owner } });
      await api("delete", `/documents/${orphan}`, ana);
    });

    it("sorts on the server", async () => {
      await newDoc(ana, "apple");
      expect(await titles(ana, "?sort=title")).toEqual(["apple", "First", "Second"]);
      expect((await titles(ana, "?sort=createdAt"))[0]).toBe("apple");
    });

    it("refuses a view it does not know", async () => {
      expect((await api("get", "/documents?view=everything", ana)).status).toBe(400);
      expect((await api("get", "/documents?folder=a&folder=b", ana)).status).toBe(400);
      expect((await api("get", "/documents?folder=nope", ana)).status).toBe(404);
    });

    it("counts what the dashboard shows", async () => {
      const home = async (user: TestUser) =>
        (await api("get", "/documents/home", user)).body as Record<string, unknown>;
      expect((await home(ana)).summary).toEqual({
        all: 3,
        mine: 3,
        shared: 0,
        starred: 0,
        archived: 0,
        editedToday: 3,
      });
      const bens = await home(ben);
      expect(bens.summary).toMatchObject({ all: 1, mine: 0, shared: 1, starred: 1 });
      expect((bens.shared as Listed[]).map((d) => d.title)).toEqual(["First"]);
      expect((bens.starred as Listed[]).map((d) => d.title)).toEqual(["First"]);
      expect(bens.recent).toEqual([]);
    });

    it("tells recent activity on documents you can open, repeated saves once", async () => {
      await api("put", `/documents/${first}/content`, ana, { content: stored("one") });
      await api("put", `/documents/${first}/content`, ana, { content: stored("two") });
      const feed = (await api("get", "/documents/home", ben)).body.activity as {
        documentId: string;
        type: string;
        userName: string;
      }[];
      expect(new Set(feed.map((e) => e.documentId))).toEqual(new Set([first]));
      expect(feed.filter((e) => e.type === "edited")).toHaveLength(1);
      expect(feed[0]).toMatchObject({ type: "edited", userName: "Ana" });
    });

    it("forgets a person's folders and marks when their account goes", async () => {
      await newFolder(ben, "Ben's things");
      const models = ["../models/Folder.js", "../models/DocumentState.js"].map(
        (path) => loadServerModule(path) as { countDocuments(filter: object): Promise<number> },
      );
      const gone = await api("delete", "/users/me", ben, { password: "password123" });
      expect(gone.status).toBe(200);
      expect(await models[0]?.countDocuments({ owner: ben.id })).toBe(0);
      expect(await models[1]?.countDocuments({ userId: ben.id })).toBe(0);
    });
  });
});
