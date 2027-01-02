// Pictures: what may be stored, who may see one, and when it is thrown away.
import mongoose, { type Model as MongooseModel, type Types } from "mongoose";
import AssetSchemaModel from "../models/Asset.js";
import { accessibleBy } from "./access.js";
import { LibraryError } from "./libraryError.js";
import { LibraryModel } from "./models.js";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** Everything one person has uploaded, together. The database is not a file host. */
export const MAX_BYTES_PER_USER = 200 * 1024 * 1024;
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

interface AssetRecord {
  _id: Types.ObjectId;
  documentIds: Types.ObjectId[];
  uploadedBy: Types.ObjectId;
  contentType: string;
  size: number;
  data: Buffer;
}
const AssetModel = AssetSchemaModel as unknown as MongooseModel<AssetRecord>;

const starts = (bytes: Buffer, signature: number[], at = 0): boolean =>
  signature.every((value, i) => bytes[at + i] === value);

/** What the bytes actually are. What the sender says they are is not taken on trust; SVG can carry script. */
export function sniffImageType(bytes: Buffer): string | null {
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  const text = bytes.subarray(0, 12).toString("latin1");
  if (text.startsWith("GIF87a") || text.startsWith("GIF89a")) return "image/gif";
  if (text.startsWith("RIFF") && text.slice(8) === "WEBP") return "image/webp";
  return null;
}

const notFound = () => new LibraryError(404, "Image not found");
const idFrom = (value: string): string => {
  if (!mongoose.isValidObjectId(value)) throw notFound();
  return value;
};

export async function storeImage(
  documentId: Types.ObjectId | { toString(): string },
  userId: string,
  body: unknown,
): Promise<{ _id: string }> {
  const type = Buffer.isBuffer(body) ? sniffImageType(body) : null;
  if (!Buffer.isBuffer(body) || !type) {
    throw new LibraryError(400, "Only PNG, JPEG, GIF and WebP images can be added");
  }
  const [used] = await AssetModel.aggregate<{ total: number }>([
    { $match: { uploadedBy: new mongoose.Types.ObjectId(userId) } },
    { $group: { _id: null, total: { $sum: "$size" } } },
  ]);
  if ((used?.total ?? 0) + body.length > MAX_BYTES_PER_USER) {
    throw new LibraryError(409, "You have reached your storage limit for images");
  }
  const asset = await AssetModel.create({
    documentIds: [documentId.toString()],
    uploadedBy: userId,
    contentType: type,
    size: body.length,
    data: body,
  });
  return { _id: asset._id.toString() };
}

/** True when the picture belongs to at least one document this person can open. */
async function mayView(asset: Pick<AssetRecord, "documentIds">, userId: string): Promise<boolean> {
  const found = await LibraryModel.exists({
    _id: { $in: asset.documentIds },
    ...accessibleBy(userId),
  });
  return found !== null;
}

/** A picture someone may not see is answered exactly like one that does not exist. */
export async function readImage(
  assetId: string,
  userId: string,
): Promise<{ contentType: string; data: Buffer }> {
  const asset = await AssetModel.findById(idFrom(assetId)).select("documentIds contentType");
  if (!asset || !(await mayView(asset, userId))) throw notFound();
  const full = await AssetModel.findById(asset._id).select("data");
  if (!full) throw notFound();
  return { contentType: asset.contentType, data: full.data };
}

/** Lets a picture that was pasted into another document be seen there, by someone who could already see it. */
export async function linkImage(
  assetId: string,
  documentId: Types.ObjectId | { toString(): string },
  userId: string,
): Promise<void> {
  const asset = await AssetModel.findById(idFrom(assetId)).select("documentIds");
  if (!asset || !(await mayView(asset, userId))) throw notFound();
  await AssetModel.updateOne(
    { _id: asset._id },
    { $addToSet: { documentIds: documentId.toString() } },
  );
}

/** The ids of the pictures a stored document refers to. */
export function referencedImages(content: string): string[] {
  return [
    ...new Set([...content.matchAll(/"asset:([a-f0-9]{24})"/g)].map((match) => match[1] ?? "")),
  ];
}

/** A copy of a document shows the same pictures. Only the ones its text refers to, and only the original's. */
export async function shareImagesWithCopy(
  originalId: { toString(): string },
  copyId: { toString(): string },
  content: string,
): Promise<void> {
  const ids = referencedImages(content);
  if (ids.length === 0) return;
  await AssetModel.updateMany(
    { _id: { $in: ids }, documentIds: originalId.toString() },
    { $addToSet: { documentIds: copyId.toString() } },
  );
}

/** For documents that are gone for good: pictures nothing else refers to are deleted. */
export async function releaseImages(documentIds: { toString(): string }[]): Promise<void> {
  const ids = documentIds.map((id) => id.toString());
  if (ids.length === 0) return;
  await AssetModel.updateMany(
    { documentIds: { $in: ids } },
    { $pull: { documentIds: { $in: ids } } },
  );
  await AssetModel.deleteMany({ documentIds: { $size: 0 } });
}
