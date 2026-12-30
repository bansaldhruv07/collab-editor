import { createHash, randomBytes } from "node:crypto";

export type LinkRole = "viewer" | "editor";

export const DEFAULT_EXPIRY_HOURS = 24 * 7;
export const MAX_EXPIRY_HOURS = 24 * 30;
export const MAX_ACTIVE_LINKS_PER_DOCUMENT = 20;
export const MAX_USES_LIMIT = 1000;

/** 256 random bits, URL-safe. Guessing one is not feasible, so the rate limit on redeeming is defence in depth. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/** What is stored. The token itself is shown once, at creation, and never again. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Cheap shape check so garbage never reaches the database. */
export function looksLikeToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

export interface LinkTerms {
  role: LinkRole;
  expiresInHours: number;
  maxUses: number | null;
}

/** Validates what the owner asked for. Returns the clean terms or a message to show. */
export function parseLinkTerms(body: unknown): LinkTerms | { error: string } {
  const input = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const role = input.role ?? "viewer";
  if (role !== "viewer" && role !== "editor") {
    return { error: 'role must be "viewer" or "editor"' };
  }
  const hours = input.expiresInHours ?? DEFAULT_EXPIRY_HOURS;
  if (
    typeof hours !== "number" ||
    !Number.isFinite(hours) ||
    hours < 1 ||
    hours > MAX_EXPIRY_HOURS
  ) {
    return { error: `expiresInHours must be between 1 and ${String(MAX_EXPIRY_HOURS)}` };
  }
  const uses = input.maxUses ?? null;
  if (
    uses !== null &&
    (typeof uses !== "number" || !Number.isInteger(uses) || uses < 1 || uses > MAX_USES_LIMIT)
  ) {
    return { error: `maxUses must be a whole number between 1 and ${String(MAX_USES_LIMIT)}` };
  }
  return { role, expiresInHours: hours, maxUses: uses };
}

export interface LinkState {
  expiresAt: Date;
  revokedAt: Date | null;
  maxUses: number | null;
  uses: number;
}

export type LinkProblem = "revoked" | "expired" | "used-up";

/** Pure: why can this link not be redeemed right now? `null` means it can. */
export function linkProblem(link: LinkState, now: Date): LinkProblem | null {
  if (link.revokedAt) return "revoked";
  if (link.expiresAt.getTime() <= now.getTime()) return "expired";
  if (link.maxUses !== null && link.uses >= link.maxUses) return "used-up";
  return null;
}
