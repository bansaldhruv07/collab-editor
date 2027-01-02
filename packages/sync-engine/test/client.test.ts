import Delta from "quill-delta";
import { describe, expect, it } from "vitest";
import { SyncClient, type ServerOp } from "../src/index.js";
import { j, text } from "./helpers.js";

const newClient = (content = "Hello") =>
  new SyncClient({ clientId: "me", revision: 0, content: j(new Delta().insert(content)) });
const serverOp = (revision: number, delta: Delta, clientId = "other", seq = 1): ServerOp => ({
  revision,
  clientId,
  seq,
  delta: j(delta),
});

describe("SyncClient state machine", () => {
  it("moves synced -> awaiting-ack -> awaiting-ack-with-buffer -> awaiting-ack -> synced", () => {
    const client = newClient();
    expect(client.state).toBe("synced");

    const first = client.edit(j(new Delta().retain(5).insert("!")));
    expect(first).toMatchObject({ clientId: "me", seq: 1, baseRevision: 0 });
    expect(client.state).toBe("awaiting-ack");

    expect(client.edit(j(new Delta().retain(6).insert("?")))).toBeNull();
    expect(client.edit(j(new Delta().retain(7).insert("?")))).toBeNull(); // merged into one buffer
    expect(client.state).toBe("awaiting-ack-with-buffer");
    expect(text(client.content)).toBe("Hello!??");

    const ack = client.receive(serverOp(1, new Delta().retain(5).insert("!"), "me", 1));
    expect(ack.kind).toBe("ack");
    if (ack.kind !== "ack") throw new Error("expected ack");
    expect(ack.send).toMatchObject({ seq: 2, baseRevision: 1 }); // the buffer becomes the next in-flight edit
    expect(client.state).toBe("awaiting-ack");

    client.receive(serverOp(2, new Delta().retain(6).insert("??"), "me", 2));
    expect(client.state).toBe("synced");
    expect(client.revision).toBe(2);
  });

  it("applies a remote edit directly when synced", () => {
    const client = newClient();
    const outcome = client.receive(serverOp(1, new Delta().insert("Oh, ")));
    expect(outcome).toEqual({ kind: "remote", remote: j(new Delta().insert("Oh, ")) });
    expect(text(client.content)).toBe("Oh, Hello");
    expect(client.revision).toBe(1);
  });

  it("shifts a remote edit past our own pending text so it lands in the right place", () => {
    const client = newClient();
    client.edit(j(new Delta().insert("AB"))); // we typed at the start
    const outcome = client.receive(serverOp(1, new Delta().retain(5).insert("!")));
    expect(outcome.kind).toBe("remote");
    if (outcome.kind !== "remote") throw new Error("expected remote");
    expect(outcome.remote).toEqual(j(new Delta().retain(7).insert("!"))); // 5 became 7 for the editor
    expect(text(client.content)).toBe("ABHello!");
  });

  it("ignores duplicates and reports a gap when revisions are skipped", () => {
    const client = newClient();
    client.receive(serverOp(1, new Delta().insert("x")));
    expect(client.receive(serverOp(1, new Delta().insert("x"))).kind).toBe("duplicate");
    expect(client.receive(serverOp(3, new Delta().insert("z")))).toEqual({
      kind: "gap",
      expected: 2,
    });
    expect(text(client.content)).toBe("xHello");
  });

  it("reports an error for an edit of ours that we never sent", () => {
    const client = newClient();
    expect(client.receive(serverOp(1, new Delta().insert("x"), "me", 9)).kind).toBe("error");
  });

  it("refuses local edits that do not fit the document", () => {
    const client = newClient();
    expect(() => client.edit(j(new Delta().retain(99).insert("x")))).toThrow(RangeError);
    expect(() => client.edit({ ops: [{ insert: "" }] })).toThrow(RangeError);
  });

  it("resend() repeats exactly what was first sent, even after remote edits arrived", () => {
    // Regression: resending the locally *adjusted* edit with the old baseRevision would make the
    // server transform it past the same remote edit twice.
    const client = newClient();
    const sent = client.edit(j(new Delta().retain(5).insert("!")));
    client.receive(serverOp(1, new Delta().insert("Oh, ")));
    expect(client.resend()).toEqual(sent);
  });

  it("recovers from a lost ack: our own edit arriving during catch-up acts as the ack", () => {
    const client = newClient();
    client.edit(j(new Delta().retain(5).insert("!")));
    const outcome = client.receive(serverOp(1, new Delta().retain(5).insert("!"), "me", 1));
    expect(outcome.kind).toBe("ack");
    expect(client.state).toBe("synced");
    expect(client.resend()).toBeNull();
  });
});

describe("the pending edit, as kept outside the client", () => {
  it("is the edit in flight, rewritten for what has arrived since, and counts what waits behind it", () => {
    const client = new SyncClient({
      clientId: "me",
      revision: 0,
      content: { ops: [{ insert: "ab\n" }] },
    });
    expect(client.pending).toBeNull();

    client.edit({ ops: [{ retain: 2 }, { insert: "X" }] });
    client.edit({ ops: [{ retain: 3 }, { insert: "Y" }] });
    client.receive({
      revision: 1,
      clientId: "them",
      seq: 1,
      delta: { ops: [{ insert: "0" }] },
    });

    expect(client.pending).toEqual({
      seq: 1,
      delta: { ops: [{ retain: 3 }, { insert: "X" }] },
      waiting: 1,
    });
  });
});
