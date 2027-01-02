import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { createServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { io as connectSocket, type Socket } from "socket.io-client";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { HeadlessClient } from "./headlessClient.js";
import { createUser, Document, nextEvent, sleep, type TestUser } from "./helpers.js";

const requireJs = createRequire(__filename);
const serverDir = join(__dirname, "..");

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => {
        resolve(port);
      });
    });
  });

interface RunningServer {
  url: string;
  child: ChildProcess;
}

/** Runs the real server as its own process, against this test's throwaway database. */
async function startServer(): Promise<RunningServer> {
  const port = await freePort();
  const child = spawn(
    process.execPath,
    ["-r", requireJs.resolve("tsx/cjs"), join(serverDir, "index.js")],
    {
      cwd: serverDir,
      env: { ...process.env, PORT: String(port), NODE_ENV: "test" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  const deadline = Date.now() + 75_000; // a cold start is slow when the whole suite is running at once
  while (!(output.includes("Server running") && output.includes("MongoDB Connected"))) {
    if (child.exitCode !== null) throw new Error(`server exited early:\n${output}`);
    if (Date.now() > deadline) throw new Error(`server did not start:\n${output}`);
    await sleep(100);
  }
  return { url: `http://127.0.0.1:${String(port)}`, child };
}

const killHard = async (server: RunningServer): Promise<void> => {
  // No chance to save anything or run a shutdown handler: this is what a power cut or an out-of-memory kill looks like.
  server.child.kill("SIGKILL");
  while (server.child.exitCode === null && server.child.signalCode === null) await sleep(50);
};

describe("a server that is killed without warning", () => {
  let owner: TestUser;
  const running: RunningServer[] = [];
  const sockets: Socket[] = [];

  beforeAll(async () => {
    await mongoose.connect(process.env.MONGODB_URI ?? "");
    owner = await createUser("Crash");
  });
  afterEach(() => {
    sockets.splice(0).forEach((s) => s.close());
  });
  afterAll(async () => {
    await Promise.all(running.map(killHard));
    await mongoose.disconnect();
  });

  const launch = async (): Promise<RunningServer> => {
    const server = await startServer();
    running.push(server);
    return server;
  };
  const join_ = async (server: RunningServer, documentId: string, name: string) => {
    const socket = connectSocket(server.url, {
      auth: { token: owner.token },
      transports: ["websocket"],
      reconnection: false,
    });
    sockets.push(socket);
    await nextEvent(socket, "connect", 10_000);
    const client = new HeadlessClient(socket, documentId, name);
    await client.join();
    return client;
  };
  const makeDoc = async (): Promise<string> => {
    const created = await Document.create({ title: "Crash", owner: owner.id });
    return String(created._id);
  };

  it("loses nothing that was acknowledged more than a moment ago", async () => {
    const id = await makeDoc();
    const first = await launch();
    const alice = await join_(first, id, "alice");
    alice.edit({ ops: [{ insert: "written before the crash. " }] });
    await alice.waitUntilSynced();
    alice.edit({ ops: [{ retain: 26 }, { insert: "and this too." }] });
    await alice.waitUntilSynced();
    await sleep(700); // longer than the log's flush interval, much shorter than the 2 s snapshot delay

    // The snapshot has not been written yet: only the operation log has these edits.
    expect((await Document.findById(id))?.content ?? "").not.toContain("written before");
    await killHard(first);

    const second = await launch();
    const reader = await join_(second, id, "reader");
    expect(reader.text()).toContain("written before the crash. and this too.");
  }, 180_000);

  it("keeps working after recovery: new edits are logged and survive a second crash", async () => {
    const id = await makeDoc();
    const first = await launch();
    const a = await join_(first, id, "a");
    a.edit({ ops: [{ insert: "one " }] });
    await a.waitUntilSynced();
    await sleep(700);
    await killHard(first);

    const second = await launch();
    const b = await join_(second, id, "b");
    b.edit({ ops: [{ retain: 4 }, { insert: "two " }] });
    await b.waitUntilSynced();
    await sleep(700);
    await killHard(second);

    const third = await launch();
    const c = await join_(third, id, "c");
    expect(c.text()).toContain("one two ");
  }, 300_000);

  it("still knows after a crash what a tab had sent, from the log and from the saved copy", async () => {
    const ask = async (client: HeadlessClient): Promise<number | null> => {
      const reply = nextEvent<{ seq: number | null }>(client.socket, "sync:recover", 10_000);
      client.socket.emit("sync:recover", {
        documentId: client.documentId,
        sessionId: client.sessionId,
        clientId: "~lost-1",
      });
      return (await reply).seq;
    };
    const id = await makeDoc();
    const first = await launch();
    const lost = await join_(first, id, "lost");
    lost.edit({ ops: [{ insert: "a" }] });
    await lost.waitUntilSynced();
    lost.edit({ ops: [{ insert: "b" }] });
    await lost.waitUntilSynced();
    await sleep(700); // in the log, not yet in the document
    await killHard(first);

    const second = await launch();
    expect(await ask(await join_(second, id, "one"))).toBe(2);
    await sleep(3000); // the recovered edits are saved into the document only when something else is typed
    const typist = await join_(second, id, "typist");
    typist.edit({ ops: [{ insert: "c" }] });
    await typist.waitUntilSynced();
    await sleep(3000); // now the snapshot is written and the log emptied
    await killHard(second);

    const third = await launch();
    expect(await ask(await join_(third, id, "two"))).toBe(2);
  }, 300_000);

  it("a signed token for a user the database no longer has is simply refused (sanity check of the harness)", async () => {
    const server = await launch();
    const socket = connectSocket(server.url, {
      auth: { token: jwt.sign({ id: "000000000000000000000000" }, process.env.JWT_SECRET ?? "") },
      transports: ["websocket"],
      reconnection: false,
    });
    sockets.push(socket);
    const error = await nextEvent<Error>(socket, "connect_error", 10_000);
    expect(error.message).toBeTruthy();
  }, 60_000);
});
