import { findTables } from "@converge/sync-engine";
import type { Socket } from "socket.io-client";
import request from "supertest";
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
} from "./helpers.js";

/** The number of cells in each row of each table. */
const shape = (content: { ops: unknown[] }): number[][] =>
  findTables(content as Parameters<typeof findTables>[0]).map((table) =>
    table.rows.map((row) => row.cells.length),
  );

describe("tables on the server", () => {
  let t: TestApp;
  let owner: TestUser;
  let docId: string;
  const open: Socket[] = [];

  const join = async (name: string): Promise<HeadlessClient> => {
    const socket = openSocket(t.baseUrl, owner.token);
    open.push(socket);
    await nextEvent(socket, "connect");
    const client = new HeadlessClient(socket, docId, name);
    await client.join();
    return client;
  };

  beforeAll(async () => {
    t = await startApp();
    owner = await createUser("Tabitha");
    const created = await request(t.app)
      .post("/api/documents")
      .set(...bearer(owner))
      .send({ title: "Table" });
    docId = created.body._id as string;
    const cell = (text: string, row: string) => [
      { insert: text },
      { insert: "\n", attributes: { table: row } },
    ];
    await request(t.app)
      .put(`/api/documents/${docId}/content`)
      .set(...bearer(owner))
      .send({
        content: JSON.stringify({
          ops: [
            ...cell("a", "row-one"),
            ...cell("b", "row-one"),
            ...cell("c", "row-two"),
            ...cell("d", "row-two"),
            { insert: "end\n" },
          ],
        }),
      });
  });
  afterAll(async () => {
    open.forEach((socket) => socket.close());
    await t.stop();
  });

  it("fills in the cells that a column and a row added at once leave missing", async () => {
    const first = await join("first");
    const second = await join("second");
    // Without waiting for each other: a third column, and a third row still two cells wide.
    first.edit({
      ops: [
        { retain: 4 },
        { insert: "\n", attributes: { table: "row-one" } },
        { retain: 4 },
        { insert: "\n", attributes: { table: "row-two" } },
      ],
    });
    second.edit({ ops: [{ retain: 8 }, { insert: "\n\n", attributes: { table: "row-new" } }] });
    await first.waitUntilSynced();
    await second.waitUntilSynced();
    await sleep(300);

    expect(shape(first.content)).toEqual([[3, 3, 3]]);
    expect(second.content).toEqual(first.content);
    expect((await join("fresh")).content).toEqual(first.content);

    // And it is what gets saved.
    await expect
      .poll(
        async () => {
          const saved = (await Document.findById(docId)) as unknown as { content: string };
          return shape(JSON.parse(saved.content) as { ops: unknown[] });
        },
        { timeout: 8000 },
      )
      .toEqual([[3, 3, 3]]);
  });
});
