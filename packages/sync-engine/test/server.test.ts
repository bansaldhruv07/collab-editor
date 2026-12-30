import Delta from "quill-delta";
import { describe, expect, it } from "vitest";
import { ServerDocument, type ClientOp, type DeltaJSON } from "../src/index.js";
import { j, text } from "./helpers.js";

const op = (clientId: string, seq: number, baseRevision: number, delta: Delta): ClientOp => ({
  clientId,
  seq,
  baseRevision,
  delta: j(delta),
});
const hello = () => new ServerDocument({ content: j(new Delta().insert("Hello")) });

describe("ServerDocument.receive", () => {
  it("applies an edit and numbers it as the next revision", () => {
    const doc = hello();
    const result = doc.receive(op("a", 1, 0, new Delta().retain(5).insert("!")));
    expect(result.status).toBe("applied");
    expect(doc.revision).toBe(1);
    expect(text(doc.content)).toBe("Hello!");
  });

  it("transforms a late edit past edits it had not seen; the earlier-ordered insert wins a tie", () => {
    const doc = new ServerDocument({ content: j(new Delta().insert("ab")) });
    doc.receive(op("a", 1, 0, new Delta().retain(1).insert("X")));
    doc.receive(op("b", 1, 0, new Delta().retain(1).insert("Y"))); // same spot, based on revision 0
    expect(text(doc.content)).toBe("aXYb"); // X was ordered first, so it stays left
  });

  it("treats a repeated seq as a duplicate and does not apply it twice", () => {
    const doc = hello();
    const edit = op("a", 1, 0, new Delta().retain(5).insert("!"));
    doc.receive(edit);
    expect(doc.receive(edit)).toEqual({ status: "duplicate", revision: 1 });
    expect(text(doc.content)).toBe("Hello!");
    expect(doc.revision).toBe(1);
  });

  it("ignores an older seq as stale and rejects a skipped seq as a gap", () => {
    const doc = hello();
    doc.receive(op("a", 1, 0, new Delta().insert("1")));
    doc.receive(op("a", 2, 1, new Delta().insert("2")));
    expect(doc.receive(op("a", 1, 0, new Delta().insert("1"))).status).toBe("stale");
    expect(doc.receive(op("a", 4, 2, new Delta().insert("4")))).toEqual({
      status: "rejected",
      reason: "gap",
    });
    expect(doc.revision).toBe(2);
  });

  it("rejects an invalid or future base revision", () => {
    const doc = hello();
    const edit = new Delta().insert("x");
    expect(doc.receive(op("a", 1, 5, edit))).toEqual({
      status: "rejected",
      reason: "invalid-base",
    });
    expect(doc.receive(op("a", 1, -1, edit))).toEqual({
      status: "rejected",
      reason: "invalid-base",
    });
  });

  it("rejects edits that read past the end of the document", () => {
    const doc = hello();
    expect(doc.receive(op("a", 1, 0, new Delta().retain(6))).status).toBe("rejected");
    expect(doc.receive(op("a", 1, 0, new Delta().retain(3).delete(3)))).toEqual({
      status: "rejected",
      reason: "invalid-delta",
    });
    expect(text(doc.content)).toBe("Hello");
  });

  it("checks the edit against the document as it was at its base revision, not as it is now", () => {
    const doc = hello();
    doc.receive(op("a", 1, 0, new Delta().retain(5).insert(" world"))); // now 11 chars
    // Based on revision 0 (5 chars): retaining 8 was never valid for that client.
    expect(doc.receive(op("b", 1, 0, new Delta().retain(8).insert("!"))).status).toBe("rejected");
  });

  it("rejects malformed deltas and sequence numbers", () => {
    const doc = hello();
    const bad = {
      clientId: "a",
      seq: 1,
      baseRevision: 0,
      delta: { ops: [{ insert: "x", retain: 2 }] },
    };
    expect(doc.receive(bad)).toEqual({ status: "rejected", reason: "invalid-delta" });
    expect(doc.receive(op("a", 0, 0, new Delta().insert("x"))).status).toBe("rejected");
  });

  it("asks for a resync when the base revision has fallen out of the history window", () => {
    const doc = new ServerDocument({ historyLimit: 2 });
    for (let i = 1; i <= 4; i++) doc.receive(op("a", i, i - 1, new Delta().insert("x")));
    expect(doc.receive(op("b", 1, 0, new Delta().insert("y")))).toEqual({
      status: "rejected",
      reason: "resync-required",
    });
    expect(doc.receive(op("b", 1, 3, new Delta().insert("y"))).status).toBe("applied");
  });

  it("still gives an edit a revision when concurrent edits cancel it out", () => {
    const doc = new ServerDocument({ content: j(new Delta().insert("abcd")) });
    doc.receive(op("a", 1, 0, new Delta().delete(4)));
    const result = doc.receive(op("b", 1, 0, new Delta().delete(2)));
    expect(result.status).toBe("applied");
    expect(doc.revision).toBe(2);
    expect(text(doc.content)).toBe("");
  });

  it("forgets the oldest clients beyond the table limit (bounded memory)", () => {
    const doc = new ServerDocument({ clientTableLimit: 1 });
    const first = op("a", 1, 0, new Delta().insert("1"));
    doc.receive(first);
    doc.receive(op("b", 1, 1, new Delta().insert("2")));
    // "a" was forgotten, so a replay is no longer recognised. This is the documented trade-off.
    expect(doc.receive(first).status).toBe("applied");
  });
});

describe("ServerDocument.opsSince", () => {
  it("returns the edits after a revision, or null when that revision is no longer remembered", () => {
    const doc = new ServerDocument({ historyLimit: 2 });
    for (let i = 1; i <= 3; i++) doc.receive(op("a", i, i - 1, new Delta().insert("x")));
    expect(doc.opsSince(3)).toEqual([]);
    expect(doc.opsSince(1)?.map((o) => o.revision)).toEqual([2, 3]);
    expect(doc.opsSince(0)).toBeNull();
    expect(doc.opsSince(99)).toBeNull();
  });
});

describe("ServerDocument construction", () => {
  it("refuses a starting document that is not insert-only", () => {
    expect(() => new ServerDocument({ content: j(new Delta().retain(2)) })).toThrow(RangeError);
  });
});

describe("the size limit in bytes", () => {
  const image = (chars: number) => ({ ops: [{ insert: { image: "x".repeat(chars) } }] });
  const send = (server: ServerDocument, seq: number, delta: DeltaJSON) =>
    server.receive({ clientId: "a", seq, baseRevision: server.revision, delta });

  it("refuses an edit that would make the stored document too big, although it adds one character", () => {
    const server = new ServerDocument({ maxDocumentBytes: 2000 });
    expect(send(server, 1, image(900)).status).toBe("applied");
    expect(send(server, 2, image(900)).status).toBe("applied");
    expect(send(server, 3, image(900))).toEqual({ status: "rejected", reason: "too-large" });
    expect(server.content.length()).toBe(2);
  });

  it("always lets a full document shrink, and counts the room that frees", () => {
    const server = new ServerDocument({ maxDocumentBytes: 2000 });
    send(server, 1, image(900));
    send(server, 2, image(900));
    expect(send(server, 3, { ops: [{ delete: 1 }] }).status).toBe("applied");
    expect(send(server, 4, image(900)).status).toBe("applied");
  });
});
