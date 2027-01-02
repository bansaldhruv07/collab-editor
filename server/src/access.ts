import { DocumentModel, type DocumentRecord, type Id } from "./models.js";

export type Role = "owner" | "editor" | "viewer";
export type AccessDenial = "not-found" | "forbidden";
export type Access = { ok: true; role: Role } | { ok: false; code: AccessDenial };

/** Everything a person can try to do to a document. Every route and socket event maps to exactly one of these. */
export type Action =
  | "read" // open it, list versions, read activity and collaborators, make a copy for yourself
  | "edit" // change the text, name or rename a version
  | "restore" // replace the text with an older version
  | "rename" // change the title
  | "share" // add, remove or re-role people; create and revoke share links
  | "delete" // move to the trash (and restore from it)
  | "organize" // put it in a folder or archive it: part of the owner's own library
  | "audit"; // read the audit log

const PERMISSIONS: Record<Role, readonly Action[]> = {
  owner: ["read", "edit", "restore", "rename", "share", "delete", "organize", "audit"],
  editor: ["read", "edit"],
  viewer: ["read"],
};

const RANK: Record<Role, number> = { viewer: 1, editor: 2, owner: 3 };

type AccessFields = Pick<DocumentRecord, "owner" | "collaborators" | "deleted"> & {
  viewers?: Id[];
};

/** Pure: what role does `userId` have on this document? `null` means none. */
export function roleFor(doc: AccessFields, userId: string): Role | null {
  if (doc.owner.toString() === userId) return "owner";
  if (doc.collaborators.some((c: Id) => c.toString() === userId)) return "editor";
  if ((doc.viewers ?? []).some((v: Id) => v.toString() === userId)) return "viewer";
  return null;
}

/** Pure: may someone with this role (or none) do this? The single place that decides. */
export function can(role: Role | null, action: Action): boolean {
  return role !== null && PERMISSIONS[role].includes(action);
}

export function canWrite(role: Role): boolean {
  return can(role, "edit");
}

/** The more powerful of two roles. Used so that redeeming a link can never take access away. */
export function strongerRole(a: Role | null, b: Role | null): Role | null {
  if (a === null) return b;
  if (b === null) return a;
  return RANK[a] >= RANK[b] ? a : b;
}

/** Said to somebody who HAS access but not enough for what they tried. */
const NOT_ALLOWED: Partial<Record<Action, string>> = {
  restore: "Only the owner can restore versions",
  rename: "Only the owner can rename",
  share: "Only the owner can share this document",
  delete: "Only owner can delete",
  organize: "Only the owner can move or archive this document",
  audit: "Only the owner can view the audit log",
};
const VIEW_ONLY = "You have view-only access to this document";

/**
 * The documents a person can reach, as a database filter: the list-sized twin of `roleFor`. Lists and searches are
 * built on it, so a new way of having access is added here and in `roleFor`, and nowhere else.
 */
export function accessibleBy<T>(userId: T) {
  return {
    $or: [{ owner: userId }, { collaborators: userId }, { viewers: userId }],
    deleted: { $ne: true },
  };
}

export type Resolved =
  | { ok: true; document: DocumentRecord; role: Role }
  | { ok: false; status: 403 | 404; message: string };

/**
 * Finds a document and decides whether this person may do `action` to it. The one check behind every document route.
 * A document in the recycle bin is "not found" unless the caller says it works on binned documents too.
 */
export async function resolveDocument(
  documentId: string,
  userId: string,
  action: Action,
  options: {
    message?: string | undefined;
    includeBinned?: boolean | undefined;
    /** Load only what the decision needs, for routes that never look at the text. */
    accessOnly?: boolean | undefined;
  } = {},
): Promise<Resolved> {
  const query = DocumentModel.findById(documentId);
  const document = await (options.accessOnly
    ? query.select("owner collaborators viewers deleted")
    : query);
  if (!document || (document.deleted === true && options.includeBinned !== true)) {
    return { ok: false, status: 404, message: "Document not found" };
  }
  const role = roleFor(document, userId);
  if (!role) return { ok: false, status: 403, message: "Access denied" };
  if (!can(role, action)) {
    const message = options.message ?? NOT_ALLOWED[action] ?? VIEW_ONLY;
    return { ok: false, status: 403, message };
  }
  return { ok: true, document, role };
}

/**
 * Looks the document up and decides access. A trashed document is reported as "not-found" so that
 * nobody (including the owner) keeps editing live in something that is in the recycle bin.
 */
export async function findAccess(documentId: string, userId: string): Promise<Access> {
  const doc = await DocumentModel.findById(documentId).select(
    "owner collaborators viewers deleted",
  );
  if (!doc || doc.deleted === true) return { ok: false, code: "not-found" };
  const role = roleFor(doc, userId);
  return role ? { ok: true, role } : { ok: false, code: "forbidden" };
}
