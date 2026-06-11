#!/usr/bin/env node
// CLI shim — runs TS sources via tsx (dev) or dist (built).
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, "..", "dist", "cli.js");

if (existsSync(dist)) {
  const { main } = await import(pathToFileURL(dist).href);
  await main();
} else {
  // dev mode: register tsx loader then import TS directly
  const { register } = await import("tsx/esm/api");
  register();
  const src = join(here, "..", "src", "cli.ts");
  const { main } = await import(pathToFileURL(src).href);
  await main();
}
