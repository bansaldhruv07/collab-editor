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

interface Assets {
  countDocuments(filter: object): Promise<number>;
}

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpViAAAAABJRU5ErkJggg==",
  "base64",
);

describe("images", () => {
  let t: TestApp;
  let owner: TestUser;
  let viewer: TestUser;
  let outsider: TestUser;
  let Asset: Assets;

  const newDoc = async (user: TestUser): Promise<string> => {
    const res = await request(t.app)
      .post("/api/documents")
      .set(...bearer(user))
      .send({ title: "Pictures" });
    return res.body._id as string;
  };
  const upload = (user: TestUser, docId: string, bytes: Buffer = PNG, type = "image/png") =>
    request(t.app)
      .post(`/api/documents/${docId}/assets`)
      .set(...bearer(user))
      .set("Content-Type", type)
      .send(bytes);
  const read = (user: TestUser | null, assetId: string) => {
    const call = request(t.app).get(`/api/assets/${assetId}`);
    if (user) void call.set(...bearer(user));
    return call;
  };
  const writeRefs = (user: TestUser, docId: string, ids: string[]) =>
    request(t.app)
      .put(`/api/documents/${docId}/content`)
      .set(...bearer(user))
      .send({
        content: JSON.stringify({
          ops: [...ids.map((id) => ({ insert: { image: `asset:${id}` } })), { insert: "\n" }],
        }),
      });
  const deleteForGood = async (user: TestUser, docId: string) => {
    await request(t.app)
      .delete(`/api/documents/${docId}`)
      .set(...bearer(user));
    await request(t.app)
      .delete(`/api/documents/${docId}/permanent`)
      .set(...bearer(user));
  };

  beforeAll(async () => {
    t = await startApp();
    [owner, viewer, outsider] = await Promise.all([
      createUser("Ola"),
      createUser("Vic"),
      createUser("Oz"),
    ]);
    Asset = loadServerModule("../models/Asset.js") as Assets;
  });
  afterAll(async () => {
    await t.stop();
  });

  it("stores an image and gives it back, byte for byte, only to people who can open the document", async () => {
    const docId = await newDoc(owner);
    await request(t.app)
      .post(`/api/documents/${docId}/collaborators`)
      .set(...bearer(owner))
      .send({ email: viewer.email, role: "viewer" });
    const stored = await upload(owner, docId);
    expect(stored.status).toBe(201);
    const id = stored.body._id as string;

    const seen = await read(viewer, id);
    expect(seen.status).toBe(200);
    expect(seen.headers["content-type"]).toBe("image/png");
    expect(seen.headers["cache-control"]).toContain("private");
    expect(Buffer.compare(seen.body as Buffer, PNG)).toBe(0);

    expect((await read(outsider, id)).status).toBe(404);
    expect((await read(null, id)).status).toBe(401);
    expect((await read(owner, "nonsense")).status).toBe(404);
  });

  it("goes by the bytes, not by what the sender calls them", async () => {
    const docId = await newDoc(owner);
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>');
    expect((await upload(owner, docId, svg, "image/png")).status).toBe(400);
    expect((await upload(owner, docId, svg, "image/svg+xml")).status).toBe(400);
    const mislabelled = await upload(owner, docId, PNG, "image/jpeg");
    const served = await read(owner, mislabelled.body._id as string);
    expect(served.headers["content-type"]).toBe("image/png");
  });

  it("refuses an image over the size limit", async () => {
    const docId = await newDoc(owner);
    const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
    expect((await upload(owner, docId, big)).status).toBe(413);
  });

  it("shows a picture pasted into another document only if the person pasting could see it", async () => {
    const source = await newDoc(owner);
    const id = (await upload(owner, source)).body._id as string;
    const theirs = await newDoc(outsider);
    const link = (user: TestUser, docId: string) =>
      request(t.app)
        .put(`/api/documents/${docId}/assets/${id}`)
        .set(...bearer(user));

    // Knowing the id is not enough.
    expect((await link(outsider, theirs)).status).toBe(404);
    expect((await read(outsider, id)).status).toBe(404);

    const other = await newDoc(owner);
    expect((await link(owner, other)).status).toBe(200);
    await deleteForGood(owner, source);
    expect((await read(owner, id)).status).toBe(200);
    await deleteForGood(owner, other);
    expect((await read(owner, id)).status).toBe(404);
  });

  it("goes with a copy of the document, and is deleted when the last document is", async () => {
    const docId = await newDoc(owner);
    await request(t.app)
      .post(`/api/documents/${docId}/collaborators`)
      .set(...bearer(owner))
      .send({ email: viewer.email, role: "viewer" });
    const shown = (await upload(owner, docId)).body._id as string;
    const removed = (await upload(owner, docId)).body._id as string;
    await writeRefs(owner, docId, [shown]);

    const copy = await request(t.app)
      .post(`/api/documents/${docId}/duplicate`)
      .set(...bearer(viewer));
    const copyId = copy.body._id as string;
    await deleteForGood(owner, docId);

    // The copy keeps what it shows, and nothing it does not.
    expect((await read(viewer, shown)).status).toBe(200);
    expect((await read(viewer, removed)).status).toBe(404);
    expect(await Asset.countDocuments({ _id: removed })).toBe(0);
    await deleteForGood(viewer, copyId);
    expect(await Asset.countDocuments({ _id: shown })).toBe(0);
  });
});
