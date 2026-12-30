import request from "supertest";
import type { Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  bearer,
  createUser,
  nextEvent,
  openSocket,
  sleep,
  startApp,
  type TestApp,
  type TestUser,
} from "./helpers.js";

// Transport limits: how much one connection may send, and how fast.
describe("transport limits", () => {
  let t: TestApp;
  let owner: TestUser;
  let docId: string;
  const open: Socket[] = [];

  const connect = async (): Promise<Socket> => {
    const socket = openSocket(t.baseUrl, owner.token);
    open.push(socket);
    await nextEvent(socket, "connect");
    return socket;
  };
  const joined = async (): Promise<Socket> => {
    const socket = await connect();
    const ready = nextEvent(socket, "sync:state");
    socket.emit("join-document", docId);
    await ready;
    return socket;
  };

  beforeAll(async () => {
    t = await startApp();
    owner = await createUser("Owen");
    const doc = await request(t.app)
      .post("/api/documents")
      .set(...bearer(owner))
      .send({ title: "Limits" });
    docId = doc.body._id as string;
  });
  afterAll(async () => {
    open.forEach((s) => s.close());
    await t.stop();
  });

  it("warns, then disconnects, a client that floods events far faster than any person could type", async () => {
    const socket = await joined();
    const warning = nextEvent(socket, "rate-limited");
    const dropped = nextEvent(socket, "disconnect", 5000);
    for (let i = 0; i < 2000; i++) {
      socket.emit("cursor-move", { documentId: docId, range: { index: 0, length: 0 } });
    }
    await warning;
    expect(await dropped).toBeDefined();
  });

  it("lets a normal burst of typing-speed events through untouched", async () => {
    const socket = await joined();
    let warned = false;
    socket.on("rate-limited", () => {
      warned = true;
    });
    for (let i = 0; i < 60; i++) {
      socket.emit("cursor-move", { documentId: docId, range: { index: i, length: 0 } });
      await sleep(15); // about 65 events per second, a very fast human plus cursor moves
    }
    expect(warned).toBe(false);
    expect(socket.connected).toBe(true);
  });

  it("does not let one flooding client affect another client's limit", async () => {
    const flooder = await joined();
    const calm = await joined();
    for (let i = 0; i < 1500; i++) {
      flooder.emit("cursor-move", { documentId: docId, range: { index: 0, length: 0 } });
    }
    await sleep(200);
    let warned = false;
    calm.on("rate-limited", () => {
      warned = true;
    });
    calm.emit("cursor-move", { documentId: docId, range: { index: 1, length: 0 } });
    await sleep(100);
    expect(warned).toBe(false);
    expect(calm.connected).toBe(true);
  });

  it("drops the connection of a client that sends a message over the size limit", async () => {
    const socket = await joined();
    const dropped = nextEvent(socket, "disconnect", 5000);
    socket.emit("sync:html", {
      documentId: docId,
      sessionId: "s",
      revision: 0,
      html: "x".repeat(1_200_000),
    });
    expect(await dropped).toBeDefined();
  });
});
