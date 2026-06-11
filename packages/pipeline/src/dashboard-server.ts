// `codeatlas dashboard` — launch the Vite dev server with the token gate.
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));

export async function runDashboard(projectRoot: string, port: number): Promise<void> {
  const graphPath = join(projectRoot, ".codeatlas", "knowledge-graph.json");
  if (!existsSync(graphPath)) {
    console.error(`No graph at ${graphPath} — run \`codeatlas analyze\` first.`);
    process.exitCode = 1;
    return;
  }
  const token = randomBytes(16).toString("hex");
  const dashboardDir = join(here, "..", "..", "dashboard");
  console.log(`Dashboard: http://127.0.0.1:${port}?token=${token}`);
  const child = spawn(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["vite", "--port", String(port), "--strictPort"],
    {
      cwd: dashboardDir,
      stdio: "inherit",
      shell: process.platform === "win32",
      env: { ...process.env, CODEATLAS_PROJECT_ROOT: projectRoot, CODEATLAS_TOKEN: token },
    },
  );
  await new Promise<void>((resolve) => child.on("exit", () => resolve()));
}
