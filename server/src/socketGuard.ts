import type { Socket } from "socket.io";
import type { z } from "zod";
import { canWrite, type Role } from "./access.js";
import { TokenBucket } from "./rateLimit.js";

const USER_COLORS = [
  "#4F46E5",
  "#0891B2",
  "#059669",
  "#D97706",
  "#DC2626",
  "#7C3AED",
  "#DB2777",
  "#0284C7",
];

/** A burst of 100 events is fine (fast typing, a cursor drag); sustained traffic above 60 per second is not. */
const BUCKET_CAPACITY = 100;
const BUCKET_REFILL_PER_SECOND = 60;
/** After this many refused events a client is clearly flooding, not just unlucky, and is disconnected. */
const MAX_STRIKES = 300;

export interface SocketData {
  userId: string;
  name: string;
  color: string;
  role?: Role;
  documentId?: string;
  /** Bumped by every join and leave; lets an unfinished join notice it has been superseded. */
  joinTicket: number;
  limiter: TokenBucket;
  strikes: number;
}

export function newConnectionLimits(): Pick<SocketData, "limiter" | "strikes"> {
  const limiter = new TokenBucket({
    capacity: BUCKET_CAPACITY,
    refillPerSecond: BUCKET_REFILL_PER_SECOND,
    now: Date.now,
  });
  return { limiter, strikes: 0 };
}

/** Per-connection rate limit. Returns false (and eventually disconnects) when this socket is over its budget. */
export function admit(socket: Socket): boolean {
  const me = dataOf(socket);
  if (me.limiter.take()) return true;
  me.strikes += 1;
  if (me.strikes === 1) socket.emit("rate-limited", { message: "Slow down: too many events." });
  if (me.strikes >= MAX_STRIKES) socket.disconnect(true);
  return false;
}

export type DenyCode = "forbidden" | "not-found" | "invalid" | "not-joined" | "unavailable";

export const dataOf = (socket: Socket): SocketData => socket.data as SocketData;

export function colorFor(userId: string): string {
  let sum = 0;
  for (let i = 0; i < userId.length; i++) sum += userId.charCodeAt(i);
  return USER_COLORS[sum % USER_COLORS.length] ?? "#4F46E5";
}

export function deny(socket: Socket, documentId: string, code: DenyCode): void {
  socket.emit("doc-error", { code, documentId });
}

/**
 * Wraps an event handler so it only runs when the payload is valid AND this socket is currently in
 * that document's room with a sufficient role. Handlers cannot forget the check: it lives here.
 */
export function guarded<S extends z.ZodType<{ documentId: string }>>(
  socket: Socket,
  event: string,
  schema: S,
  rule: "member" | "writer" | "owner",
  handler: (payload: z.output<S>) => unknown,
): void {
  socket.on(event, (raw: unknown) => {
    if (!admit(socket)) return;
    const parsed = schema.safeParse(raw);
    if (!parsed.success) return;
    const { documentId } = parsed.data;
    const role = dataOf(socket).role;
    if (!role || !socket.rooms.has(documentId)) {
      deny(socket, documentId, "not-joined");
      return;
    }
    if (rule === "writer" && !canWrite(role)) {
      deny(socket, documentId, "forbidden");
      return;
    }
    if (rule === "owner" && role !== "owner") {
      deny(socket, documentId, "forbidden");
      return;
    }
    Promise.resolve(handler(parsed.data)).catch((err: unknown) => {
      console.error(`socket "${event}" failed:`, err instanceof Error ? err.message : err);
    });
  });
}
