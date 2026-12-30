import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { visualizer } from "rollup-plugin-visualizer";

// The bundle report opens a browser tab, so it only runs on request: `ANALYZE=1 npm run build`.
const analyze = process.env.ANALYZE === "1";

export default defineConfig({
  plugins: [react(), ...(analyze ? [visualizer({ filename: "dist/stats.html", open: true })] : [])],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("react") || id.includes("react-dom") || id.includes("react-router-dom")) {
            return "vendor-react";
          }
          if (id.includes("quill")) return "vendor-quill";
          if (id.includes("socket.io-client")) return "vendor-socket";
          return undefined;
        },
      },
    },
  },
});
