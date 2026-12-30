import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.{ts,mts}"],
    globalSetup: ["./test/globalSetup.mts"],
    setupFiles: ["./test/setup.ts"],
    pool: "forks",
    testTimeout: 20_000,
    // The very first run downloads a mongod binary, which can be slow.
    hookTimeout: 180_000,
  },
});
