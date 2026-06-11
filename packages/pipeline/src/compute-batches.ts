// Phase 1.5 BATCH — Louvain community batching + neighborMap (spec §4 phase 1.5).
// Everything deterministic: stable sorts, byte-identical reruns.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { UndirectedGraph } from "graphology";
import louvainModule from "graphology-communities-louvain";

// NodeNext interop: the CJS default export is the callable itself at runtime.
const louvain = louvainModule as unknown as (
  graph: unknown,
  options?: { rng?: () => number },
) => Record<string, number>;
import {
  registry,
  type Batch,
  type ImportMap,
  type NeighborInfo,
  type ScannedFile,
} from "@codeatlas/core";
import { mapLimit } from "./scan-project.js";

const MAX_CODE_BATCH = 35;
const MIN_MERGEABLE = 3;
const MAX_MISC_POOL = 25;
const MAX_NONCODE_BATCH = 20;
const MAX_NEIGHBORS = 50;

function dirOf(p: string): string {
  const i = p.lastIndexOf("/");
  return i >= 0 ? p.slice(0, i) : ".";
}

interface ProtoBatch {
  files: ScannedFile[];
  kind: Batch["kind"];
  mergeable: boolean;
}

/** Louvain communities over the import graph; deterministic fallback to alphabetical chunks. */
export function computeCodeCommunities(
  codeFiles: ScannedFile[],
  importMap: ImportMap,
): ScannedFile[][] {
  const byPath = new Map(codeFiles.map((f) => [f.path, f]));
  if (codeFiles.length === 0) return [];

  let communities: Map<string, number>;
  try {
    if (process.env.CODEATLAS_FORCE_LOUVAIN_FAIL === "1")
      throw new Error("forced Louvain failure (test flag)");
    const g = new UndirectedGraph();
    for (const f of codeFiles) g.addNode(f.path);
    for (const [src, targets] of Object.entries(importMap)) {
      if (!byPath.has(src)) continue;
      for (const t of targets) {
        if (!byPath.has(t) || t === src) continue;
        if (!g.hasEdge(src, t)) g.addEdge(src, t);
      }
    }
    const assignment = louvain(g, { rng: () => 0.5 });
    communities = new Map(Object.entries(assignment));
  } catch (err) {
    process.stderr.write(
      `Warning: Louvain community detection failed (${err instanceof Error ? err.message : String(err)}); falling back to alphabetical chunks of 12\n`,
    );
    const sorted = [...codeFiles].sort((a, b) => a.path.localeCompare(b.path));
    const chunks: ScannedFile[][] = [];
    for (let i = 0; i < sorted.length; i += 12) chunks.push(sorted.slice(i, i + 12));
    return chunks;
  }

  // group by community; deterministic order = community key sorted by its smallest member path
  const groups = new Map<number, ScannedFile[]>();
  for (const f of [...codeFiles].sort((a, b) => a.path.localeCompare(b.path))) {
    const c = communities.get(f.path) ?? -1;
    const arr = groups.get(c) ?? [];
    arr.push(f);
    groups.set(c, arr);
  }
  const ordered = [...groups.values()].sort((a, b) => a[0].path.localeCompare(b[0].path));

  // split big communities alphabetically into chunks <= 35
  const result: ScannedFile[][] = [];
  for (const group of ordered) {
    if (group.length <= MAX_CODE_BATCH) result.push(group);
    else for (let i = 0; i < group.length; i += MAX_CODE_BATCH) result.push(group.slice(i, i + MAX_CODE_BATCH));
  }
  return result;
}

/** Pool tiny mergeable batches into "misc" batches of <= 25. */
function poolSmall(batches: ProtoBatch[]): ProtoBatch[] {
  const keep: ProtoBatch[] = [];
  const pool: ScannedFile[] = [];
  for (const b of batches) {
    if (b.mergeable && b.files.length < MIN_MERGEABLE) pool.push(...b.files);
    else keep.push(b);
  }
  pool.sort((a, b) => a.path.localeCompare(b.path));
  for (let i = 0; i < pool.length; i += MAX_MISC_POOL)
    keep.push({ files: pool.slice(i, i + MAX_MISC_POOL), kind: "misc", mergeable: true });
  return keep;
}

