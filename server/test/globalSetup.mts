import { MongoMemoryServer } from "mongodb-memory-server";
import type { TestProject } from "vitest/node";

let mongod: MongoMemoryServer | undefined;

// One throwaway MongoDB for the whole run; each test file gets its own database inside it.
export async function setup(project: TestProject): Promise<void> {
  mongod = await MongoMemoryServer.create();
  project.provide("mongoBaseUri", mongod.getUri());
}

export async function teardown(): Promise<void> {
  await mongod?.stop();
}

declare module "vitest" {
  export interface ProvidedContext {
    mongoBaseUri: string;
  }
}
