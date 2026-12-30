import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  bearer,
  createUser,
  Document,
  loadServerModule,
  startApp,
  versionsOf,
  type TestApp,
  type TestUser,
} from "./helpers.js";

// Version storage (B2, B12), the recycle bin (B3), deleted accounts (B10) and request validation (B13).
let t: TestApp;
let owner: TestUser;

beforeAll(async () => {
  t = await startApp();
  owner = await createUser("Owen");
});
afterAll(async () => {
  await t.stop();
});

const call = (method: "get" | "post" | "put" | "patch" | "delete", path: string, body?: object) => {
  const pending = request(t.app)
    [method](`/api${path}`)
    .set(...bearer(owner));
  return body ? pending.send(body) : pending;
};
const stored = (text: string) => JSON.stringify({ ops: [{ insert: `${text}\n` }] });
const create = async (): Promise<string> => {
  const res = await call("post", "/documents", { title: "History" });
  return res.body._id as string;
};
const save = (id: string, text: string) =>
  call("put", `/documents/${id}/content`, { content: stored(text) });

describe("versions have their own storage", () => {
  // Inside the document, the eighteenth copy of this text passed MongoDB's 16 MB limit and every save after it failed.
  it("B2: a long document can be saved far more often than 16 MB of copies would allow", async () => {
    const id = await create();
    const long = "a".repeat(900_000);
    for (let i = 0; i < 24; i++) {
      const res = await save(id, `${String(i)} ${long}`);
      expect(res.status, `save ${String(i)}`).toBe(200);
      expect(res.body.versionCount).toBe(i + 1);
    }
  }, 120_000);

  it("B12: opening a document sends neither its history nor its activity", async () => {
    const id = await create();
    await save(id, "one");
    await save(id, "two");
    const res = await call("get", `/documents/${id}`);
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty("versions");
    expect(res.body).not.toHaveProperty("activity");
  });

  it("does not hand out a version through a different document", async () => {
    const id = await create();
    const other = await create();
    await save(id, "secret");
    const [version] = await versionsOf(id);
    const path = `/documents/${other}/versions/${String(version?._id)}`;
    expect((await call("get", path)).status).toBe(404);
    expect((await call("post", `${path}/restore`)).status).toBe(404);
    expect((await call("get", `/documents/${id}/versions/not-an-id`)).status).toBe(404);
  });

  it("deletes a document's versions when the document is deleted for good", async () => {
    const id = await create();
    await save(id, "one");
    await call("delete", `/documents/${id}`);
    expect(await versionsOf(id)).toHaveLength(1); // kept while it can still be brought back
    await call("delete", `/documents/${id}/permanent`);
    expect(await versionsOf(id)).toHaveLength(0);
  });
});

describe("moving versions written by an earlier release", () => {
  const { migrateVersions } = loadServerModule("../utils/migrateVersions.js") as {
    migrateVersions: () => Promise<number>;
  };
  const raw = () => mongoose.connection.db?.collection("documents");
  const embedded = (label: string, minutes: number) => ({
    _id: new mongoose.Types.ObjectId(),
    content: stored(label),
    htmlContent: `<p>${label}</p>`,
    savedBy: new mongoose.Types.ObjectId(owner.id),
    savedAt: new Date(Date.now() - minutes * 60_000),
    label,
  });
  const oldDocument = async (versions: ReturnType<typeof embedded>[]) => {
    const id = await create();
    await raw()?.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { versions } });
    return id;
  };

  it("copies them with their ids, removes the old array and can be run again", async () => {
    const versions = [embedded("older", 20), embedded("newer", 10)];
    const id = await oldDocument(versions);

    expect(await migrateVersions()).toBe(2);
    expect(await migrateVersions()).toBe(0);

    const after = await raw()?.findOne({ _id: new mongoose.Types.ObjectId(id) });
    expect(after).not.toHaveProperty("versions");
    expect((await versionsOf(id)).map((v) => String(v._id))).toEqual(
      versions.map((v) => String(v._id)),
    );
    const list = await call("get", `/documents/${id}/versions`);
    expect((list.body.versions as { label: string }[]).map((v) => v.label)).toEqual([
      "newer",
      "older",
    ]);
    const one = await call("get", `/documents/${id}/versions/${String(versions[0]?._id)}`);
    expect(one.body).toMatchObject({ content: stored("older"), htmlContent: "<p>older</p>" });
  });

  it("finishes a move that was interrupted half way, without duplicates", async () => {
    const versions = [embedded("one", 30), embedded("two", 20)];
    const id = await oldDocument(versions);
    // As if the first copy was written and the process died before removing the array.
    await mongoose.connection.db
      ?.collection("versions")
      .insertOne({ ...versions[0], documentId: new mongoose.Types.ObjectId(id) });

    await migrateVersions();

    expect(await versionsOf(id)).toHaveLength(2);
    expect((await Document.findById(id))?.content).toBeDefined();
  });
});

