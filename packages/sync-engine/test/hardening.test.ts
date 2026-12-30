import Delta from "quill-delta";
import { describe, expect, it } from "vitest";
import {
  ServerDocument,
  SyncClient,
  applyDeltas,
  isValidDelta,
  isValidDocument,
  type ClientOp,
} from "../src/index.js";
import { j, text } from "./helpers.js";

// Regression tests for the findings of the independent review of M2.

const op = (clientId: string, seq: number, baseRevision: number, delta: Delta): ClientOp => ({
  clientId,
  seq,
  baseRevision,
  delta: j(delta),
});
const start = (s: string) => new ServerDocument({ content: j(new Delta().insert(s)) });

describe("hostile input is rejected, never applied", () => {
  it("rejects attribute keys that could change an object's prototype", () => {
    // JSON.parse creates a real own key named __proto__, which plain object literals cannot.
    const evil = JSON.parse('{"__proto__": {"polluted": 1}}') as Record<string, unknown>;
    expect(isValidDelta({ ops: [{ insert: "X", attributes: evil }] })).toBe(false);
    for (const key of ["constructor", "prototype"]) {
      expect(isValidDelta({ ops: [{ insert: "X", attributes: { [key]: 1 } }] })).toBe(false);
    }
  });

  it("rejects attribute values that are not simple JSON values", () => {
    expect(isValidDelta({ ops: [{ insert: "X", attributes: { a: { nested: 1 } } }] })).toBe(false);
    expect(isValidDelta({ ops: [{ insert: "X", attributes: { a: Number.NaN } }] })).toBe(false);
    expect(isValidDelta({ ops: [{ insert: "X", attributes: { bold: true, color: null } }] })).toBe(
      true,
    );
  });

  it("limits embed depth, op count and text length so one message cannot exhaust the server", () => {
    let deep: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 3000; i++) deep = { next: deep };
    expect(isValidDelta({ ops: [{ insert: deep }] })).toBe(false);
    expect(isValidDelta({ ops: Array.from({ length: 10_001 }, () => ({ insert: "a" })) })).toBe(
      false,
    );
    expect(isValidDelta({ ops: [{ insert: "a".repeat(1_000_001) }] })).toBe(false);
    expect(isValidDelta({ ops: [{ insert: { image: "https://x/y.png" } }] })).toBe(true);
  });

  it("rejects non-integer, unsafe, and attribute-carrying delete/retain steps", () => {
    expect(isValidDelta({ ops: [{ retain: 1.5 }] })).toBe(false);
    expect(isValidDelta({ ops: [{ retain: 2 ** 53 }] })).toBe(false);
    expect(isValidDelta({ ops: [{ delete: 2, attributes: { bold: true } }] })).toBe(false);
  });

  it("counts an embed as one character when checking that an edit fits", () => {
    const doc = new ServerDocument({ content: j(new Delta().insert("ab").insert({ image: "x" })) }); // length 3
    expect(doc.receive(op("a", 1, 0, new Delta().retain(4))).status).toBe("rejected");
    expect(doc.receive(op("a", 1, 0, new Delta().retain(3).insert("!"))).status).toBe("applied");
  });
});

describe("length bookkeeping for concurrent embeds", () => {
  it("measures an edit against the document as it was at its base revision, even after an embed was inserted", () => {
    const doc = start("ab"); // 2 characters at revision 0
    doc.receive(op("a", 1, 0, new Delta().retain(2).insert({ image: "x.png" }))); // now 3 characters
    // "b" edits from revision 0, where only 2 characters existed, so retaining 3 was never valid.
    const result = doc.receive(op("b", 1, 0, new Delta().retain(3).insert("!")));
    expect(result).toEqual({ status: "rejected", reason: "invalid-delta" });
  });
});

describe("ServerDocument never throws on malformed messages", () => {
  const cases: [string, unknown][] = [
    ["null", null],
    ["a string", "hello"],
    ["missing fields", {}],
    ["object clientId", { clientId: {}, seq: 1, baseRevision: 0, delta: { ops: [] } }],
    ["empty clientId", { clientId: "", seq: 1, baseRevision: 0, delta: { ops: [] } }],
    [
      "unsafe seq",
      { clientId: "a", seq: 2 ** 53, baseRevision: 0, delta: { ops: [{ insert: "x" }] } },
    ],
    [
      "NaN base",
      { clientId: "a", seq: 1, baseRevision: Number.NaN, delta: { ops: [{ insert: "x" }] } },
    ],
  ];
  it.each(cases)("returns a rejection for %s", (_name, input) => {
    const doc = start("abc");
    expect(doc.receive(input)).toMatchObject({ status: "rejected" });
    expect(text(doc.content)).toBe("abc");
    expect(doc.revision).toBe(0);
  });

  it("refuses nonsensical configuration", () => {
    expect(() => new ServerDocument({ historyLimit: -1 })).toThrow(RangeError);
    expect(() => new ServerDocument({ historyLimit: Number.NaN })).toThrow(RangeError);
    expect(() => new ServerDocument({ clientTableLimit: 0 })).toThrow(RangeError);
    expect(() => new ServerDocument({ revision: -3 })).toThrow(RangeError);
  });
});

