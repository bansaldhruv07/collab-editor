import { describe, expect, it } from "vitest";
import {
  describeExpiry,
  hasPendingJoin,
  joinUrl,
  PENDING_JOIN_KEY,
  tokenFromHash,
} from "./shareLink";

const TOKEN = "A".repeat(43);

describe("share link URLs", () => {
  it("puts the secret after the #, where it is never sent to any server", () => {
    const url = joinUrl("https://converge.example", TOKEN);
    expect(url).toBe(`https://converge.example/join#${TOKEN}`);
    expect(new URL(url).search).toBe("");
    expect(new URL(url).pathname).toBe("/join");
  });

  it("reads the token back, and only if it has the exact shape", () => {
    expect(tokenFromHash(`#${TOKEN}`)).toBe(TOKEN);
    expect(tokenFromHash(TOKEN)).toBe(TOKEN);
    for (const bad of ["", "#", "#short", `#${TOKEN}x`, `#${"!".repeat(43)}`, undefined, null]) {
      expect(tokenFromHash(bad)).toBe("");
    }
  });
});

describe("describeExpiry", () => {
  const now = Date.parse("2026-01-01T00:00:00Z");
  const at = (hours) => new Date(now + hours * 3_600_000).toISOString();
  it("describes how long is left", () => {
    expect(describeExpiry(at(-1), now)).toBe("expired");
    expect(describeExpiry(at(0.5), now)).toBe("expires soon");
    expect(describeExpiry(at(1), now)).toBe("expires in 1 hour");
    expect(describeExpiry(at(5), now)).toBe("expires in 5 hours");
    expect(describeExpiry(at(24 * 7), now)).toBe("expires in 7 days");
  });
});

describe("pending join", () => {
  it("is only true while an invite waits for sign-in", () => {
    sessionStorage.removeItem(PENDING_JOIN_KEY);
    expect(hasPendingJoin()).toBe(false);
    sessionStorage.setItem(PENDING_JOIN_KEY, TOKEN);
    expect(hasPendingJoin()).toBe(true);
    sessionStorage.removeItem(PENDING_JOIN_KEY);
  });
});
