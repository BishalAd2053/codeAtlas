// The 7-phase analyze state machine (spec §4).
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { z } from "zod";
import {
  IgnoreFilter,
  starterIgnoreContent,
  type Batch,
  type GraphNode,
  type ImportMap,
  type KnowledgeGraph,
  type Layer,
  type ScanResult,
  type ScannedFile,
  type TourStep,
} from "@codeatlas/core";
import {
  detectEntryPoint,
  detectFrameworks,
  detectLanguages,
  loadIgnoreFilter,
  readPrimaryManifest,
  scanFiles,
} from "./scan-project.js";
import { extractImportMap } from "./extract-import-map.js";
import { computeBatches } from "./compute-batches.js";
import { extractStructure } from "./extract-structure.js";
import { mergeGraphs, type RawBatchOutput } from "./merge-graphs.js";
import { applyAutomatedFixes, validateGraph } from "./validate-graph.js";
import { buildFingerprints, writeFingerprints } from "./build-fingerprints.js";
import { computeArchitectureSignals, normalizeLayers } from "./architecture-signals.js";
import { computeTourSignals, normalizeTour } from "./tour-signals.js";
import { costSummary, type LLMLike } from "./llm/client.js";
import { fileAnalyzerPrompt } from "./llm/prompts/file-analyzer.js";
import { architectureAnalyzerPrompt } from "./llm/prompts/architecture-analyzer.js";
import { tourBuilderPrompt } from "./llm/prompts/tour-builder.js";
import { projectDescriberPrompt } from "./llm/prompts/project-describer.js";

const LANGUAGE_CODES: Record<string, string> = {
  english: "en", chinese: "zh", japanese: "ja", korean: "ko", spanish: "es", french: "fr",
  german: "de", italian: "it", portuguese: "pt", russian: "ru", hindi: "hi", nepali: "ne",
  arabic: "ar", dutch: "nl", turkish: "tr", vietnamese: "vi", thai: "th", polish: "pl",
};

export function normalizeLanguage(lang: string): string {
  const l = lang.trim().toLowerCase();
  return LANGUAGE_CODES[l] ?? l;
}

export function languageDirective(langCode: string | undefined): string {
  if (!langCode || langCode === "en") return "";
  return `Generate all textual content (summaries, descriptions, tags, titles) in ${langCode}. Natural native-level phrasing; keep technical terms in English when no standard translation exists.`;
}

export interface AnalyzeOptions {
  root?: string;
  full?: boolean;
  yes?: boolean;
  language?: string;
  maxConcurrency?: number;
  /** Explicit changed-file list (from `update`); forces the incremental path. */
  changedFiles?: string[];
  llm: LLMLike;
  /** test hook: confirm callback for TTY gates; defaults to auto-yes when !TTY */
  confirm?: (question: string) => Promise<boolean>;
}

const batchOutputSchema = z.object({
  nodes: z.array(z.unknown()),
  edges: z.array(z.unknown()),
});

function gitCommitHash(root: string): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return "no-git";
  }
}

function gitChangedFiles(root: string, since: string): string[] | null {
  try {
    const out = execFileSync("git", ["diff", `${since}..HEAD`, "--name-only"], {
      cwd: root,
      encoding: "utf8",
    });
    return out.split("\n").map((l) => l.trim()).filter(Boolean);
  } catch {
    return null;
  }
}

