import { defineConfig } from "vite";
import { resolve } from "path";

export default defineConfig({
  root: "src/client",
  build: {
    outDir: "../../dist/client",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        display: resolve(__dirname, "src/client/display/index.html"),
        controller: resolve(__dirname, "src/client/controller/index.html"),
      },
    },
  },
  server: {
    port: 5175,
    fs: { allow: [resolve(__dirname, "src")] },
    proxy: {
      "/api": { target: "http://localhost:3002", changeOrigin: true },
      "/ws": { target: "ws://localhost:3002", ws: true },
    },
  },
});