describe("history window boundaries", () => {
  it("accepts a base revision exactly at the oldest remembered state, rejects one older", () => {
    const doc = new ServerDocument({ historyLimit: 2 });
    for (let i = 1; i <= 5; i++) doc.receive(op("a", i, i - 1, new Delta().insert("x"))); // remembers revisions 4 and 5
    expect(doc.opsSince(2)).toBeNull();
    expect(doc.opsSince(3)?.map((o) => o.revision)).toEqual([4, 5]);
    expect(doc.receive(op("c2", 1, 2, new Delta().insert("y")))).toMatchObject({
      reason: "resync-required",
    });
    expect(doc.receive(op("c3", 1, 3, new Delta().insert("y")))).toMatchObject({
      status: "applied",
    });
  });

  it("forgets the least recently ACTIVE client first (recency, not first-seen)", () => {
    const doc = new ServerDocument({ clientTableLimit: 2 });
    doc.receive(op("a", 1, 0, new Delta().insert("1")));
    doc.receive(op("b", 1, 1, new Delta().insert("2")));
    doc.receive(op("a", 2, 2, new Delta().insert("3"))); // "a" is now more recent than "b"
    doc.receive(op("c", 1, 3, new Delta().insert("4"))); // evicts "b", not "a"
    expect(doc.receive(op("a", 2, 2, new Delta().insert("3"))).status).toBe("duplicate");
    expect(doc.receive(op("b", 1, 1, new Delta().insert("2"))).status).toBe("applied"); // forgotten, replay accepted
  });
});

describe("aliasing: callers cannot change the engine's state afterwards", () => {
  it("copies edits on the way in and out of the client", () => {
    const client = new SyncClient({
      clientId: "me",
      revision: 0,
      content: j(new Delta().insert("Hi")),
    });
    const edit = j(new Delta().retain(2).insert("!"));
    const sent = client.edit(edit);
    (edit.ops[1] as { insert: string }).insert = "HACKED";
    expect(text(client.content)).toBe("Hi!");
    (sent?.delta.ops[1] as { insert: string }).insert = "HACKED";
    expect(client.resend()?.delta.ops[1]).toEqual({ insert: "!" });
  });

  it("hands out copies: changing a returned edit cannot change the server's history", () => {
    const doc = start("ab");
    const result = doc.receive(op("a", 1, 0, new Delta().retain(1).insert("X")));
    if (result.status !== "applied") throw new Error("setup failed");
    (result.op.delta.ops[1] as { insert: string }).insert = "HACKED";
    const replayed = doc.opsSince(0);
    expect(replayed?.[0]?.delta.ops[1]).toEqual({ insert: "X" });
    (replayed?.[0]?.delta.ops[1] as { insert: string }).insert = "HACKED AGAIN";
    expect(doc.opsSince(0)?.[0]?.delta.ops[1]).toEqual({ insert: "X" });
  });

  it("copies edits the server stores", () => {
    const doc = start("ab");
    const incoming = op("a", 1, 0, new Delta().retain(1).insert("X"));
    doc.receive(incoming);
    (incoming.delta.ops[1] as { insert: string }).insert = "HACKED";
    expect(doc.opsSince(0)?.[0]?.delta.ops[1]).toEqual({ insert: "X" });
  });
});

describe("SyncClient edge cases", () => {
  it("ignores an empty edit instead of spending a revision on it", () => {
    const client = new SyncClient({
      clientId: "me",
      revision: 0,
      content: j(new Delta().insert("Hi")),
    });
    expect(client.edit({ ops: [] })).toBeNull();
    expect(client.state).toBe("synced");
  });

  it("refuses a remote edit that does not fit our document, leaving state untouched", () => {
    const client = new SyncClient({
      clientId: "me",
      revision: 0,
      content: j(new Delta().insert("Hi")),
    });
    client.edit(j(new Delta().insert("A")));
    const bad = {
      revision: 1,
      clientId: "other",
      seq: 1,
      delta: j(new Delta().retain(100).insert("x")),
    };
    expect(client.receive(bad).kind).toBe("error");
    expect(client.revision).toBe(0);
    expect(text(client.content)).toBe("AHi");
  });
});