describe("a document in the recycle bin", () => {
  it("B3: is gone for every route that reads or changes it", async () => {
    const id = await create();
    await save(id, "private");
    const [version] = await versionsOf(id);
    const friend = await createUser("Fran");
    await call("delete", `/documents/${id}`);

    const base = `/documents/${id}`;
    const versionPath = `${base}/versions/${String(version?._id)}`;
    const attempts = [
      call("get", base),
      call("get", `${base}/versions`),
      call("get", versionPath),
      call("get", `${base}/activity`),
      call("get", `${base}/audit`),
      call("get", `${base}/collaborators`),
      call("post", `${base}/duplicate`),
      call("post", `${base}/versions`, { label: "late" }),
      call("post", `${versionPath}/restore`),
      call("patch", versionPath, { label: "late" }),
      call("patch", `${base}/title`, { title: "late" }),
      call("put", `${base}/content`, { content: stored("late") }),
      call("post", `${base}/collaborators`, { email: friend.email }),
      call("patch", `${base}/collaborators/${friend.id}`, { role: "viewer" }),
      call("delete", `${base}/collaborators/${friend.id}`),
    ];
    for (const [index, attempt] of attempts.entries()) {
      expect((await attempt).status, `attempt ${String(index)}`).toBe(404);
    }
    expect((await call("post", `${base}/restore`)).status).toBe(200);
    expect((await call("get", versionPath)).status).toBe(200);
  });
});

describe("requests that used to be accepted or crash", () => {
  it("B10: a token for a deleted account is refused, and deleting needs a password", async () => {
    const leaving = await createUser("Liam");
    const as = bearer(leaving);
    const noPassword = await request(t.app)
      .delete("/api/users/me")
      .set(...as);
    expect(noPassword.status).toBe(400);
    await request(t.app)
      .delete("/api/users/me")
      .set(...as)
      .send({ password: "password123" });
    for (const path of ["/api/users/me", "/api/documents"]) {
      const res = await request(t.app)
        .get(path)
        .set(...as);
      expect(res.status, path).toBe(401);
    }
  });

  it("B13: limits the page size and refuses unknown sort orders and odd searches", async () => {
    const big = await call("get", "/documents?limit=1000000&page=-3");
    expect(big.status).toBe(200);
    expect(big.body.pagination).toMatchObject({ limit: 100, page: 1 });
    expect((await call("get", "/documents?limit=abc")).body.pagination.limit).toBe(20);
    expect((await call("get", "/documents?sort=password")).status).toBe(400);
    expect((await call("get", "/documents?search=a&search=b")).status).toBe(400);
    expect((await call("get", "/documents?sort=title")).status).toBe(200);
  });

  it("B13: a title has to be 1 to 100 characters of text", async () => {
    const id = await create();
    for (const title of ["", "   ", "x".repeat(101), 7, null]) {
      const res = await call("patch", `/documents/${id}/title`, { title });
      expect(res.status, JSON.stringify(title)).toBe(400);
    }
    const trimmed = await call("patch", `/documents/${id}/title`, { title: "  Plan  " });
    expect(trimmed.body.title).toBe("Plan");
    expect((await call("post", "/documents", { title: "x".repeat(101) })).status).toBe(400);

    await call("patch", `/documents/${id}/title`, { title: "x".repeat(100) });
    const copy = await call("post", `/documents/${id}/duplicate`);
    expect(copy.status).toBe(201);
    expect(copy.body.title).toHaveLength(100);
  });
});
