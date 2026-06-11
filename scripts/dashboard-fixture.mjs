// Launch the dashboard against the fixture graph (dev/preview helper).
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..");
const child = spawn(
  process.platform === "win32" ? "npx.cmd" : "npx",
  ["vite", "--port", "5199", "--strictPort"],
  {
    cwd: join(repo, "packages", "dashboard"),
    stdio: "inherit",
    shell: process.platform === "win32",
    env: {
      ...process.env,
      CODEATLAS_PROJECT_ROOT: join(repo, "fixtures", "sample-app"),
      CODEATLAS_TOKEN: "preview-token",
    },
  },
);
child.on("exit", (code) => process.exit(code ?? 0));
