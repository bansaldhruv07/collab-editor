export interface Presence {
  userId: string;
  name: string;
  color: string;
  socketId: string;
}

// Who is currently in which document room. In-memory and per process (see M6 for multi-instance).
// One entry per SOCKET, so a user with two tabs keeps showing as present until their last tab leaves.
const rooms = new Map<string, Presence[]>();

/** What other people see: one entry per user, however many tabs they have open. */
function people(entries: Presence[]): Presence[] {
  const seen = new Set<string>();
  return entries.filter((entry) => {
    if (seen.has(entry.userId)) return false;
    seen.add(entry.userId);
    return true;
  });
}

export function listPresence(documentId: string): Presence[] {
  return people(rooms.get(documentId) ?? []);
}

export function addPresence(documentId: string, entry: Presence): Presence[] {
  const others = (rooms.get(documentId) ?? []).filter((p) => p.socketId !== entry.socketId);
  return replace(documentId, [...others, entry]);
}

export function removeSocket(documentId: string, socketId: string): Presence[] {
  return replace(
    documentId,
    (rooms.get(documentId) ?? []).filter((p) => p.socketId !== socketId),
  );
}

/** Removes every tab of a user, e.g. when their access is revoked. */
export function removeUser(documentId: string, userId: string): Presence[] {
  return replace(
    documentId,
    (rooms.get(documentId) ?? []).filter((p) => p.userId !== userId),
  );
}

function replace(documentId: string, next: Presence[]): Presence[] {
  // Delete empty rooms so the map cannot grow forever as documents come and go.
  if (next.length === 0) rooms.delete(documentId);
  else rooms.set(documentId, next);
  return people(next);
}
