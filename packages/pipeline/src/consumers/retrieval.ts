// Shared retrieval protocol (spec §9): never load the whole graph into the LLM context.
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { GraphEdge, GraphNode, KnowledgeGraph, Layer } from "@codeatlas/core";

export async function loadGraph(root: string): Promise<KnowledgeGraph> {
  const p = join(root, ".codeatlas", "knowledge-graph.json");
  if (!existsSync(p)) throw new Error(`No graph at ${p} — run \`codeatlas analyze\` first.`);
  return JSON.parse(await readFile(p, "utf8"));
}

export interface Subgraph {
  matched: GraphNode[];
  neighbors: GraphNode[];
  edges: GraphEdge[];
  layers: Layer[];
}

/** Keyword match over name/summary/tags/filePath, then 1-hop expansion. */
export function retrieve(graph: KnowledgeGraph, query: string, limit = 15): Subgraph {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9_.-]+/)
    .filter((t) => t.length > 2);
  const score = (n: GraphNode): number => {
    let s = 0;
    const hay = [n.name, n.summary, n.tags.join(" "), n.filePath ?? ""].join(" ").toLowerCase();
    for (const t of terms) {
      if (n.name.toLowerCase().includes(t)) s += 3;
      else if ((n.filePath ?? "").toLowerCase().includes(t)) s += 2;
      else if (hay.includes(t)) s += 1;
    }
    return s;
  };
  const ranked = graph.nodes
    .map((n) => ({ n, s: score(n) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.n.id.localeCompare(b.n.id))
    .slice(0, limit)
    .map((x) => x.n);
  return expand(graph, ranked);
}

/** 1-hop neighborhood around a node set. */
export function expand(graph: KnowledgeGraph, matched: GraphNode[]): Subgraph {
  const matchedIds = new Set(matched.map((n) => n.id));
  const edges = graph.edges.filter((e) => matchedIds.has(e.source) || matchedIds.has(e.target));
  const neighborIds = new Set<string>();
  for (const e of edges) {
    if (!matchedIds.has(e.source)) neighborIds.add(e.source);
    if (!matchedIds.has(e.target)) neighborIds.add(e.target);
  }
  const neighbors = graph.nodes.filter((n) => neighborIds.has(n.id));
  const all = new Set([...matchedIds, ...neighborIds]);
  const layers = graph.layers.filter((l) => l.nodeIds.some((id) => all.has(id)));
  return { matched, neighbors, edges, layers };
}

export function compactNode(n: GraphNode): Record<string, unknown> {
  return { id: n.id, type: n.type, name: n.name, filePath: n.filePath, summary: n.summary, tags: n.tags, complexity: n.complexity };
}

export function subgraphContext(sub: Subgraph): string {
  return JSON.stringify({
    matched: sub.matched.map(compactNode),
    related: sub.neighbors.map(compactNode),
    edges: sub.edges.map((e) => ({ source: e.source, target: e.target, type: e.type })),
    layers: sub.layers.map((l) => ({ id: l.id, name: l.name, description: l.description })),
  });
}
