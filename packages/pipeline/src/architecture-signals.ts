// Phase 3 deterministic signals + defensive layer normalization (spec §4 phase 3).
import {
  FILE_LEVEL_NODE_TYPES,
  type GraphEdge,
  type GraphNode,
  type ImportMap,
  type Layer,
} from "@codeatlas/core";

const DIR_PATTERNS: [RegExp, string][] = [
  [/^(routes|api|controllers|handlers)$/, "api"],
  [/^(services|core|domain|lib)$/, "service"],
  [/^(models|db|repository|entities)$/, "data"],
  [/^(components|views|pages|ui)$/, "ui"],
  [/^(middleware|guards)$/, "middleware"],
  [/^(utils|helpers|shared)$/, "utility"],
  [/^(types|interfaces|dtos)$/, "types"],
  [/^hooks$/, "hooks"],
  [/^(store|state|reducers)$/, "state"],
  [/^(tests?|__tests__|spec)$/, "test"],
  [/^docs$/, "documentation"],
  [/^(\.github|k8s|terraform|docker)$/, "infrastructure"],
  [/^(cmd|bin)$/, "entry"],
];

const ENTRY_FILES = new Set([
  "src/index.ts", "src/main.ts", "src/App.tsx", "index.js", "main.py", "manage.py", "app.py", "main.go", "Program.cs",
]);

export function isTestFile(p: string): boolean {
  const base = p.split("/").pop() ?? "";
  return /\.(test|spec)\.[^.]+$/.test(base) || /^test_.*\.py$/.test(base) || /Test\.java$/.test(base) || /_test\.go$/.test(base);
}

export interface ArchitectureSignals {
  directoryGroups: Record<string, string[]>;
  fanIn: Record<string, number>;
  fanOut: Record<string, number>;
  interGroupImports: Record<string, Record<string, number>>;
  intraGroupDensity: Record<string, number>;
  crossCategoryCounts: Record<string, number>;
  patternClassification: Record<string, string>;
}

/** Common-prefix-aware directory grouping. */
export function groupByDirectory(paths: string[]): Record<string, string[]> {
  if (paths.length === 0) return {};
  // find shared first-segment prefix (e.g. "src/") covering >=80% of files
  const firstSegs = new Map<string, number>();
  for (const p of paths) {
    const seg = p.includes("/") ? p.split("/")[0] : "";
    firstSegs.set(seg, (firstSegs.get(seg) ?? 0) + 1);
  }
  const [topSeg, topCount] = [...firstSegs.entries()].sort((a, b) => b[1] - a[1])[0];
  const stripPrefix = topSeg && topCount / paths.length >= 0.8 ? `${topSeg}/` : "";

  const groups: Record<string, string[]> = {};
  for (const p of paths.sort()) {
    const rel = stripPrefix && p.startsWith(stripPrefix) ? p.slice(stripPrefix.length) : p;
    const group = rel.includes("/")
      ? (stripPrefix ? `${topSeg}/` : "") + rel.split("/")[0]
      : stripPrefix && p.startsWith(stripPrefix)
        ? topSeg
        : "(root)";
    (groups[group] ??= []).push(p);
  }
  return groups;
}

export function computeArchitectureSignals(
  nodes: GraphNode[],
  edges: GraphEdge[],
  importMap: ImportMap,
): ArchitectureSignals {
  const filePaths = nodes
    .filter((n) => FILE_LEVEL_NODE_TYPES.includes(n.type) && n.filePath)
    .map((n) => n.filePath!) as string[];
  const directoryGroups = groupByDirectory([...new Set(filePaths)].sort());
  const groupOf = new Map<string, string>();
  for (const [g, paths] of Object.entries(directoryGroups)) for (const p of paths) groupOf.set(p, g);

  const fanIn: Record<string, number> = {};
  const fanOut: Record<string, number> = {};
  const interGroup: Record<string, Record<string, number>> = {};
  const intraCount: Record<string, number> = {};
  for (const [src, targets] of Object.entries(importMap)) {
    fanOut[src] = targets.length;
    for (const t of targets) {
      fanIn[t] = (fanIn[t] ?? 0) + 1;
      const gs = groupOf.get(src);
      const gt = groupOf.get(t);
      if (gs && gt) {
        if (gs === gt) intraCount[gs] = (intraCount[gs] ?? 0) + 1;
        else ((interGroup[gs] ??= {})[gt] = (interGroup[gs][gt] ?? 0) + 1);
      }
    }
  }
  const intraGroupDensity: Record<string, number> = {};
  for (const [g, paths] of Object.entries(directoryGroups)) {
    const n = paths.length;
    intraGroupDensity[g] = n > 1 ? (intraCount[g] ?? 0) / (n * (n - 1)) : 0;
  }

  const crossCategoryCounts: Record<string, number> = {};
  for (const e of edges) {
    if (["configures", "deploys", "triggers", "documents", "migrates"].includes(e.type))
      crossCategoryCounts[e.type] = (crossCategoryCounts[e.type] ?? 0) + 1;
  }

  const patternClassification: Record<string, string> = {};
  for (const p of filePaths) {
    if (isTestFile(p)) {
      patternClassification[p] = "test";
      continue;
    }
    if (ENTRY_FILES.has(p) || /^cmd\/[^/]+\/main\.go$/.test(p)) {
      patternClassification[p] = "entry";
      continue;
    }
    const segs = p.split("/").slice(0, -1);
    let cls = "";
    for (const seg of segs) {
      for (const [re, label] of DIR_PATTERNS)
        if (re.test(seg)) {
          cls = label;
          break;
        }
      if (cls) break;
    }
    if (cls) patternClassification[p] = cls;
  }

  return { directoryGroups, fanIn, fanOut, interGroupImports: interGroup, intraGroupDensity, crossCategoryCounts, patternClassification };
}

