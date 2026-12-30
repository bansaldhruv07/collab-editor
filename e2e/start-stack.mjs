// Starts everything the browser tests need, on throwaway resources, and keeps running until killed:
//   1. an in-memory MongoDB (never your real database)
//   2. the real server (port 5055) with throwaway secrets
//   3. the real client, built against that server and served on port 4173
// Playwright launches this through `webServer` in playwright.config.ts.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const requireFromServer = createRequire(`${root}server/package.json`);
const { MongoMemoryServer } = requireFromServer("mongodb-memory-server");

const SERVER_PORT = "5055";
const CLIENT_PORT = "4173";
const children = [];

const mongo = await MongoMemoryServer.create();
const mongoUri = `${mongo.getUri()}e2e`;

const shutdown = async () => {
  for (const child of children) child.kill();
  await mongo.stop();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

function run(command, args, options) {
  const child = spawn(command, args, { stdio: "inherit", shell: true, cwd: root, ...options });
  children.push(child);
  return child;
}

run("npx", ["tsx", "server/index.js"], {
  env: {
    ...process.env,
    PORT: SERVER_PORT,
    NODE_ENV: "test",
    MONGODB_URI: mongoUri,
    JWT_SECRET: "e2e-throwaway-secret-not-real",
    CLIENT_URL: `http://localhost:${CLIENT_PORT}`,
    RATE_LIMIT_API_MAX: "100000",
    RATE_LIMIT_AUTH_MAX: "100000",
  },
});

const build = spawn("npm", ["run", "build", "-w", "collab-editor"], {
  stdio: "inherit",
  shell: true,
  cwd: root,
  env: {
    ...process.env,
    VITE_API_URL: `http://localhost:${SERVER_PORT}/api`,
    VITE_SOCKET_URL: `http://localhost:${SERVER_PORT}`,
  },
});
await new Promise((resolve, reject) => {
  build.on("exit", (code) =>
    code === 0 ? resolve() : reject(new Error(`client build failed (${String(code)})`)),
  );
});

run("npx", ["vite", "preview", "--port", CLIENT_PORT, "--strictPort"], {
  cwd: `${root}client/collab-editor`,
});
