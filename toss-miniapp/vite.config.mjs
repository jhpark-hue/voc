import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { id } from "./target.mjs";
if (!/^atena-(jobfit|voice|thinkstep|ptdiary)$/.test(id))
  throw Error("Unknown app");
export default defineConfig({
  server: {
    host: "127.0.0.1",
    proxy:
      process.env.VITE_PRIVATE_TRIAL === "1"
        ? {
            "/trial": {
              target: "http://127.0.0.1:18181",
              rewrite: (path) => path.replace(/^\/trial/, ""),
            },
          }
        : {},
  },
  build: { chunkSizeWarningLimit: 1500 },
});
