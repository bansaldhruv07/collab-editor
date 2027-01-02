import type { Socket } from "socket.io-client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HeadlessClient } from "./headlessClient.js";
import {
  bearer,
  createUser,
  loadServerModule,
  nextEvent,
  openSocket,
  sleep,
  startApp,
  type TestApp,
  type TestUser,
} from "./helpers.js";

interface Entry {
  type: string;
  userName: string;
  metadata?: Record<string, unknown>;
}

const { quietFeed } = loadServerModule("../utils/activityLogger.js") as {
  quietFeed: (entries: { type: string; user: string; timestamp: Date }[]) => { timestamp: Date }[];
};

describe("the activity feed", () => {
  let t: TestApp;
  let owner: TestUser;
  let editor: TestUser;
  const open: Socket[] = [];

  const api = (method: "get" | "post" | "put" | "patch" | "delete", path: string, body?: object) =>
    request(t.app)
      [method](`/api${path}`)
      .set(...bearer(owner))
      .send(body);
  const feed = async (id: string): Promise<Entry[]> =>
    (await api("get", `/documents/${id}/activity`)).body.activity as Entry[];
  const types = async (id: string) => (await feed(id)).map((entry) => entry.type);
  const makeDoc = async () =>
    (await api("post", "/documents", { title: "Feed" })).body._id as string;
  const join = async (user: TestUser, documentId: string, name: string) => {
    const socket = openSocket(t.baseUrl, user.token);
    open.push(socket);
    await nextEvent(socket, "connect");
    const client = new HeadlessClient(socket, documentId, name);
    await client.join();
    return client;
  };
  /** Types, then leaves, which saves at once. */
  const typeAndSave = async (user: TestUser, id: string, text: string) => {
    const client = await join(user, id, text);
    client.edit({ ops: [{ insert: text }] });
    await client.waitUntilSynced();
    client.socket.emit("leave-document", id);
    await sleep(300);
  };

  beforeAll(async () => {
    t = await startApp();
    [owner, editor] = await Promise.all([createUser("Ada"), createUser("Edo")]);
  });
  afterAll(async () => {
    open.forEach((socket) => socket.close());
    await t.stop();
  });

  it("has one entry for a person's editing, however often it is saved", async () => {
    const id = await makeDoc();
    await api("post", `/documents/${id}/collaborators`, { email: editor.email });
    await typeAndSave(owner, id, "one ");
    await typeAndSave(owner, id, "two ");
    await typeAndSave(editor, id, "three ");

    const edits = (await feed(id)).filter((entry) => entry.type === "document_edited");
    expect(edits.map((entry) => entry.userName)).toEqual(["Edo", "Ada"]);
  });

  it("records the changes people would want to hear about", async () => {
    const id = await makeDoc();
    await api("post", `/documents/${id}/collaborators`, { email: editor.email });
    await api("patch", `/documents/${id}/collaborators/${editor.id}`, { role: "viewer" });
    await api("delete", `/documents/${id}/collaborators/${editor.id}`);
    await api("patch", `/documents/${id}/title`, { title: "Renamed" });
    await api("put", `/documents/${id}/content`, {
      content: JSON.stringify({ ops: [{ insert: "first\n" }] }),
    });
    const version = await api("post", `/documents/${id}/versions`, { label: "Draft one" });
    await api("post", `/documents/${id}/versions/${String(version.body._id)}/restore`);
    const link = await api("post", `/documents/${id}/share-links`, { role: "viewer" });
    await request(t.app)
      .post("/api/share-links/redeem")
      .set(...bearer(editor))
      .send({ token: link.body.token });

    expect(await types(id)).toEqual([
      "joined_by_link",
      "version_restored",
      "version_named",
      "document_edited",
      "title_changed",
      "collaborator_removed",
      "collaborator_role_changed",
      "collaborator_added",
      "document_created",
    ]);
    const role = (await feed(id)).find((entry) => entry.type === "collaborator_role_changed");
    expect(role?.metadata).toEqual({ collaboratorName: "Edo", role: "viewer" });
  });

  it("tells an open document when there is something new, and not on every save", async () => {
    const id = await makeDoc();
    const watcher = await join(owner, id, "watcher");
    let told = 0;
    watcher.socket.on("activity-update", () => (told += 1));

    // The watcher keeps the session open, so each save waits its two seconds.
    await typeAndSave(owner, id, "a");
    await sleep(2300);
    await typeAndSave(owner, id, "b");
    await sleep(2300);

    expect(told).toBe(1);
  });

  it("folds together the runs of saves that earlier releases recorded", () => {
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    const entry = (user: string, minutes: number, type = "document_saved") => ({
      type,
      user,
      timestamp: minutesAgo(minutes),
    });

    const shown = quietFeed([
      entry("ann", 100),
      entry("ann", 12),
      entry("ann", 11),
      entry("bo", 10),
      entry("ann", 9, "title_changed"),
      entry("ann", 8),
    ]);

    expect(shown.map((e) => Math.round((Date.now() - e.timestamp.getTime()) / 60_000))).toEqual([
      8, 9, 10, 100,
    ]);
  });
});
