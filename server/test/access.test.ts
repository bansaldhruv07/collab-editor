import { describe, expect, it } from "vitest";
import { loadServerModule } from "./helpers.js";

type Role = "owner" | "editor" | "viewer";
type Action = "read" | "edit" | "restore" | "rename" | "share" | "delete" | "audit";
interface AccessModule {
  roleFor(doc: object, userId: string): Role | null;
  can(role: Role | null, action: Action): boolean;
  strongerRole(a: Role | null, b: Role | null): Role | null;
}
interface Terms {
  role: string;
  expiresInHours: number;
  maxUses: number | null;
}
interface LinksModule {
  newToken(): string;
  hashToken(token: string): string;
  looksLikeToken(value: unknown): boolean;
  parseLinkTerms(body: unknown): Terms | { error: string };
  linkProblem(
    link: { expiresAt: Date; revokedAt: Date | null; maxUses: number | null; uses: number },
    now: Date,
  ): string | null;
}
const access = loadServerModule("../src/access") as AccessModule;
const links = loadServerModule("../src/shareLinks") as LinksModule;

describe("roles", () => {
  const doc = { owner: "o", collaborators: ["e"], viewers: ["v"], deleted: false };

  it("maps a person to one role", () => {
    expect(access.roleFor(doc, "o")).toBe("owner");
    expect(access.roleFor(doc, "e")).toBe("editor");
    expect(access.roleFor(doc, "v")).toBe("viewer");
    expect(access.roleFor(doc, "x")).toBeNull();
  });

  it("treats a document written before roles existed (no viewers list) as having no viewers", () => {
    expect(access.roleFor({ owner: "o", collaborators: [] }, "v")).toBeNull();
  });

  it("gives the stronger role if someone is somehow listed twice", () => {
    expect(access.roleFor({ owner: "o", collaborators: ["o"], viewers: ["o"] }, "o")).toBe("owner");
    expect(access.roleFor({ owner: "o", collaborators: ["x"], viewers: ["x"] }, "x")).toBe(
      "editor",
    );
  });

  // The whole permission table, spelled out so changing it is a visible, deliberate edit.
  it("allows exactly these actions", () => {
    const table: Record<Role, Action[]> = {
      owner: ["read", "edit", "restore", "rename", "share", "delete", "audit"],
      editor: ["read", "edit"],
      viewer: ["read"],
    };
    const all: Action[] = ["read", "edit", "restore", "rename", "share", "delete", "audit"];
    for (const role of Object.keys(table) as Role[]) {
      expect(
        all.filter((action) => access.can(role, action)),
        role,
      ).toEqual(table[role]);
    }
    for (const action of all) expect(access.can(null, action)).toBe(false);
  });

  it("picks the stronger role", () => {
    expect(access.strongerRole("viewer", "editor")).toBe("editor");
    expect(access.strongerRole("editor", "viewer")).toBe("editor");
    expect(access.strongerRole("owner", "editor")).toBe("owner");
    expect(access.strongerRole(null, "viewer")).toBe("viewer");
    expect(access.strongerRole("viewer", null)).toBe("viewer");
    expect(access.strongerRole(null, null)).toBeNull();
  });
});

describe("share link rules", () => {
  it("makes unguessable, well formed tokens and hashes them", () => {
    const a = links.newToken();
    const b = links.newToken();
    expect(a).not.toBe(b);
    expect(links.looksLikeToken(a)).toBe(true);
    expect(links.hashToken(a)).toMatch(/^[a-f0-9]{64}$/);
    expect(links.hashToken(a)).toBe(links.hashToken(a));
    expect(links.hashToken(a)).not.toBe(links.hashToken(b));
  });

  it("only treats the exact shape as a token", () => {
    for (const bad of ["", "short", "a".repeat(44), `${"a".repeat(42)}!`, null, 7, {}, ["a"]]) {
      expect(links.looksLikeToken(bad)).toBe(false);
    }
  });

  it("applies defaults and limits to what the owner asks for", () => {
    expect(links.parseLinkTerms({})).toEqual({
      role: "viewer",
      expiresInHours: 168,
      maxUses: null,
    });
    expect(links.parseLinkTerms({ role: "editor", expiresInHours: 2, maxUses: 3 })).toEqual({
      role: "editor",
      expiresInHours: 2,
      maxUses: 3,
    });
    expect(links.parseLinkTerms(null)).toMatchObject({ role: "viewer" });
    const bad = [
      { role: "owner" },
      { expiresInHours: 0.5 },
      { expiresInHours: 721 },
      { maxUses: 0 },
      { maxUses: 1001 },
    ];
    for (const body of bad) expect(links.parseLinkTerms(body)).toHaveProperty("error");
  });

  it("says why a link cannot be used", () => {
    const now = new Date("2026-01-01T12:00:00Z");
    const live = {
      expiresAt: new Date("2026-01-02T00:00:00Z"),
      revokedAt: null,
      maxUses: 2,
      uses: 1,
    };
    expect(links.linkProblem(live, now)).toBeNull();
    expect(links.linkProblem({ ...live, revokedAt: now }, now)).toBe("revoked");
    expect(links.linkProblem({ ...live, expiresAt: now }, now)).toBe("expired");
    expect(links.linkProblem({ ...live, uses: 2 }, now)).toBe("used-up");
    expect(links.linkProblem({ ...live, maxUses: null, uses: 999 }, now)).toBeNull();
  });
});
