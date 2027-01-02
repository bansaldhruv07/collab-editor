import mongoose from "mongoose";
import { LibraryError } from "./libraryError.js";
import { FolderModel, LibraryModel, type FolderRecord } from "./models.js";

export const MAX_FOLDERS = 200;
/** A folder at the top level is at depth 1. */
export const MAX_FOLDER_DEPTH = 5;
export const MAX_FOLDER_NAME = 80;

export interface FolderView {
  _id: string;
  name: string;
  parent: string | null;
  /** Documents directly in this folder (not counting binned or archived ones). */
  documents: number;
}

const notFound = () => new LibraryError(404, "Folder not found");

function cleanName(value: unknown): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (name.length < 1 || name.length > MAX_FOLDER_NAME) {
    throw new LibraryError(400, `A folder name must be 1 to ${String(MAX_FOLDER_NAME)} characters`);
  }
  return name;
}

const foldersOf = async (userId: string): Promise<FolderRecord[]> =>
  FolderModel.find({ owner: userId })
    .sort({ name: 1, _id: 1 })
    .collation({ locale: "en", strength: 2 })
    .lean<FolderRecord[]>();

const idOf = (folder: FolderRecord): string => folder._id.toString();
const parentOf = (folder: FolderRecord): string | null => folder.parent?.toString() ?? null;

/** The folder's own depth and every folder above it. Stops rather than loops if the parents ever form a ring. */
function lineage(folders: Map<string, FolderRecord>, id: string | null): string[] {
  const seen: string[] = [];
  for (let next = id; next !== null && !seen.includes(next);) {
    const folder = folders.get(next);
    if (!folder) break;
    seen.push(next);
    next = parentOf(folder);
  }
  return seen;
}

/** How many levels the folder and everything under it occupy. */
function height(folders: FolderRecord[], id: string, depth = 1): number {
  if (depth > MAX_FOLDER_DEPTH) return depth;
  const below = folders.filter((f) => parentOf(f) === id);
  return 1 + Math.max(0, ...below.map((f) => height(folders, idOf(f), depth + 1)));
}

const byId = (folders: FolderRecord[]) => new Map(folders.map((f) => [idOf(f), f]));

/** The id if it is one of this person's folders, `null` for the top level. Anything else is "not found". */
export async function ownFolderId(userId: string, value: unknown): Promise<string | null> {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !mongoose.isValidObjectId(value)) throw notFound();
  if (!(await FolderModel.exists({ _id: value, owner: userId }))) throw notFound();
  return value;
}

export async function listFolders(userId: string): Promise<FolderView[]> {
  const [folders, counts] = await Promise.all([
    foldersOf(userId),
    LibraryModel.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
      {
        $match: {
          owner: new mongoose.Types.ObjectId(userId),
          folderId: { $ne: null },
          deleted: { $ne: true },
          archivedAt: null,
        },
      },
      { $group: { _id: "$folderId", count: { $sum: 1 } } },
    ]),
  ]);
  const countOf = new Map(counts.map((c) => [c._id.toString(), c.count]));
  return folders.map((folder) => ({
    _id: idOf(folder),
    name: folder.name,
    parent: parentOf(folder),
    documents: countOf.get(idOf(folder)) ?? 0,
  }));
}

export async function createFolder(
  userId: string,
  input: { name?: unknown; parent?: unknown },
): Promise<FolderView> {
  const name = cleanName(input.name);
  const folders = await foldersOf(userId);
  if (folders.length >= MAX_FOLDERS) {
    throw new LibraryError(400, `You can have at most ${String(MAX_FOLDERS)} folders`);
  }
  const parent = await ownFolderId(userId, input.parent);
  if (lineage(byId(folders), parent).length >= MAX_FOLDER_DEPTH) {
    throw new LibraryError(400, `Folders can be ${String(MAX_FOLDER_DEPTH)} levels deep at most`);
  }
  const folder = await FolderModel.create({ name, owner: userId, parent });
  return { _id: folder._id.toString(), name, parent, documents: 0 };
}

/** Renames a folder, moves it, or both. Only the fields that are sent change. */
export async function updateFolder(
  userId: string,
  folderId: string,
  input: { name?: unknown; parent?: unknown },
): Promise<{ _id: string; name: string; parent: string | null }> {
  const folders = await foldersOf(userId);
  const folder = byId(folders).get(folderId);
  if (!folder) throw notFound();

  const name = input.name === undefined ? folder.name : cleanName(input.name);
  let parent = parentOf(folder);
  if (input.parent !== undefined) {
    parent = await ownFolderId(userId, input.parent);
    const above = lineage(byId(folders), parent);
    if (above.includes(folderId)) {
      throw new LibraryError(400, "A folder cannot be moved inside itself");
    }
    if (above.length + height(folders, folderId) > MAX_FOLDER_DEPTH) {
      throw new LibraryError(400, `Folders can be ${String(MAX_FOLDER_DEPTH)} levels deep at most`);
    }
  }
  await FolderModel.updateOne({ _id: folderId, owner: userId }, { name, parent });
  return { _id: folderId, name, parent };
}

/** Removes the folder only. What was in it moves up one level, so deleting a folder never loses anything. */
export async function deleteFolder(userId: string, folderId: string): Promise<void> {
  if (!mongoose.isValidObjectId(folderId)) throw notFound();
  const folder = await FolderModel.findOne({ _id: folderId, owner: userId });
  if (!folder) throw notFound();
  const parent = folder.parent;
  await FolderModel.updateMany({ owner: userId, parent: folder._id }, { parent });
  // Binned documents too, so that restoring one does not put it into a folder that is gone.
  await LibraryModel.updateMany(
    { owner: userId, folderId: folder._id },
    { folderId: parent },
    { timestamps: false },
  );
  await folder.deleteOne();
}
