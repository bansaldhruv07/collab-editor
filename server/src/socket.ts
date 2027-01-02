import jwt from "jsonwebtoken";
import type { Server, Socket } from "socket.io";
import { markOpened } from "./library.js";
import { onFlush } from "./oplog.js";
import { findAccess, type Role } from "./access.js";
import { UserModel } from "./models.js";
import { addPresence, removeSocket, removeUser } from "./presence.js";
import * as schemas from "./socketSchemas.js";
import {
  admit,
  colorFor,
  dataOf,
  deny,
  guarded,
  newConnectionLimits,
  type SocketData,
} from "./socketGuard.js";
import { registerSyncEvents, reportFlush, sendState } from "./sync/events.js";
import { sessions } from "./sync/sessions.js";

export { colorFor };

export function initializeSocket(io: Server): void {
  onFlush((documentId, upToSeq) => {
    reportFlush(io, documentId, upToSeq);
  });
  io.use((socket, next) => {
    void authenticate(socket, next);
  });
  io.on("connection", (socket) => {
    void socket.join(`user:${dataOf(socket).userId}`);
    registerRoomEvents(io, socket);
    registerSyncEvents(io, socket);
    registerRestoreNotice(socket);
    registerAwarenessEvents(socket);
    socket.on("disconnect", () => {
      leaveCurrentRoom(io, socket);
    });
  });
}

/** Rejects the connection unless the JWT is valid and the user still exists. */
async function authenticate(socket: Socket, next: (err?: Error) => void): Promise<void> {
  const token = (socket.handshake.auth as { token?: unknown }).token;
  if (typeof token !== "string" || token === "") {
    next(new Error("Authentication required"));
    return;
  }
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET ?? "") as { id?: string };
    const user = decoded.id ? await UserModel.findById(decoded.id).select("-password") : null;
    if (!user) {
      next(new Error("User not found"));
      return;
    }
    const userId = user._id.toString();
    socket.data = {
      userId,
      name: user.name,
      color: colorFor(userId),
      joinTicket: 0,
      ...newConnectionLimits(),
    } satisfies SocketData;
    next();
  } catch (err) {
    // A bad token is final. A database hiccup is not: socket.io-client never retries after a rejected handshake,
    // so the client needs to be able to tell the two apart and try again.
    next(new Error(err instanceof jwt.JsonWebTokenError ? "Invalid token" : "Server unavailable"));
  }
}

function registerRoomEvents(io: Server, socket: Socket): void {
  socket.on("join-document", (raw: unknown) => {
    if (admit(socket)) void joinDocument(io, socket, raw);
  });
  socket.on("leave-document", () => {
    dataOf(socket).joinTicket += 1; // cancels a join that has not finished yet
    leaveCurrentRoom(io, socket);
  });
}

async function joinDocument(io: Server, socket: Socket, raw: unknown): Promise<void> {
  const id = schemas.documentIdSchema.safeParse(raw);
  if (!id.success) {
    deny(socket, String(raw).slice(0, 40), "invalid");
    return;
  }
  const documentId = id.data;
  const me = dataOf(socket);
  // Every join takes a ticket. A later join or leave takes a newer one, which cancels this join wherever it is.
  me.joinTicket += 1;
  const ticket = me.joinTicket;
  const stillWanted = (): boolean => socket.connected && me.joinTicket === ticket;

  const access = await findAccess(documentId, me.userId);
  if (!access.ok) {
    deny(socket, documentId, access.code);
    return;
  }
  const live = sessions.get(documentId);
  if (me.documentId === documentId && live?.members.has(socket.id)) {
    // Joining a document we are already in (React re-runs effects): same live session, so just refresh state.
    me.role = access.role;
    sendState(socket, live, "join");
    return;
  }
  const session = await openSession(socket, documentId);
  if (!session) return;
  if (!stillWanted()) {
    sessions.leave(documentId, socket.id); // cancelled while the session was loading
    return;
  }
  leaveCurrentRoom(io, socket);
  await socket.join(documentId);
  // Access is checked AGAIN now that the socket is in the room. Revoking or trashing only evicts sockets that
  // are already in the room, so a join that was still loading when it happened must notice it for itself.
  // Nothing (role, presence, content) is handed out before this check passes.
  const confirmed = await findAccess(documentId, me.userId);
  if (!confirmed.ok || !stillWanted()) {
    void socket.leave(documentId);
    sessions.leave(documentId, socket.id);
    if (!confirmed.ok) deny(socket, documentId, confirmed.code);
    return;
  }
  me.role = confirmed.role;
  me.documentId = documentId;
  const entry = { userId: me.userId, name: me.name, color: me.color, socketId: socket.id };
  io.to(documentId).emit("presence-update", addPresence(documentId, entry));
  sendState(socket, session, "join");
  // For the "recently opened" list. Nothing about editing depends on it.
  markOpened(me.userId, documentId).catch((err: unknown) => {
    console.error("could not record the visit:", err instanceof Error ? err.message : err);
  });
}

