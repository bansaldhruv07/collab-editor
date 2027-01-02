import mongoose from "mongoose";
import { accessibleBy } from "./access.js";
import { ownFolderId } from "./folders.js";
import { LibraryError } from "./libraryError.js";
import { DocumentStateModel, LibraryModel, type LibraryDocument } from "./models.js";

export const VIEWS = ["all", "mine", "shared", "starred", "recent", "archived"] as const;
export const SORTS = ["updatedAt", "createdAt", "title"] as const;
export type View = (typeof VIEWS)[number];
export type Sort = (typeof SORTS)[number];

/** "Recently opened" goes back this far. */
const MAX_RECENT = 100;
const MAX_SEARCH_LENGTH = 200;
const MAX_SEARCH_WORDS = 8;
const MAX_STARS_IMPORTED = 500;

export interface ListQuery {
  view: View;
  sort: Sort;
  page: number;
  limit: number;
  search?: string | undefined;
  folder?: string | undefined;
}

type Filter = Record<string, unknown>;

interface Marks {
  starred: Set<string>;
  openedAt: Map<string, Date>;
  /** Most recently opened first. */
  recent: string[];
}

async function marksOf(userId: string): Promise<Marks> {
  const rows = await DocumentStateModel.find({ userId }).sort({ openedAt: -1 }).lean();
  const opened = rows.flatMap((r) =>
    r.openedAt ? [[r.documentId.toString(), r.openedAt] as const] : [],
  );
  return {
    starred: new Set(rows.filter((r) => r.starred).map((r) => r.documentId.toString())),
    openedAt: new Map(opened),
    recent: opened.slice(0, MAX_RECENT).map(([id]) => id),
  };
}

/** The owner's archived documents leave their lists. Other people's archiving changes nothing for you. */
const notArchivedByMe = (userId: string): Filter => ({
  $nor: [{ owner: userId, archivedAt: { $ne: null } }],
});

function viewFilter(userId: string, view: View, marks: Marks): Filter[] {
  switch (view) {
    case "all":
      return [];
    case "mine":
      return [{ owner: userId }];
    case "shared":
      return [{ owner: { $ne: userId } }];
    case "starred":
      return [{ _id: { $in: [...marks.starred] } }];
    case "recent":
      return [{ _id: { $in: marks.recent } }];
    case "archived":
      return [{ owner: userId, archivedAt: { $ne: null } }];
  }
}

export function searchWords(search: string): string[] {
  return search.slice(0, MAX_SEARCH_LENGTH).split(/\s+/).filter(Boolean).slice(0, MAX_SEARCH_WORDS);
}

/** Matches the typed characters as they are, anywhere in a word, in any case. */
const containing = (word: string) => new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");

/** A line of the text around the first word found, so a result shows why it matched. */
export function snippetFor(text: string, words: string[]): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const lower = flat.toLowerCase();
  const hits = words.map((w) => lower.indexOf(w.toLowerCase())).filter((at) => at >= 0);
  const from = hits.length > 0 ? Math.max(0, Math.min(...hits) - 40) : 0;
  const piece = flat.slice(from, from + 140);
  return `${from > 0 ? "…" : ""}${piece}${from + 140 < flat.length ? "…" : ""}`;
}

const LIST_FIELDS = "title owner folderId archivedAt createdAt updatedAt";

function find(filter: Filter, fields: string) {
  return LibraryModel.find(filter).select(fields).populate("owner", "name email");
}

function ordered(filter: Filter, sort: Sort, fields: string, skip: number, limit: number) {
  const direction = sort === "title" ? 1 : -1;
  const query = find(filter, fields)
    .sort({ [sort]: direction, _id: 1 })
    .skip(skip)
    .limit(limit);
  // Capital letters do not change where a title belongs.
  return sort === "title" ? query.collation({ locale: "en", strength: 2 }) : query;
}

function describe(userId: string, marks: Marks, words: string[]) {
  return (document: LibraryDocument) => {
    const id = document._id.toString();
    const { owner } = document;
    const ownerId = owner && "name" in owner ? owner._id : owner;
    const mine = ownerId?.toString() === userId;
    return {
      _id: id,
      title: document.title,
      owner: document.owner,
      createdAt: document.createdAt,
      updatedAt: document.updatedAt,
      starred: marks.starred.has(id),
      openedAt: marks.openedAt.get(id) ?? null,
      // Where it is kept and whether it is archived are the owner's business.
      folderId: mine ? (document.folderId?.toString() ?? null) : null,
      archived: mine && Boolean(document.archivedAt),
      ...(words.length > 0 ? { snippet: snippetFor(document.plainText ?? "", words) } : {}),
    };
  };
}

