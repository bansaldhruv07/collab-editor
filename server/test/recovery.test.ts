import type { Socket } from "socket.io-client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HeadlessClient } from "./headlessClient.js";
import {
  bearer,
  createUser,
  expectNoEvent,
  nextEvent,
  openSocket,
  startApp,
  type TestApp,
  type TestUser,
} from "./helpers.js";

interface Recovered {
  clientId: string;
  seq: number | null;
}

describe("knowing what is saved, and what a lost tab had sent", () => {
  let t: TestApp;
  let owner: TestUser;
  let editor: TestUser;
  let viewer: TestUser;
  const open: Socket[] = [];

  const connect = async (user: TestUser): Promise<Socket> => {
    const socket = openSocket(t.baseUrl, user.token);
    open.push(socket);
    await nextEvent(socket, "connect");
    return socket;
  };
  const makeDoc = async (): Promise<string> => {
    const res = await request(t.app)
      .post("/api/documents")
      .set(...bearer(owner))
      .send({ title: "Recovery" });
    const id = res.body._id as string;
    for (const [user, role] of [
      [editor, "editor"],
      [viewer, "viewer"],
    ] as const) {
      await request(t.app)
        .post(`/api/documents/${id}/collaborators`)
        .set(...bearer(owner))
        .send({ email: user.email, role });
    }
    return id;
  };
  const join = async (user: TestUser, documentId: string, name: string) => {
    const client = new HeadlessClient(await connect(user), documentId, name);
    await client.join();
    return client;
  };
  const ask = (client: HeadlessClient, clientId: string) => {
    const reply = nextEvent<Recovered>(client.socket, "sync:recover");
    client.socket.emit("sync:recover", {
      documentId: client.documentId,
      sessionId: client.sessionId,
      clientId,
    });
    return reply;
  };
  const typeAt = (client: HeadlessClient, position: number, text: string) => {
    client.edit({
      ops: position === 0 ? [{ insert: text }] : [{ retain: position }, { insert: text }],
    });
  };

  beforeAll(async () => {
    t = await startApp();
    [owner, editor, viewer] = await Promise.all([
      createUser("Rhea"),
      createUser("Eli"),
      createUser("Vera"),
    ]);
  });
  afterAll(async () => {
    open.forEach((socket) => socket.close());
    await t.stop();
  });

  it("reports when edits have reached the database", async () => {
    const client = await join(owner, await makeDoc(), "saver");
    const saved = nextEvent<{ revision: number; sessionId: string }>(client.socket, "sync:saved");
    typeAt(client, 0, "kept ");
    expect(await saved).toMatchObject({ revision: 1, sessionId: client.sessionId });

    const again = await connect(owner);
    const state = nextEvent<{ savedRevision: number }>(again, "sync:state");
    again.emit("join-document", client.documentId);
    expect((await state).savedRevision).toBe(1);
  });

  it("says how much of a tab's work arrived, and then takes no more from it", async () => {
    const id = await makeDoc();
    const gone = await join(editor, id, "gone");
    typeAt(gone, 0, "one ");
    await gone.waitUntilSynced();
    typeAt(gone, 4, "two ");
    await gone.waitUntilSynced();

    const back = await join(editor, id, "back");
    expect(await ask(back, "~gone-1")).toMatchObject({ clientId: "~gone-1", seq: 2 });

    // A message from the old tab that was still on its way would add its text a second time.
    typeAt(gone, 8, "late ");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(gone.rejections).toContain("forbidden-client");
    expect((await join(owner, id, "reader")).text()).toBe("one two \n");
  });

  it("knows nothing of an id it never saw", async () => {
    const client = await join(owner, await makeDoc(), "fresh");
    expect((await ask(client, "never-used")).seq).toBe(0);
  });

  it("neither tells nor retires another person's id", async () => {
    const id = await makeDoc();
    const mine = await join(editor, id, "mine");
    typeAt(mine, 0, "a");
    await mine.waitUntilSynced();

    const other = await join(owner, id, "other");
    expect((await ask(other, "~mine-1")).seq).toBeNull();
    typeAt(mine, 1, "b");
    await mine.waitUntilSynced();
    expect(mine.rejections).toEqual([]);
  });

  it("gives a viewer no answer, and their retry does nothing", async () => {
    const id = await makeDoc();
    const client = await join(viewer, id, "viewer");
    client.socket.emit("sync:recover", {
      documentId: id,
      sessionId: client.sessionId,
      clientId: "x",
    });
    client.socket.emit("sync:flush", { documentId: id });
    await expectNoEvent(client.socket, "sync:recover");
  });

  it("does not show the remembered ids to anyone", async () => {
    const id = await makeDoc();
    const client = await join(owner, id, "private");
    typeAt(client, 0, "text");
    await client.waitUntilSynced();
    client.socket.emit("leave-document", id); // saves now
    await new Promise((resolve) => setTimeout(resolve, 300));

    const res = await request(t.app)
      .get(`/api/documents/${id}`)
      .set(...bearer(viewer));
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain("appliedSeqs");
    expect(JSON.stringify(res.body)).not.toContain("~private-1");
  });
});