/** Defensive normalization of the LLM layers output (spec phase 3). */
export function normalizeLayers(raw: unknown, nodes: GraphNode[]): Layer[] {
  // unwrap envelopes
  let arr: unknown[] = [];
  if (Array.isArray(raw)) arr = raw;
  else if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.layers)) arr = obj.layers;
  }

  const nodeIdSet = new Set(nodes.map((n) => n.id));
  const pathToId = new Map<string, string>();
  for (const n of nodes) if (n.filePath && FILE_LEVEL_NODE_TYPES.includes(n.type)) pathToId.set(n.filePath, n.id);

  const kebab = (s: string) =>
    s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "layer";

  const layers: Layer[] = [];
  const assigned = new Set<string>();
  for (const rawLayer of arr) {
    if (!rawLayer || typeof rawLayer !== "object") continue;
    const l = rawLayer as Record<string, unknown>;
    const name = typeof l.name === "string" && l.name ? l.name : "Unnamed Layer";
    let id = typeof l.id === "string" && l.id ? l.id : `layer:${kebab(name)}`;
    if (!id.startsWith("layer:")) id = `layer:${kebab(id)}`;
    const rawIds = Array.isArray(l.nodeIds) ? l.nodeIds : Array.isArray(l.nodes) ? l.nodes : [];
    const nodeIds: string[] = [];
    for (const ri of rawIds) {
      let nid: string | null = null;
      if (typeof ri === "string") nid = ri;
      else if (ri && typeof ri === "object" && typeof (ri as { id?: unknown }).id === "string")
        nid = (ri as { id: string }).id;
      if (!nid) continue;
      if (!nodeIdSet.has(nid)) {
        // raw path -> node id
        const byPath = pathToId.get(nid.replace(/\\/g, "/"));
        if (byPath) nid = byPath;
        else {
          // prefix-mismatch resolution
          const m = /^[a-z_]+:(.+)$/.exec(nid);
          const byStripped = m ? pathToId.get(m[1]) : undefined;
          if (byStripped) nid = byStripped;
          else continue; // drop dangling
        }
      }
      if (!assigned.has(nid)) {
        nodeIds.push(nid);
        assigned.add(nid); // enforce exactly-one-layer at normalization time
      }
    }
    layers.push({
      id,
      name,
      description: typeof l.description === "string" ? l.description : "",
      nodeIds,
    });
  }

  // ensure unique layer ids
  const seenIds = new Set<string>();
  for (const l of layers) {
    let id = l.id;
    let i = 2;
    while (seenIds.has(id)) id = `${l.id}-${i++}`;
    l.id = id;
    seenIds.add(id);
  }

  // uncovered file-level nodes -> "Other"
  const uncovered = nodes
    .filter((n) => FILE_LEVEL_NODE_TYPES.includes(n.type) && !assigned.has(n.id))
    .map((n) => n.id)
    .sort();
  if (uncovered.length) {
    const other = layers.find((l) => l.id === "layer:other");
    if (other) other.nodeIds.push(...uncovered);
    else
      layers.push({
        id: "layer:other",
        name: "Other",
        description: "Files not assigned to any other layer.",
        nodeIds: uncovered,
      });
  }
  return layers.filter((l) => l.nodeIds.length > 0);
}
