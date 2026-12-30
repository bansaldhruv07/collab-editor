import Delta from "quill-delta";
import { describe, expect, it } from "vitest";
import { fingerprint } from "../src/index.js";
import { Network, j, mulberry32, text } from "./helpers.js";

/**
 * Both clients edit "at the same time" from the same start. The network delivers client `first`'s edit
 * to the server before the other's, which decides who wins ties.
 */
function concurrent(start: Delta, a: Delta, b: Delta, first: 0 | 1 = 0): Network {
  const net = new Network(2, j(start));
  net.edit(0, j(a));
  net.edit(1, j(b));
  const order = first === 0 ? [0, 1] : [1, 0];
  for (const i of order) net.deliverToServer(i);
  net.drain(mulberry32(1));
  expect(net.disagreement()).toBe("");
  return net;
}

describe("intention preservation", () => {
  it("keeps both users' inserts at their intended spots (the audit's 'Hello' example)", () => {
    const start = new Delta().insert("Hello");
    const alice = new Delta().retain(5).insert(" Alice");
    const bob = new Delta().insert("Bob says: ");
    expect(text(concurrent(start, alice, bob, 0).server.content)).toBe("Bob says: Hello Alice");
    expect(text(concurrent(start, alice, bob, 1).server.content)).toBe("Bob says: Hello Alice");
  });

  it("orders two inserts at the very same position by who the server ordered first", () => {
    const start = new Delta().insert("ab");
    const x = new Delta().retain(1).insert("X");
    const y = new Delta().retain(1).insert("Y");
    expect(text(concurrent(start, x, y, 0).server.content)).toBe("aXYb");
    expect(text(concurrent(start, x, y, 1).server.content)).toBe("aYXb");
  });

  it("removes characters once when two users delete overlapping ranges", () => {
    const start = new Delta().insert("ABCDEF");
    const net = concurrent(start, new Delta().retain(1).delete(3), new Delta().retain(2).delete(3));
    expect(text(net.server.content)).toBe("AF"); // B,C,D and C,D,E removed together
  });

  it("keeps text typed inside a range another user deleted", () => {
    const start = new Delta().insert("ABCDEF");
    const net = concurrent(
      start,
      new Delta().retain(1).delete(3),
      new Delta().retain(2).insert("x"),
    );
    expect(text(net.server.content)).toBe("AxEF");
  });

  it("keeps formatting on its range when text is inserted inside it, without bolding the new text", () => {
    const start = new Delta().insert("Hello world");
    const bold = new Delta().retain(5, { bold: true });
    const insert = new Delta().retain(2).insert("XY");
    const net = concurrent(start, bold, insert);
    expect(net.server.content.ops).toEqual([
      { insert: "He", attributes: { bold: true } },
      { insert: "XY" },
      { insert: "llo", attributes: { bold: true } },
      { insert: " world" },
    ]);
  });

  it("settles conflicting formatting of one range identically everywhere (earlier-ordered wins)", () => {
    const start = new Delta().insert("abc");
    const net = concurrent(
      start,
      new Delta().retain(3, { bold: true }),
      new Delta().retain(3, { bold: null }),
    );
    expect(net.server.content.ops).toEqual([{ insert: "abc", attributes: { bold: true } }]);
    const [first, second] = net.clients;
    expect(fingerprint(first?.content ?? new Delta())).toBe(
      fingerprint(second?.content ?? new Delta()),
    );
  });

  it("does not lose a user's typing made while waiting for an acknowledgement", () => {
    const net = new Network(2, j(new Delta().insert("")));
    net.edit(0, j(new Delta().insert("a")));
    net.edit(0, j(new Delta().retain(1).insert("b")));
    net.edit(0, j(new Delta().retain(2).insert("c"))); // buffered while "a" is in flight
    net.edit(1, j(new Delta().insert("Z")));
    net.drain(mulberry32(3));
    expect(net.disagreement()).toBe("");
    expect(text(net.server.content).replace("Z", "")).toBe("abc");
  });
});
