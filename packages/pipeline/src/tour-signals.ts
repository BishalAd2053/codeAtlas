// Phase 4 deterministic tour signals + defensive tour normalization (spec §4 phase 4).
import {
  FILE_LEVEL_NODE_TYPES,
  type GraphNode,
  type ImportMap,
  type TourStep,
} from "@codeatlas/core";
import { isTestFile } from "./architecture-signals.js";

const ENTRY_NAMES = new Set([
  "index.ts", "main.ts", "App.tsx", "index.js", "main.py", "manage.py", "app.py", "main.go", "Program.cs", "Application.java",
]);

export interface TourSignals {
  fanInTop: { path: string; fanIn: number }[];
  fanOutTop: { path: string; fanOut: number }[];
  entryPointScores: { path: string; score: number }[];
  bfsOrder: { path: string; depth: number }[];
  clusters: string[][];
  nonCodeInventory: Record<string, string[]>;
}

export function computeTourSignals(
  nodes: GraphNode[],
  importMap: ImportMap,
  codePaths: string[],
): TourSignals {
  const fanIn = new Map<string, number>();
  const fanOut = new Map<string, number>();
  for (const [src, targets] of Object.entries(importMap)) {
    fanOut.set(src, targets.length);
    for (const t of targets) fanIn.set(t, (fanIn.get(t) ?? 0) + 1);
  }
  const byFanIn = [...fanIn.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 20);
  const byFanOut = [...fanOut.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 20);

  const fanOuts = [...fanOut.values()].sort((a, b) => b - a);
  const fanIns = [...fanIn.values()].sort((a, b) => a - b);
  const top10OutThreshold = fanOuts[Math.floor(fanOuts.length * 0.1)] ?? Infinity;
  const bottom25InThreshold = fanIns[Math.floor(fanIns.length * 0.25)] ?? 0;

  const scores: { path: string; score: number }[] = [];
  const allPaths = [...new Set([...codePaths, ...Object.keys(importMap)])].sort();
  for (const p of allPaths) {
    let score = 0;
    const base = p.split("/").pop() ?? "";
    if (ENTRY_NAMES.has(base) || ENTRY_NAMES.has(p)) score += 3;
    if (p.split("/").length <= 2) score += 1;
    if ((fanOut.get(p) ?? 0) >= top10OutThreshold && top10OutThreshold > 0) score += 1;
    if ((fanIn.get(p) ?? 0) <= bottom25InThreshold) score += 1;
    if (/^readme\.md$/i.test(p)) score += 5;
    if (score > 0) scores.push({ path: p, score });
  }
  scores.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));

  // BFS from top code entry point over imports
  const codeSet = new Set(codePaths);
  const topEntry = scores.find((s) => codeSet.has(s.path))?.path;
  const bfsOrder: { path: string; depth: number }[] = [];
  if (topEntry) {
    const visited = new Set<string>([topEntry]);
    let frontier = [topEntry];
    let depth = 0;
    while (frontier.length) {
      for (const p of frontier) bfsOrder.push({ path: p, depth });
      const next: string[] = [];
      for (const p of frontier)
        for (const t of (importMap[p] ?? []).sort())
          if (!visited.has(t)) {
            visited.add(t);
            next.push(t);
          }
      frontier = next;
      depth++;
    }
  }

  // tightly-coupled clusters: mutual-import pairs expanded by 2+-connection members
  const clusters: string[][] = [];
  const inCluster = new Set<string>();
  const importsOf = (p: string) => new Set(importMap[p] ?? []);
  for (const [a, targets] of Object.entries(importMap).sort()) {
    for (const b of targets) {
      if (a < b && importsOf(b).has(a) && !inCluster.has(a) && !inCluster.has(b)) {
        const cluster = [a, b];
        inCluster.add(a);
        inCluster.add(b);
        for (const c of allPaths) {
          if (inCluster.has(c)) continue;
          const conns = cluster.filter((m) => importsOf(c).has(m) || importsOf(m).has(c)).length;
          if (conns >= 2) {
            cluster.push(c);
            inCluster.add(c);
          }
        }
        clusters.push(cluster.sort());
      }
    }
  }

  const nonCodeInventory: Record<string, string[]> = {};
  for (const n of nodes) {
    if (!n.filePath || n.type === "file" || !FILE_LEVEL_NODE_TYPES.includes(n.type)) continue;
    (nonCodeInventory[n.type] ??= []).push(n.filePath);
  }
  for (const k of Object.keys(nonCodeInventory)) nonCodeInventory[k].sort();

  return {
    fanInTop: byFanIn.map(([path, f]) => ({ path, fanIn: f })),
    fanOutTop: byFanOut.map(([path, f]) => ({ path, fanOut: f })),
    entryPointScores: scores.slice(0, 20),
    bfsOrder,
    clusters,
    nonCodeInventory,
  };
}

/** Defensive normalization of the LLM tour output. */
export function normalizeTour(raw: unknown, nodes: GraphNode[]): TourStep[] {
  let arr: unknown[] = [];
  if (Array.isArray(raw)) arr = raw;
  else if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.tour)) arr = obj.tour;
    else if (Array.isArray(obj.steps)) arr = obj.steps;
  }

  const nodeIdSet = new Set(nodes.map((n) => n.id));
  const pathToId = new Map<string, string>();
  for (const n of nodes) if (n.filePath && !pathToId.has(n.filePath)) pathToId.set(n.filePath, n.id);

  const steps: TourStep[] = [];
  for (const rawStep of arr) {
    if (!rawStep || typeof rawStep !== "object") continue;
    const s = rawStep as Record<string, unknown>;
    const rawIds = Array.isArray(s.nodeIds) ? s.nodeIds : Array.isArray(s.nodesToInspect) ? s.nodesToInspect : [];
    const nodeIds: string[] = [];
    for (const ri of rawIds) {
      if (typeof ri !== "string") continue;
      let nid: string | null = ri;
      if (!nodeIdSet.has(nid)) {
        const byPath = pathToId.get(nid.replace(/\\/g, "/"));
        if (byPath) nid = byPath;
        else {
          const m = /^[a-z_]+:(.+)$/.exec(nid);
          const stripped = m ? pathToId.get(m[1]) : undefined;
          nid = stripped ?? null;
        }
      }
      if (nid && !nodeIds.includes(nid)) nodeIds.push(nid);
    }
    const description =
      typeof s.description === "string" && s.description
        ? s.description
        : typeof s.whyItMatters === "string"
          ? s.whyItMatters
          : "";
    if (!description || nodeIds.length === 0) continue;
    const step: TourStep = {
      order: typeof s.order === "number" ? s.order : steps.length + 1,
      title: typeof s.title === "string" && s.title ? s.title : `Step ${steps.length + 1}`,
      description,
      nodeIds,
    };
    if (typeof s.languageLesson === "string" && s.languageLesson) step.languageLesson = s.languageLesson;
    steps.push(step);
  }
  steps.sort((a, b) => a.order - b.order);
  const clamped = steps.slice(0, 15);
  clamped.forEach((s, i) => (s.order = i + 1));
  return clamped;
}