export async function runAnalyze(opts: AnalyzeOptions): Promise<KnowledgeGraph | null> {
  const phaseWarnings: string[] = [];
  const warnOnce = (msg: string) => {
    phaseWarnings.push(msg);
    process.stderr.write(`Warning: ${msg}\n`);
  };

  // ===== Phase 0 — Pre-flight =====
  console.log("[Phase 0/7] Pre-flight...");
  const root = resolve(opts.root ?? process.cwd());
  if (!existsSync(root)) throw new Error(`Not a directory: ${root}`);
  const caDir = join(root, ".codeatlas");
  const interDir = join(caDir, "intermediate");
  await mkdir(interDir, { recursive: true });

  const commit = gitCommitHash(root);
  const graphPath = join(caDir, "knowledge-graph.json");
  const metaPath = join(caDir, "meta.json");
  const configPath = join(caDir, "config.json");

  let config: { outputLanguage?: string; model?: string; maxConcurrency?: number } = {};
  if (existsSync(configPath)) {
    try {
      config = JSON.parse(await readFile(configPath, "utf8"));
    } catch {
      warnOnce("config.json unreadable; using defaults");
    }
  }
  if (opts.language) {
    config.outputLanguage = normalizeLanguage(opts.language);
    await writeFile(configPath, JSON.stringify(config, null, 2), "utf8");
  }
  const LANGUAGE_DIRECTIVE = languageDirective(config.outputLanguage);

  // decision matrix
  let incremental = false;
  let changedFiles: string[] = [];
  let previousGraph: KnowledgeGraph | null = null;
  if (!opts.full && opts.changedFiles?.length && existsSync(graphPath)) {
    try {
      previousGraph = JSON.parse(await readFile(graphPath, "utf8"));
      incremental = true;
      changedFiles = opts.changedFiles ?? [];
      console.log(`Incremental analysis: ${changedFiles.length} changed file(s) (from update plan)`);
    } catch {
      warnOnce("existing graph unreadable; running full analysis");
    }
  } else if (!opts.full && existsSync(graphPath) && existsSync(metaPath)) {
    try {
      const meta = JSON.parse(await readFile(metaPath, "utf8"));
      previousGraph = JSON.parse(await readFile(graphPath, "utf8"));
      if (meta.gitCommitHash === commit && commit !== "no-git") {
        console.log("Graph is up to date (same commit). Use --full to force a rebuild.");
        return previousGraph;
      }
      const changed = commit !== "no-git" ? gitChangedFiles(root, meta.gitCommitHash) : null;
      if (changed && changed.length > 0 && previousGraph) {
        incremental = true;
        changedFiles = changed;
        console.log(`Incremental analysis: ${changed.length} changed file(s) since ${String(meta.gitCommitHash).slice(0, 8)}`);
      }
    } catch {
      warnOnce("existing graph/meta unreadable; running full analysis");
    }
  }

  // ===== Phase 0.5 — Ignore configuration =====
  const ignorePath = join(caDir, ".codeatlasignore");
  if (!existsSync(ignorePath)) {
    const giPath = join(root, ".gitignore");
    const giLines = existsSync(giPath) ? (await readFile(giPath, "utf8")).split("\n") : [];
    const detected: string[] = [];
    for (const d of ["tests", "test", "docs", "fixtures", "migrations"])
      if (existsSync(join(root, d))) detected.push(d);
    await writeFile(ignorePath, starterIgnoreContent(giLines, detected), "utf8");
    console.log(`Created starter ${ignorePath}`);
    if (!opts.yes && process.stdout.isTTY && opts.confirm) {
      const ok = await opts.confirm("Review .codeatlas/.codeatlasignore now, then continue?");
      if (!ok) {
        console.log("Aborted for ignore-file review. Re-run when ready.");
        return null;
      }
    }
  }
  const filter = loadIgnoreFilter(root);

  // ===== Phase 1 — SCAN =====
  console.log("[Phase 1/7] Scanning project...");
  const scanResultPath = join(interDir, "scan-result.json");
  let scan: ScanResult;
  const { files, filteredByIgnore } = await scanFiles(root, filter);
  const filePaths = files.map((f) => f.path);
  const importMap = await extractImportMap(root, files);

  // project description: deterministic + one LLM call
  const readmePath = ["README.md", "readme.md", "README.rst"].map((r) => join(root, r)).find(existsSync);
  const readmeHead = readmePath ? (await readFile(readmePath, "utf8")).slice(0, 3000) : "";
  const manifest = readPrimaryManifest(root);
  const detFrameworks = detectFrameworks(root, filePaths);
  let name = basename(root);
  let description = "";
  let frameworks = detFrameworks;
  try {
    const desc = await opts.llm.callForJSON(
      projectDescriberPrompt(readmeHead, manifest?.name ?? "none", manifest?.content ?? ""),
      z.object({
        name: z.string(),
        description: z.string(),
        frameworks: z.array(z.string()).default([]),
      }),
      { phase: "scan" },
    );
    if (desc.name) name = desc.name;
    description = desc.description;
    frameworks = [...new Set([...detFrameworks, ...(desc.frameworks ?? [])])].sort();
  } catch (err) {
    warnOnce(`project-describer LLM call failed (${err instanceof Error ? err.message : err}); using deterministic detection only`);
  }

  scan = {
    name,
    description,
    languages: detectLanguages(files),
    frameworks,
    files,
    totalFiles: files.length,
    filteredByIgnore,
    importMap,
  };
  await writeFile(scanResultPath, JSON.stringify(scan, null, 2), "utf8");
  console.log(`  ${scan.totalFiles} files (${filteredByIgnore} ignored)`);

  if (scan.totalFiles > 400 && !opts.yes) {
    const ok = opts.confirm
      ? await opts.confirm(`${scan.totalFiles} files will be analyzed — this costs LLM tokens and time. Continue?`)
      : false;
    if (!ok) {
      console.log("Aborted. Re-run with --yes to skip this gate.");
      return null;
    }
  }

  // ===== Phase 1.5 — BATCH =====
  console.log("[Phase 2/7] Computing batches...");
  const allBatches = await computeBatches(root, files, importMap);
  await writeFile(join(interDir, "batches.json"), JSON.stringify(allBatches, null, 2), "utf8");
  console.log(`  ${allBatches.length} batches`);

  // incremental: filter to batches containing changed files (batchIndex keeps full numbering)
  let batchesToRun: Batch[] = allBatches;
  if (incremental) {
    const changedSet = new Set(changedFiles.map((p) => p.replace(/\\/g, "/")));
    batchesToRun = allBatches.filter((b) => b.files.some((f) => changedSet.has(f.path)));
    console.log(`  incremental: re-analyzing ${batchesToRun.length}/${allBatches.length} batches`);
  }

  // ===== Phase 2 — ANALYZE =====
  console.log("[Phase 3/7] Analyzing batches with LLM...");
  const batchOutputs: RawBatchOutput[] = [];
  let done = 0;
  await Promise.all(
    batchesToRun.map(async (batch) => {
      try {
        const { structures, sources } = await extractStructure(root, batch);
        const prompt = fileAnalyzerPrompt({
          projectName: scan.name,
          projectDescription: scan.description,
          languages: scan.languages,
          languageDirective: LANGUAGE_DIRECTIVE,
          files: batch.files,
          structures,
          batchImportData: batch.batchImportData,
          neighborMap: batch.neighborMap,
          sources,
        });
        const out = await opts.llm.callForJSON(prompt, batchOutputSchema, { phase: "analyze" });
        await writeFile(join(interDir, `batch-${batch.batchIndex}.json`), JSON.stringify(out, null, 2), "utf8");
        if (!existsSync(join(interDir, `batch-${batch.batchIndex}.json`)))
          throw new Error(`batch-${batch.batchIndex}.json was not written`);
        // post-call deterministic check (log only; recovery pass fixes)
        const expected = Object.values(batch.batchImportData).reduce((a, b) => a + b.length, 0);
        const got = (out.edges as { type?: string }[]).filter((e) => e?.type === "imports").length;
        if (got !== expected)
          process.stderr.write(`Info: batch ${batch.batchIndex} imports edge count ${got} != expected ${expected} (recovery pass will fix)\n`);
        batchOutputs.push(out);
      } catch (err) {
        warnOnce(`batch ${batch.batchIndex} analysis failed: ${err instanceof Error ? err.message : err} — skipped (partial results saved)`);
      } finally {
        done++;
        console.log(`  batch ${done}/${batchesToRun.length} done`);
      }
    }),
  );

  // incremental: prune old nodes for changed files, keep the rest as a synthetic batch
  if (incremental && previousGraph) {
    const changedSet = new Set(changedFiles.map((p) => p.replace(/\\/g, "/")));
    const rerunPaths = new Set(batchesToRun.flatMap((b) => b.files.map((f) => f.path)));
    const keepNodes = previousGraph.nodes.filter(
      (n) => !n.filePath || (!changedSet.has(n.filePath) && !rerunPaths.has(n.filePath)),
    );
    const keepIds = new Set(keepNodes.map((n) => n.id));
    const keepEdges = previousGraph.edges.filter((e) => keepIds.has(e.source) && keepIds.has(e.target));
    const existing: RawBatchOutput = { nodes: keepNodes, edges: keepEdges };
    await writeFile(join(interDir, "batch-existing.json"), JSON.stringify(existing, null, 2), "utf8");
    batchOutputs.unshift(existing);
  }

  const merged = mergeGraphs(batchOutputs, importMap, scan.name);
  await writeFile(join(interDir, "assembled-graph.json"), JSON.stringify(merged, null, 2), "utf8");
  phaseWarnings.push(...merged.report.warnings);

  if (merged.nodes.length === 0) {
    warnOnce("no nodes produced — all batches failed. Saving nothing.");
    return null;
  }

  // ===== Phase 3 — ARCHITECTURE =====
  console.log("[Phase 4/7] Architecture layers...");
  const archSignals = computeArchitectureSignals(merged.nodes, merged.edges, importMap);
  const fileLevelNodes = merged.nodes
    .filter((n) => n.type !== "function" && n.type !== "class")
    .map((n) => ({ id: n.id, type: n.type, name: n.name, filePath: n.filePath, summary: n.summary, tags: n.tags }));
  let layers: Layer[];
  try {
    const rawLayers = await opts.llm.callForJSON(
      architectureAnalyzerPrompt({
        languageDirective: LANGUAGE_DIRECTIVE,
        signals: archSignals,
        fileLevelNodes,
        previousLayers: incremental && previousGraph ? previousGraph.layers.map((l) => ({ id: l.id, name: l.name })) : undefined,
      }),
      z.unknown(),
      { phase: "architecture", strong: true },
    );
    layers = normalizeLayers(rawLayers, merged.nodes);
  } catch (err) {
    warnOnce(`architecture LLM call failed (${err instanceof Error ? err.message : err}); using directory-based fallback layers`);
    layers = normalizeLayers([], merged.nodes); // everything -> "Other"
  }
  await writeFile(join(interDir, "layers.json"), JSON.stringify(layers, null, 2), "utf8");

  // ===== Phase 4 — TOUR =====
  console.log("[Phase 5/7] Guided tour...");
  const codePaths = files.filter((f) => f.fileCategory === "code").map((f) => f.path);
  const tourSignals = computeTourSignals(merged.nodes, importMap, codePaths);
  let tour: TourStep[] = [];
  try {
    const rawTour = await opts.llm.callForJSON(
      tourBuilderPrompt({
        languageDirective: LANGUAGE_DIRECTIVE,
        signals: tourSignals,
        nodes: fileLevelNodes.map((n) => ({ id: n.id, name: n.name, summary: n.summary })),
        layers: layers.map((l) => ({ id: l.id, name: l.name })),
        readmeHead,
      }),
      z.unknown(),
      { phase: "tour", strong: true },
    );
    tour = normalizeTour(rawTour, merged.nodes);
  } catch (err) {
    warnOnce(`tour LLM call failed (${err instanceof Error ? err.message : err}); graph saved without a tour`);
  }
  await writeFile(join(interDir, "tour.json"), JSON.stringify(tour, null, 2), "utf8");

  // ===== Phase 5 — VALIDATE =====
  console.log("[Phase 6/7] Validating...");
  let graph: KnowledgeGraph = {
    version: "1.0.0",
    project: {
      name: scan.name,
      description: scan.description,
      languages: scan.languages,
      frameworks: scan.frameworks,
      analyzedAt: new Date().toISOString(),
      gitCommitHash: commit,
    },
    nodes: merged.nodes,
    edges: merged.edges,
    layers,
    tour,
  };
  let result = validateGraph(graph);
  if (result.issues.length > 0) {
    process.stderr.write(`Info: ${result.issues.length} critical issue(s); applying automated fixes\n`);
    graph = applyAutomatedFixes(graph);
    // re-assert layer invariant after fixes
    graph.layers = normalizeLayers(graph.layers, graph.nodes);
    result = validateGraph(graph);
  }
  const validationPassed = result.issues.length === 0;
  if (!validationPassed)
    warnOnce(`graph saved with ${result.issues.length} unresolved critical issue(s); dashboard auto-launch skipped`);
  await writeFile(join(interDir, "review.json"), JSON.stringify(result, null, 2), "utf8");

  // ===== Phase 6 — SAVE =====
  console.log("[Phase 7/7] Saving...");
  await writeFile(graphPath, JSON.stringify(graph, null, 2), "utf8");

  // fingerprints BEFORE meta.json (spec §12.5)
  const fps = await buildFingerprints(root, files, commit);
  await writeFingerprints(root, fps);

  await writeFile(
    metaPath,
    JSON.stringify(
      { lastAnalyzedAt: graph.project.analyzedAt, gitCommitHash: commit, version: "1.0.0", analyzedFiles: files.length },
      null,
      2,
    ),
    "utf8",
  );

  // clean intermediate except scan-result.json
  for (const f of await readdir(interDir)) {
    if (f === "scan-result.json") continue;
    await rm(join(interDir, f), { force: true });
  }

  // summary
  const byCat: Record<string, number> = {};
  for (const f of files) byCat[f.fileCategory] = (byCat[f.fileCategory] ?? 0) + 1;
  console.log("\n=== Summary ===");
  console.log(`Files by category: ${JSON.stringify(byCat)}`);
  console.log(`Nodes by type: ${JSON.stringify(result.stats.nodesByType)}`);
  console.log(`Edges by type: ${JSON.stringify(result.stats.edgesByType)}`);
  console.log(`Layers: ${graph.layers.map((l) => l.name).join(", ")}`);
  console.log(`Tour: ${graph.tour.length} steps`);
  if (phaseWarnings.length) {
    console.log(`\nWarnings (${phaseWarnings.length}):`);
    for (const w of phaseWarnings) console.log(`  - ${w}`);
  }
  if (result.warnings.length) console.log(`Validation warnings: ${result.warnings.length}`);
  console.log(`\nOutput: ${graphPath}`);
  console.log(costSummary(opts.llm.cost, opts.llm.model));
  if (validationPassed) console.log("\nRun `codeatlas dashboard` to explore the graph.");

  return graph;
}