describe("rebase: a client that fell behind the server's history window recovers", () => {
  // Review repro: our edit is delayed, others edit past the window, we catch up fully. Resending the
  // original (base 0) is refused forever; rebasing resends the adjusted edit at the current revision.
  it("rebases onto the current revision and is then accepted exactly once", () => {
    const server = new ServerDocument({ content: j(new Delta().insert("ab")), historyLimit: 2 });
    const me = new SyncClient({
      clientId: "me",
      revision: 0,
      content: j(new Delta().insert("ab")),
    });
    const original = me.edit(j(new Delta().retain(1).insert("M")));
    if (!original) throw new Error("expected an edit to send");

    for (let i = 1; i <= 4; i++) {
      const applied = server.receive(op("other", i, i - 1, new Delta().insert("o")));
      if (applied.status !== "applied") throw new Error("setup failed");
      me.receive(applied.op); // the client keeps up with everyone else's edits
    }
    expect(server.receive(original)).toMatchObject({ reason: "resync-required" });

    const rebased = me.rebase();
    expect(rebased).toMatchObject({ seq: original.seq, baseRevision: 4 });
    const result = server.receive(rebased ?? original);
    expect(result.status).toBe("applied");
    if (result.status === "applied") me.receive(result.op);
    expect(me.state).toBe("synced");
    expect(text(me.content)).toBe(text(server.content));
    expect(server.receive(original).status).toBe("duplicate"); // a late copy of the original changes nothing
  });

  it("returns null when there is nothing in flight", () => {
    const me = new SyncClient({
      clientId: "me",
      revision: 0,
      content: j(new Delta().insert("ab")),
    });
    expect(me.rebase()).toBeNull();
  });
});

describe("the whole document has a size limit (M3 review finding 9)", () => {
  const small = (maxDocumentLength: number) =>
    new ServerDocument({
      content: j(new Delta().insert("abc\n")),
      maxDocumentLength,
    });

  it("rejects an edit that would grow the document past the limit, and leaves the document unchanged", () => {
    const doc = small(10);
    const before = doc.snapshot();
    const result = doc.receive(op("a", 1, 0, new Delta().retain(3).insert("0123456789")));
    expect(result).toEqual({ status: "rejected", reason: "too-large" });
    expect(doc.snapshot()).toEqual(before);
  });

  it("counts growth from edits that were concurrent, not just this one", () => {
    const doc = small(12);
    // Two clients each add 5 characters to a 4-character document: the first fits (9), the second would make 14.
    expect(doc.receive(op("a", 1, 0, new Delta().retain(3).insert("AAAAA"))).status).toBe(
      "applied",
    );
    expect(doc.receive(op("b", 1, 0, new Delta().retain(3).insert("BBBBB")))).toEqual({
      status: "rejected",
      reason: "too-large",
    });
  });

  it("allows edits that do not grow the document when it is full, and refuses the first that does", () => {
    const doc = new ServerDocument({
      content: j(new Delta().insert(`${"x".repeat(9)}\n`)),
      maxDocumentLength: 10,
    });
    expect(doc.receive(op("a", 1, 0, new Delta().retain(2).delete(3))).status).toBe("applied"); // shrinks to 7
    expect(doc.receive(op("a", 2, 1, new Delta().retain(1).insert("yy"))).status).toBe("applied"); // 9
    expect(doc.receive(op("a", 3, 2, new Delta().retain(1).insert("zz")))).toEqual({
      status: "rejected",
      reason: "too-large",
    });
  });
});

describe("a large but ordinary document can be opened (M3 review finding 9)", () => {
  // 6,000 list items = 12,000 runs, more than the 10,000 allowed in one EDIT; and one 1.2-million-character run.
  const manyRuns = {
    ops: Array.from({ length: 6000 }, (_, i) => [
      { insert: `item ${String(i)}` },
      { insert: "\n", attributes: { list: "bullet" } },
    ]).flat(),
  };
  const longRun = { ops: [{ insert: "x".repeat(1_200_000) + "\n" }] };

  it("is valid as a document, but the same content would be refused as a single edit", () => {
    for (const doc of [manyRuns, longRun]) {
      expect(isValidDocument(doc)).toBe(true);
      expect(isValidDelta(doc)).toBe(false);
    }
  });

  it("loads into the server and the client without error", () => {
    for (const doc of [manyRuns, longRun]) {
      expect(() => new ServerDocument({ content: doc })).not.toThrow();
      expect(() => new SyncClient({ clientId: "c", revision: 0, content: doc })).not.toThrow();
    }
  });
});

describe("applyDeltas replays accepted edits onto a snapshot", () => {
  it("gives the same document the server held, edit by edit", () => {
    const doc = start("hello\n");
    const snapshot = doc.snapshot();
    const accepted = [
      doc.receive(op("a", 1, 0, new Delta().retain(5).insert(" world"))),
      doc.receive(op("b", 1, 0, new Delta().insert("Oh, "))), // concurrent: gets transformed
      doc.receive(op("a", 2, 1, new Delta().retain(1).delete(2))),
    ].map((r) => (r.status === "applied" ? r.op.delta : { ops: [] }));
    expect(applyDeltas(snapshot.content, accepted)).toEqual(doc.snapshot().content);
  });

  it("refuses a log that does not fit the snapshot instead of returning a damaged document", () => {
    expect(() =>
      applyDeltas({ ops: [{ insert: "ab\n" }] }, [{ ops: [{ retain: 50 }, { delete: 1 }] }]),
    ).toThrow();
  });
});
