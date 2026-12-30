import { once } from "node:events";
import type { RequestListener } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { io as connectSocket, type Socket } from "socket.io-client";

// The server is plain CommonJS. Loading it with native require (not Vite's import) keeps ONE copy of
// every module; mixing both makes Mongoose register each model twice and throw.
const requireJs = createRequire(__filename);
// Lets native `require` load the TypeScript files under src/ (the same hook `npm run dev` uses).
requireJs("tsx/cjs");

interface Doc {
  content: string;
  htmlContent: string;
}
export interface DocumentModel {
  create(data: object): Promise<{ _id: unknown }>;
  findById(id: unknown): Promise<Doc | null>;
  findByIdAndUpdate(id: unknown, update: object): Promise<unknown>;
}
export const Document = requireJs("../models/Document.js") as DocumentModel;
const Version = requireJs("../models/Version.js") as {
  find(filter: object): { sort(spec: object): Promise<{ _id: unknown; label: string }[]> };
};
/** A document's saved versions, oldest first. */
export const versionsOf = async (documentId: unknown) =>
  Version.find({ documentId }).sort({ savedAt: 1, _id: 1 });
/** Loads a server module through native require so tests see the SAME instance the running server uses. */
export const loadServerModule = (relativePath: string): unknown => requireJs(relativePath);
export const cleanupTrash = requireJs("../jobs/cleanupTrash.js") as () => Promise<void>;
const User = requireJs("../models/User.js") as { create(data: object): Promise<{ _id: unknown }> };

export interface TestApp {
  // `app` comes from untyped JS; supertest accepts it as-is.
  app: RequestListener;
  baseUrl: string;
  stop: () => Promise<void>;
}

/** Boots the real server (index.js) on a random port against the throwaway test database. */
export async function startApp(): Promise<TestApp> {
  const { app, server, io } = requireJs("../index.js") as {
    app: RequestListener;
    server: import("node:http").Server;
    io: { close(): Promise<void> };
  };
  await mongoose.connection.asPromise();
  if (!server.listening) await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return {
    app,
    baseUrl: `http://127.0.0.1:${String(port)}`,
    stop: async () => {
      await io.close();
      await mongoose.disconnect();
    },
  };
}

export interface TestUser {
  id: string;
  name: string;
  email: string;
  token: string;
}

let counter = 0;

/** Creates a user straight in the database (skips the rate-limited register route). */
export async function createUser(name: string): Promise<TestUser> {
  counter += 1;
  const email = `${name.toLowerCase()}${String(counter)}@test.local`;
  const user = await User.create({ name, email, password: "password123" });
  const id = String(user._id);
  const secret = process.env.JWT_SECRET ?? "";
  return { id, name, email, token: jwt.sign({ id }, secret, { expiresIn: "1h" }) };
}

export const bearer = (user: TestUser): [string, string] => [
  "Authorization",
  `Bearer ${user.token}`,
];

export function openSocket(baseUrl: string, token?: string): Socket {
  return connectSocket(baseUrl, {
    auth: token === undefined ? {} : { token },
    transports: ["websocket"],
    reconnection: false,
  });
}

/** Resolves with the first payload of `event`, or rejects after `ms` (so tests never hang). */
export function nextEvent<T = unknown>(socket: Socket, event: string, ms = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`timed out waiting for "${event}"`));
    }, ms);
    const onEvent = (payload: T): void => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(event, onEvent);
  });
}

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Asserts that `event` does NOT arrive within `ms`. Used to prove a message was blocked. */
export async function expectNoEvent(socket: Socket, event: string, ms = 400): Promise<void> {
  const hits: unknown[] = [];
  const record = (payload: unknown): void => {
    hits.push(payload);
  };
  socket.on(event, record);
  await sleep(ms);
  socket.off(event, record);
  if (hits.length > 0) throw new Error(`unexpected "${event}" event`);
}
