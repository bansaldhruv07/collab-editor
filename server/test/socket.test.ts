import request from "supertest";
import type { Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HeadlessClient } from "./headlessClient.js";
import {
  bearer,
  createUser,
  Document,
  nextEvent,
  openSocket,
  sleep,
  startApp,
  type TestApp,
  type TestUser,
  versionsOf,
} from "./helpers.js";

interface Presence {
  userId: string;
  name: string;
  color: string;
  socketId: string;
}

// Characterization tests for the live-collaboration socket as it behaves today.
describe("collaboration socket", () => {
  let t: TestApp;
  let owner: TestUser;
  let friend: TestUser;
  let docId: string;
  const open: Socket[] = [];

  const connect = async (user: TestUser): Promise<Socket> => {
    const socket = openSocket(t.baseUrl, user.token);
    open.push(socket);
    await nextEvent(socket, "connect");
    return socket;
  };

  beforeAll(async () => {
    t = await startApp();
    [owner, friend] = await Promise.all([createUser("Owen"), createUser("Fran")]);
    const doc = await request(t.app)
      .post("/api/documents")
      .set(...bearer(owner))
      .send({ title: "Live" });
    docId = doc.body._id as string;
    await request(t.app)
      .post(`/api/documents/${docId}/collaborators`)
      .set(...bearer(owner))
      .send({ email: friend.email });
  });

  afterAll(async () => {
    open.forEach((s) => s.close());
    await t.stop();
  });

  it("rejects a connection with no token or a bad token", async () => {
    const anonymous = openSocket(t.baseUrl);
    open.push(anonymous);
    expect((await nextEvent<Error>(anonymous, "connect_error")).message).toBe(
      "Authentication required",
    );
    const forged = openSocket(t.baseUrl, "garbage");
    open.push(forged);
    expect((await nextEvent<Error>(forged, "connect_error")).message).toBe("Invalid token");
  });

  it("announces presence to everyone in the room, and again when someone leaves", async () => {
    const a = await connect(owner);
    const b = await connect(friend);
    a.emit("join-document", docId);
    await nextEvent(a, "presence-update");
    const seenByA = nextEvent<Presence[]>(a, "presence-update");
    b.emit("join-document", docId);
    const users = await seenByA;
    expect(users.map((u) => u.name).sort()).toEqual(["Fran", "Owen"]);
    expect(users[0]?.color).toMatch(/^#[0-9A-F]{6}$/i);

    const afterLeave = nextEvent<Presence[]>(a, "presence-update");
    b.emit("leave-document", docId);
    expect((await afterLeave).map((u) => u.name)).toEqual(["Owen"]);
  });

  it("relays cursors and typing to the other participants but not to the sender", async () => {
    const a = await connect(owner);
    const b = await connect(friend);
    a.emit("join-document", docId);
    b.emit("join-document", docId);
    await sleep(200);

    const echoed: unknown[] = [];
    a.on("cursor-update", (d: unknown) => echoed.push(d));
    const cursor = nextEvent<{ name: string; range: unknown }>(b, "cursor-update");
    a.emit("cursor-move", { documentId: docId, range: { index: 2, length: 0 } });
    expect(await cursor).toMatchObject({ name: "Owen", range: { index: 2, length: 0 } });

    const typing = nextEvent<{ name: string }>(b, "user-typing");
    a.emit("typing-start", { documentId: docId });
    expect((await typing).name).toBe("Owen");

    await sleep(200);
    expect(echoed).toHaveLength(0);
  });

  it("saves 2 seconds after the last edit, once, and tells the room", async () => {
    const a = new HeadlessClient(await connect(owner), docId, "a");
    const bSocket = await connect(friend);
    bSocket.emit("join-document", docId);
    await a.join();
    await sleep(200);

    const saved = nextEvent<{ savedBy: string }>(bSocket, "document-saved", 6000);
    a.edit({ ops: [{ insert: "draft 1 " }] });
    await sleep(500);
    a.edit({ ops: [{ insert: "draft 2 " }] });

    expect((await saved).savedBy).toBe("Owen");
    const stored = await Document.findById(docId);
    // Debounced: the first edit's save was superseded, so one save holds both edits and makes one version.
    expect(stored?.content).toContain("draft 2 draft 1 ");
    expect(await versionsOf(docId)).toHaveLength(1);
  });
});
