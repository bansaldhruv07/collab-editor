import DocumentSchemaModel from "../models/Document.js";
import OpLogSchemaModel from "../models/OpLog.js";
import UserSchemaModel from "../models/User.js";
import VersionSchemaModel from "../models/Version.js";

// The Mongoose models are still plain JS. These interfaces describe only what the TypeScript code
// uses, so the rest of src/ stays strictly typed without rewriting the models yet.

export interface Id {
  toString(): string;
}

export interface UserRecord {
  _id: Id;
  name: string;
}

export interface VersionRecord {
  _id: Id;
  documentId: Id;
  content: string;
  htmlContent: string;
  savedBy: Id;
  savedAt: Date;
  label?: string;
}

export interface DocumentRecord {
  _id: Id;
  owner: Id;
  collaborators: Id[];
  viewers?: Id[];
  deleted?: boolean;
  content: string;
  htmlContent: string;
  snapshotSeq?: number;
  lastEditedBy?: Id;
  updatedAt: Date;
  save(): Promise<unknown>;
}

interface Query<T> extends PromiseLike<T> {
  select(fields: string): Query<T>;
}

interface Model<T> {
  findById(id: string): Query<T | null>;
}

interface VersionQuery<T> extends PromiseLike<T> {
  sort(spec: Record<string, 1 | -1>): VersionQuery<T>;
  limit(n: number): VersionQuery<T>;
  select(fields: string): VersionQuery<T>;
}

interface VersionModelType {
  create(data: object): Promise<VersionRecord>;
  find(filter: object): VersionQuery<VersionRecord[]>;
  deleteMany(filter: object): Promise<unknown>;
}

export interface OpLogRecord {
  documentId: string;
  seq: number;
  clientId: string;
  userId: string;
  delta: string;
  at: Date;
}

interface OpLogQuery<T> extends PromiseLike<T> {
  sort(spec: Record<string, 1 | -1>): OpLogQuery<T>;
  limit(n: number): OpLogQuery<T>;
  lean(): OpLogQuery<T>;
}

interface OpLogModelType {
  insertMany(rows: OpLogRecord[], options: { ordered: boolean }): Promise<unknown>;
  find(filter: object): OpLogQuery<OpLogRecord[]>;
  deleteMany(filter: object): Promise<unknown>;
}

export const OpLogModel = OpLogSchemaModel as unknown as OpLogModelType;
export const DocumentModel = DocumentSchemaModel as unknown as Model<DocumentRecord>;
export const VersionModel = VersionSchemaModel as unknown as VersionModelType;
export const UserModel = UserSchemaModel as unknown as Model<UserRecord>;