async function openSession(socket: Socket, documentId: string) {
  try {
    return await sessions.join(documentId, socket.id);
  } catch (err) {
    console.error("could not open document session:", err instanceof Error ? err.message : err);
    deny(socket, documentId, "unavailable");
    return undefined;
  }
}

// Tracked in socket.data, not socket.rooms: Socket.IO has already emptied `rooms` when "disconnect" fires.
function leaveCurrentRoom(io: Server, socket: Socket): void {
  const me = dataOf(socket);
  const documentId = me.documentId;
  if (!documentId) return;
  void socket.leave(documentId);
  sessions.leave(documentId, socket.id);
  delete me.role;
  delete me.documentId;
  io.to(documentId).emit("presence-update", removeSocket(documentId, socket.id));
}

/** Tells the room a restore happened (the restored text itself arrives as an ordinary sync edit). */
function registerRestoreNotice(socket: Socket): void {
  guarded(socket, "restore-version", schemas.documentOnlySchema, "owner", ({ documentId }) => {
    socket.to(documentId).emit("version-restored", { restoredBy: dataOf(socket).name });
  });
}

function registerAwarenessEvents(socket: Socket): void {
  const me = (): Pick<SocketData, "userId" | "name" | "color"> => {
    const { userId, name, color } = dataOf(socket);
    return { userId, name, color };
  };
  guarded(socket, "cursor-move", schemas.rangeEventSchema, "member", ({ documentId, range }) => {
    socket.to(documentId).emit("cursor-update", { ...me(), range });
  });
  guarded(socket, "selection-change", schemas.rangeEventSchema, "member", (p) => {
    socket.to(p.documentId).emit("remote-selection", { ...me(), range: p.range });
  });
  // Typing indicators and section markers say "I am editing"; a viewer is not, and must not be able to claim a section.
  guarded(socket, "typing-start", schemas.documentOnlySchema, "writer", ({ documentId }) => {
    socket.to(documentId).emit("user-typing", me());
  });
  guarded(socket, "typing-stop", schemas.documentOnlySchema, "writer", ({ documentId }) => {
    socket.to(documentId).emit("user-stopped-typing", { userId: me().userId });
  });
  guarded(socket, "section-focus", schemas.sectionFocusSchema, "writer", (p) => {
    const lineText = p.lineText?.slice(0, 50);
    socket.to(p.documentId).emit("section-locked", { ...me(), lineIndex: p.lineIndex, lineText });
  });
  guarded(socket, "section-blur", schemas.sectionBlurSchema, "writer", (p) => {
    socket
      .to(p.documentId)
      .emit("section-unlocked", { userId: me().userId, lineIndex: p.lineIndex });
  });
}

/** Removes one user from a document's live room, e.g. after the owner revokes their access. */
export function evictUser(io: Server, documentId: string, userId: string): void {
  const personalRoom = `user:${userId}`;
  const evictedSockets = [...(io.sockets.adapter.rooms.get(personalRoom) ?? [])];
  io.in(personalRoom).socketsLeave(documentId);
  for (const socketId of evictedSockets) sessions.leave(documentId, socketId);
  io.to(personalRoom).emit("doc-error", { code: "forbidden", documentId });
  io.to(documentId).emit("presence-update", removeUser(documentId, userId));
}

/**
 * A person's role changed while they have the document open (owner changed it, or they redeemed a link). Their open
 * sockets take the new role immediately, so a downgrade stops their next edit at the guard, and they are told so
 * the editor can switch between read-only and editable.
 */
export function updateLiveRole(io: Server, documentId: string, userId: string, role: Role): void {
  for (const socketId of io.sockets.adapter.rooms.get(`user:${userId}`) ?? []) {
    const member = io.sockets.sockets.get(socketId);
    if (!member || dataOf(member).documentId !== documentId) continue;
    dataOf(member).role = role;
    member.emit("role-changed", { documentId, role });
  }
}

/** Removes everyone, e.g. when a document is moved to the trash. */
export function evictEveryone(io: Server, documentId: string): void {
  // By who is actually in the room, not by the presence list: presence is only a display convenience.
  const userIds = new Set<string>();
  for (const socketId of io.sockets.adapter.rooms.get(documentId) ?? []) {
    const member = io.sockets.sockets.get(socketId);
    if (member) userIds.add(dataOf(member).userId);
  }
  for (const userId of userIds) evictUser(io, documentId, userId);
}