export async function listDocuments(userId: string, query: ListQuery, known?: Marks) {
  const { view, sort, page, limit, search = "", folder } = query;
  const marks = known ?? (await marksOf(userId));
  const words = searchWords(search);
  const conditions = viewFilter(userId, view, marks);
  if (folder !== undefined) {
    const id = await ownFolderId(userId, folder);
    if (id === null) throw new LibraryError(404, "Folder not found");
    conditions.push({ owner: userId, folderId: id });
  }
  // A search looks everywhere, archived documents included.
  if (view !== "archived" && words.length === 0) conditions.push(notArchivedByMe(userId));
  for (const word of words) {
    conditions.push({ $or: [{ title: containing(word) }, { plainText: containing(word) }] });
  }
  const filter: Filter = { ...accessibleBy(userId), $and: [{}, ...conditions] };
  const fields = words.length > 0 ? `${LIST_FIELDS} +plainText` : LIST_FIELDS;
  const skip = (page - 1) * limit;

  let documents: LibraryDocument[];
  let total: number;
  if (words.length > 0) {
    // Documents whose title has all the words come first, then those that match in the text.
    const inTitle = { $and: words.map((word) => ({ title: containing(word) })) };
    const titled: Filter = { ...filter, $and: [...(filter.$and as Filter[]), inTitle] };
    const rest: Filter = { ...filter, $nor: [inTitle] };
    const [titles, all] = await Promise.all([
      LibraryModel.countDocuments(titled),
      LibraryModel.countDocuments(filter),
    ]);
    total = all;
    documents = skip < titles ? await ordered(titled, sort, fields, skip, limit) : [];
    if (documents.length < limit) {
      const more = await ordered(
        rest,
        sort,
        fields,
        Math.max(0, skip - titles),
        limit - documents.length,
      );
      documents = [...documents, ...more];
    }
  } else if (view === "recent") {
    const found: LibraryDocument[] = await find(filter, fields);
    const place = new Map(marks.recent.map((id, index) => [id, index]));
    found.sort((a, b) => (place.get(a._id.toString()) ?? 0) - (place.get(b._id.toString()) ?? 0));
    total = found.length;
    documents = found.slice(skip, skip + limit);
  } else {
    [documents, total] = await Promise.all([
      ordered(filter, sort, fields, skip, limit),
      LibraryModel.countDocuments(filter),
    ]);
  }

  return {
    documents: documents.map(describe(userId, marks, words)),
    pagination: {
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
      hasMore: skip + documents.length < total,
    },
  };
}

/** The numbers at the top of the dashboard. */
async function summaryOf(userId: string, marks: Marks) {
  const count = (...conditions: Filter[]) =>
    LibraryModel.countDocuments({ ...accessibleBy(userId), $and: [{}, ...conditions] });
  const here = notArchivedByMe(userId);
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [all, mine, shared, starred, archived, editedToday] = await Promise.all([
    count(here),
    count(here, { owner: userId }),
    count({ owner: { $ne: userId } }),
    count(here, ...viewFilter(userId, "starred", marks)),
    count(...viewFilter(userId, "archived", marks)),
    count(here, { updatedAt: { $gt: yesterday } }),
  ]);
  return { all, mine, shared, starred, archived, editedToday };
}

const FEED_TYPES: Record<string, string> = {
  document_created: "created",
  document_saved: "edited",
  document_edited: "edited",
  version_restored: "restored",
  title_changed: "renamed",
  collaborator_added: "shared",
};

/**
 * What happened lately across the person's documents. A run of saves by one person on one document is one "edited"
 * entry, at the time of the latest.
 */
async function recentActivity(userId: string, limit = 8) {
  const documents = await LibraryModel.find({
    ...accessibleBy(userId),
    $and: [notArchivedByMe(userId)],
  })
    .select({ title: 1, activity: { $slice: -20 } })
    .sort({ updatedAt: -1 })
    .limit(20)
    .lean();

  const events = documents.flatMap((document) =>
    (document.activity ?? []).flatMap((event) => {
      const type = FEED_TYPES[event.type];
      if (!type) return [];
      return [
        {
          documentId: document._id.toString(),
          title: document.title,
          type,
          userId: event.user.toString(),
          userName: event.userName,
          at: event.timestamp,
        },
      ];
    }),
  );
  events.sort((a, b) => b.at.getTime() - a.at.getTime());
  const seen = new Set<string>();
  return events
    .filter((event) => {
      if (event.type !== "edited") return true;
      const key = `${event.documentId}:${event.userId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit);
}

/** How many documents each short list on the dashboard shows. */
const PREVIEW = 4;

/**
 * Everything the dashboard shows besides the full list, in one request: the counts, the short lists and what happened
 * lately. One request because the API is rate limited.
 */
export async function libraryHome(userId: string) {
  const marks = await marksOf(userId);
  const preview = async (view: View) =>
    (await listDocuments(userId, { view, sort: "updatedAt", page: 1, limit: PREVIEW }, marks))
      .documents;
  const [summary, recent, starred, shared, activity] = await Promise.all([
    summaryOf(userId, marks),
    preview("recent"),
    preview("starred"),
    preview("shared"),
    recentActivity(userId),
  ]);
  return { summary, recent, starred, shared, activity };
}

/** Creates the person's row for this document if there is none yet. */
async function mark(userId: string, documentId: string, values: object): Promise<void> {
  await DocumentStateModel.updateOne({ userId, documentId }, { $set: values }, { upsert: true });
}

export const setStar = (userId: string, documentId: string, starred: boolean) =>
  mark(userId, documentId, { starred });

export const markOpened = (userId: string, documentId: string) =>
  mark(userId, documentId, { openedAt: new Date() });

/** Takes over the stars an earlier release kept in the browser. Documents the person cannot reach are ignored. */
export async function importStars(userId: string, ids: unknown): Promise<number> {
  if (!Array.isArray(ids)) throw new LibraryError(400, "ids must be a list");
  const wanted = ids
    .slice(0, MAX_STARS_IMPORTED)
    .filter((id): id is string => typeof id === "string" && mongoose.isValidObjectId(id));
  const reachable = await LibraryModel.find({ ...accessibleBy(userId), _id: { $in: wanted } })
    .select("_id")
    .lean();
  await Promise.all(reachable.map((d) => setStar(userId, d._id.toString(), true)));
  return reachable.length;
}
