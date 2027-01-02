// Two real Quill editors joined by the real sync engine, with delivery under the test's control. Edits made before
// `settle()` are concurrent, which is the case every format has to survive.
import Quill from "quill";
import { ServerDocument, SyncClient, fingerprintJSON, repairTables } from "@converge/sync-engine";
import "../editor/formats";
import "./layoutStubs";

export function twoEditors(initial = { ops: [{ insert: "\n" }] }) {
  const server = new ServerDocument({ content: initial });
  const users = ["a", "b"].map((name) => {
    const host = document.body.appendChild(document.createElement("div"));
    const quill = new Quill(host, { modules: { toolbar: false, table: true } });
    quill.setContents(initial, "silent");
    const client = new SyncClient({ clientId: name, revision: 0, content: initial });
    const user = { name, quill, client, outbox: [], inbox: [] };
    quill.on("text-change", (delta, old, source) => {
      if (source !== "user") return;
      const op = client.edit({ ops: delta.ops });
      if (op) user.outbox.push(op);
    });
    return user;
  });

  let repairs = 0;
  /** What the real server does after each edit (server/src/socket sync): mend any table the merge left uneven. */
  function mendTables() {
    const fix = repairTables(server.snapshot().content);
    if (!fix) return;
    repairs += 1;
    const op = { clientId: "server", seq: repairs, baseRevision: server.revision, delta: fix };
    const result = server.receive(op);
    if (result.status !== "applied") throw new Error(`repair: ${result.reason}`);
    for (const user of users) user.inbox.push(result.op);
  }

  /** Delivers everything until nobody is waiting for anything. `first` says whose edit reaches the server first. */
  function settle(first = "a") {
    const order = first === "a" ? users : [...users].reverse();
    while (users.some((user) => user.outbox.length || user.inbox.length)) {
      for (const user of order) {
        for (const op of user.outbox.splice(0)) {
          const result = server.receive(op);
          if (result.status !== "applied") throw new Error(`${user.name}: ${result.reason}`);
          for (const other of users) other.inbox.push(result.op);
          mendTables();
        }
      }
      for (const user of order) {
        for (const op of user.inbox.splice(0)) {
          const outcome = user.client.receive(op);
          if (outcome.kind === "remote") user.quill.updateContents(outcome.remote, "api");
          else if (outcome.kind === "ack") {
            if (outcome.send) user.outbox.push(outcome.send);
          } else throw new Error(`${user.name}: ${outcome.kind}`);
        }
      }
    }
  }

  /** What both screens show, having checked that they match each other and the server. */
  function agreed() {
    const saved = server.snapshot().content;
    for (const user of users) {
      const shown = { ops: user.quill.getContents().ops };
      // The same check the app makes after every remote edit (see services/syncSession.js)
      if (fingerprintJSON(shown) !== fingerprintJSON(saved)) {
        throw new Error(
          `${user.name} shows ${JSON.stringify(shown)}\nserver has ${JSON.stringify(saved)}`,
        );
      }
    }
    return users[0].quill.getContents().ops;
  }

  function destroy() {
    for (const user of users) user.quill.container.remove();
  }

  return { a: users[0].quill, b: users[1].quill, server, settle, agreed, destroy };
}
