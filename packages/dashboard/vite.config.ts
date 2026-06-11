import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createGateMiddleware } from "./server.js";

function codeatlasGate(): Plugin {
  return {
    name: "codeatlas-gate",
    configureServer(server) {
      const projectRoot = process.env.CODEATLAS_PROJECT_ROOT ?? process.cwd();
      const token = process.env.CODEATLAS_TOKEN ?? "dev-token";
      server.middlewares.use(createGateMiddleware({ projectRoot, token }));
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), codeatlasGate()],
  server: { host: "127.0.0.1" },
  worker: { format: "es" },
});
