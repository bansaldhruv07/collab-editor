import { VersionModel, type VersionRecord } from "./models.js";
import { shouldAddAutoVersion, trimVersions } from "./versionPolicy.js";

export type NewVersion = Omit<VersionRecord, "_id" | "documentId" | "savedBy"> & {
  savedBy: string;
};

/** True when typing should add an automatic version to this document now. */
export async function autoVersionDue(documentId: string, now: Date): Promise<boolean> {
  const latest = await VersionModel.find({ documentId, label: "" })
    .sort({ savedAt: -1, _id: -1 })
    .limit(1)
    .select("savedAt label");
  return shouldAddAutoVersion(latest, now);
}

/** Saves a version, then drops whichever old ones the retention policy no longer keeps. */
export async function addVersion(documentId: string, version: NewVersion): Promise<VersionRecord> {
  const created = await VersionModel.create({ ...version, documentId });
  const all = await VersionModel.find({ documentId })
    .sort({ savedAt: 1, _id: 1 })
    .select("savedAt label");
  const kept = new Set(trimVersions(all));
  const dropped = all.filter((v) => !kept.has(v)).map((v) => v._id);
  if (dropped.length > 0) await VersionModel.deleteMany({ _id: { $in: dropped } });
  return created;
}
