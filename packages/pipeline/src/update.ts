// `codeatlas update` — fingerprint-based incremental update (spec §8).
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  classifyChange,
  classifyUpdate,
  type FileChangeKind,
  type FingerprintsFile,
} from "@codeatlas/core";
import { loadIgnoreFilter, scanFiles } from "./scan-project.js";
import { buildFingerprints, writeFingerprints } from "./build-fingerprints.js";
import { runAnalyze, type AnalyzeOptions } from "./orchestrator.js";
import type { LLMLike } from "./llm/client.js";

export async function runUpdate(opts: { root?: string; llm: LLMLike; yes?: boolean }): Promise<void> {
  const root = resolve(opts.root ?? process.cwd());
  const caDir = join(root, ".codeatlas");
  const fpPath = join(caDir, "fingerprints.json");
  const metaPath = join(caDir, "meta.json");
  if (!existsSync(fpPath) || !existsSync(metaPath)) {
    console.log("No baseline found — running full analysis.");
    await runAnalyze({ root, full: true, yes: opts.yes, llm: opts.llm } as AnalyzeOptions);
    return;
  }

  const baseline: FingerprintsFile = JSON.parse(await readFile(fpPath, "utf8"));
  const filter = loadIgnoreFilter(root);
  const { files } = await scanFiles(root, filter);
  const fresh = await buildFingerprints(root, files, baseline.gitCommitHash);

  const changes: Record<string, FileChangeKind> = {};
  const allPaths = new Set([...Object.keys(baseline.files), ...Object.keys(fresh.files)]);
  for (const p of [...allPaths].sort()) {
    const kind = classifyChange(baseline.files[p], fresh.files[p]);
    if (kind !== "NONE") changes[p] = kind;
  }
  const summary = classifyUpdate(changes, Object.keys(baseline.files).length);
  const cosmetic = summary.cosmeticFiles.length;
  console.log(
    `Update plan: ${summary.plan} (${summary.structuralFiles.length} structural, ${cosmetic} cosmetic, ${summary.addedFiles.length} added, ${summary.deletedFiles.length} deleted)`,
  );

  if (summary.plan === "SKIP") {
    // fingerprints BEFORE meta.json
    await writeFingerprints(root, fresh);
    const meta = JSON.parse(await readFile(metaPath, "utf8"));
    meta.lastAnalyzedAt = new Date().toISOString();
    await writeFile(metaPath, JSON.stringify(meta, null, 2), "utf8");
    console.log(
      cosmetic > 0
        ? `Only cosmetic changes — re-analysis skipped, zero LLM cost.`
        : "No changes — nothing to do.",
    );
    return;
  }

  // PARTIAL/ARCHITECTURE/FULL all flow through runAnalyze; the orchestrator's
  // incremental path re-analyzes only batches containing changed files.
  const changedList = [...summary.structuralFiles, ...summary.addedFiles, ...summary.deletedFiles];
  await runAnalyze({
    root,
    full: summary.plan === "FULL_UPDATE",
    yes: opts.yes ?? true,
    changedFiles: summary.plan === "FULL_UPDATE" ? undefined : changedList,
    llm: opts.llm,
  } as AnalyzeOptions);
}
