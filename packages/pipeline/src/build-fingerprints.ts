// Phase 6 step 2 — build the structural fingerprint baseline (MUST run before meta.json).
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  buildFingerprint,
  registry,
  type FingerprintsFile,
  type ScannedFile,
} from "@codeatlas/core";
import { mapLimit } from "./scan-project.js";

export async function buildFingerprints(
  root: string,
  files: ScannedFile[],
  gitCommitHash: string,
): Promise<FingerprintsFile> {
  const out: FingerprintsFile = {
    gitCommitHash,
    generatedAt: new Date().toISOString(),
    files: {},
  };
  const results = await mapLimit(files, 32, async (f) => {
    try {
      const content = await readFile(join(root, f.path), "utf8");
      const structure = f.fileCategory === "code" ? await registry.analyzeFile(f.path, content) : null;
      return buildFingerprint(f.path, content, structure);
    } catch (err) {
      process.stderr.write(`Warning: fingerprint failed for ${f.path}: ${String(err)}\n`);
      return null;
    }
  });
  for (const fp of results) if (fp) out.files[fp.filePath] = fp;
  // deterministic key order
  const sorted: FingerprintsFile = { ...out, files: {} };
  for (const k of Object.keys(out.files).sort()) sorted.files[k] = out.files[k];
  return sorted;
}

export async function writeFingerprints(root: string, fps: FingerprintsFile): Promise<void> {
  await writeFile(join(root, ".codeatlas", "fingerprints.json"), JSON.stringify(fps, null, 2), "utf8");
}
