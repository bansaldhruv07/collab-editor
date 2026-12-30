import { defineConfig } from "tsup";

// Dual output: the server is CommonJS, the Vite client is ESM.
export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  sourcemap: true,
});