/** Non-code batching per spec rules A–D. */
function nonCodeBatches(files: ScannedFile[]): ProtoBatch[] {
  const batches: ProtoBatch[] = [];
  const used = new Set<string>();

  // A: per-directory Dockerfile clusters
  const dockerDirs = new Map<string, ScannedFile[]>();
  for (const f of files) {
    const base = f.path.split("/").pop()!.toLowerCase();
    if (base.startsWith("dockerfile") || base.startsWith("docker-compose.") || base === ".dockerignore") {
      const d = dirOf(f.path);
      const arr = dockerDirs.get(d) ?? [];
      arr.push(f);
      dockerDirs.set(d, arr);
      used.add(f.path);
    }
  }
  for (const [, arr] of [...dockerDirs.entries()].sort((a, b) => a[0].localeCompare(b[0])))
    batches.push({ files: arr.sort((a, b) => a.path.localeCompare(b.path)), kind: "docker", mergeable: false });

  // B: workflows
  const workflows = files.filter((f) => f.path.startsWith(".github/workflows/") && !used.has(f.path));
  if (workflows.length) {
    workflows.forEach((f) => used.add(f.path));
    batches.push({ files: workflows.sort((a, b) => a.path.localeCompare(b.path)), kind: "workflow", mergeable: false });
  }

  // C: SQL per migrations dir
  const sqlDirs = new Map<string, ScannedFile[]>();
  for (const f of files) {
    if (used.has(f.path) || !f.path.endsWith(".sql")) continue;
    if (f.path.split("/").some((seg) => seg.toLowerCase().includes("migration"))) {
      const d = dirOf(f.path);
      const arr = sqlDirs.get(d) ?? [];
      arr.push(f);
      sqlDirs.set(d, arr);
      used.add(f.path);
    }
  }
  for (const [, arr] of [...sqlDirs.entries()].sort((a, b) => a[0].localeCompare(b[0])))
    batches.push({ files: arr.sort((a, b) => a.path.localeCompare(b.path)), kind: "sql", mergeable: false });

  // D: rest grouped by parent dir, max 20, mergeable
  const rest = new Map<string, ScannedFile[]>();
  for (const f of files) {
    if (used.has(f.path)) continue;
    const d = dirOf(f.path);
    const arr = rest.get(d) ?? [];
    arr.push(f);
    rest.set(d, arr);
  }
  for (const [, arr] of [...rest.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const sorted = arr.sort((a, b) => a.path.localeCompare(b.path));
    for (let i = 0; i < sorted.length; i += MAX_NONCODE_BATCH)
      batches.push({ files: sorted.slice(i, i + MAX_NONCODE_BATCH), kind: "misc", mergeable: true });
  }
  return batches;
}

/** Extract exported symbol names for neighbor files (deterministic, via tree-sitter). */
async function exportedSymbols(root: string, paths: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  await mapLimit(paths, 16, async (p) => {
    try {
      const content = await readFile(join(root, p), "utf8");
      const s = await registry.analyzeFile(p, content);
      out.set(p, s.exports.map((e) => e.name).sort());
    } catch {
      out.set(p, []);
    }
  });
  return out;
}

export async function computeBatches(
  root: string,
  files: ScannedFile[],
  importMap: ImportMap,
): Promise<Batch[]> {
  const codeFiles = files
    .filter((f) => f.fileCategory === "code" || f.fileCategory === "script" || f.fileCategory === "markup")
    .sort((a, b) => a.path.localeCompare(b.path));
  const nonCode = files
    .filter((f) => !codeFiles.includes(f))
    .sort((a, b) => a.path.localeCompare(b.path));

  let proto: ProtoBatch[] = computeCodeCommunities(codeFiles, importMap).map((group) => ({
    files: group,
    kind: "code" as const,
    mergeable: true,
  }));
  proto = poolSmall(proto);
  proto.push(...nonCodeBatches(nonCode));

  // batch index by deterministic order: code first (already ordered), then non-code
  const fileToBatch = new Map<string, number>();
  proto.forEach((b, i) => b.files.forEach((f) => fileToBatch.set(f.path, i)));

  // reverse import map for imported-by
  const importedBy = new Map<string, string[]>();
  for (const [src, targets] of Object.entries(importMap))
    for (const t of targets) {
      const arr = importedBy.get(t) ?? [];
      arr.push(src);
      importedBy.set(t, arr);
    }

  // total degree for neighbor ranking
  const degree = new Map<string, number>();
  for (const [src, targets] of Object.entries(importMap)) {
    degree.set(src, (degree.get(src) ?? 0) + targets.length);
    for (const t of targets) degree.set(t, (degree.get(t) ?? 0) + 1);
  }

  // collect all cross-batch neighbor paths needing symbol extraction
  const neighborPaths = new Set<string>();
  for (const b of proto) {
    const inBatch = new Set(b.files.map((f) => f.path));
    for (const f of b.files) {
      for (const t of importMap[f.path] ?? []) if (!inBatch.has(t)) neighborPaths.add(t);
      for (const s of importedBy.get(f.path) ?? []) if (!inBatch.has(s)) neighborPaths.add(s);
    }
  }
  const symbols = await exportedSymbols(root, [...neighborPaths].sort());

  const batches: Batch[] = proto.map((b, batchIndex) => {
    const inBatch = new Set(b.files.map((f) => f.path));
    const batchImportData: ImportMap = {};
    const neighborMap: Record<string, NeighborInfo[]> = {};
    for (const f of b.files) {
      batchImportData[f.path] = importMap[f.path] ?? [];
      const neigh = new Set<string>();
      for (const t of importMap[f.path] ?? []) if (!inBatch.has(t)) neigh.add(t);
      for (const s of importedBy.get(f.path) ?? []) if (!inBatch.has(s)) neigh.add(s);
      const ranked = [...neigh]
        .sort((a, b2) => (degree.get(b2) ?? 0) - (degree.get(a) ?? 0) || a.localeCompare(b2))
        .slice(0, MAX_NEIGHBORS);
      neighborMap[f.path] = ranked.map((p) => ({
        path: p,
        batchIndex: fileToBatch.get(p) ?? -1,
        symbols: symbols.get(p) ?? [],
      }));
    }
    return { batchIndex, files: b.files, kind: b.kind, mergeable: b.mergeable, batchImportData, neighborMap };
  });

  return batches;
}
