// Graph aggregation: overview = layer clusters; layer detail = file nodes in
// directory containers + portal nodes for cross-layer edges (spec §10).
import type { GraphEdge, GraphNode, KnowledgeGraph } from "@codeatlas/core/types";
import { EDGE_CATEGORIES } from "@codeatlas/core/types";
import type { Filters } from "../store";

export const NODE_TYPE_COLORS: Record<string, string> = {
  file: "#7aa2f7",
  function: "#9ece6a",
  class: "#bb9af7",
  config: "#e0af68",
  document: "#73daca",
  service: "#f7768e",
  pipeline: "#ff9e64",
  table: "#2ac3de",
  schema: "#b4f9f8",
  resource: "#c0caf5",
  endpoint: "#7dcfff",
  module: "#a9b1d6",
  concept: "#565f89",
};

export interface ViewNode {
  id: string;
  kind: "layer" | "file" | "member" | "dir" | "portal";
  label: string;
  sublabel?: string;
  color?: string;
  count?: number;
  parentId?: string;
  graphNode?: GraphNode;
  targetLayerId?: string; // portals
  width: number;
  height: number;
}

export interface ViewEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  type?: string;
  category?: string;
  count?: number;
}

export interface ViewModel {
  nodes: ViewNode[];
  edges: ViewEdge[];
}

export function layerOfNode(graph: KnowledgeGraph): Map<string, string> {
  const m = new Map<string, string>();
  for (const layer of graph.layers) for (const id of layer.nodeIds) m.set(id, layer.id);
  // members inherit their file's layer
  const byPath = new Map<string, string>();
  for (const n of graph.nodes)
    if (n.filePath && m.has(n.id)) byPath.set(n.filePath, m.get(n.id)!);
  for (const n of graph.nodes)
    if (!m.has(n.id) && n.filePath && byPath.has(n.filePath)) m.set(n.id, byPath.get(n.filePath)!);
  return m;
}

function passesNodeFilters(n: GraphNode, layerId: string | undefined, f: Filters): boolean {
  if (f.nodeTypes.size && !f.nodeTypes.has(n.type)) return false;
  if (f.complexities.size && !f.complexities.has(n.complexity)) return false;
  if (f.layers.size && layerId && !f.layers.has(layerId)) return false;
  return true;
}

function passesEdgeFilters(e: GraphEdge, f: Filters): boolean {
  if (!f.edgeCategories.size) return true;
  return f.edgeCategories.has(EDGE_CATEGORIES[e.type] ?? "structural");
}

/** Overview: one cluster node per layer; aggregated inter-layer edges with count badges. */
export function buildOverview(graph: KnowledgeGraph, filters: Filters): ViewModel {
  const layerMap = layerOfNode(graph);
  const nodes: ViewNode[] = graph.layers
    .filter((l) => !filters.layers.size || filters.layers.has(l.id))
    .map((l) => ({
      id: l.id,
      kind: "layer" as const,
      label: l.name,
      sublabel: l.description,
      count: l.nodeIds.length,
      width: 240,
      height: 96,
    }));
  const visible = new Set(nodes.map((n) => n.id));
  const agg = new Map<string, number>();
  for (const e of graph.edges) {
    if (!passesEdgeFilters(e, filters)) continue;
    const ls = layerMap.get(e.source);
    const lt = layerMap.get(e.target);
    if (!ls || !lt || ls === lt || !visible.has(ls) || !visible.has(lt)) continue;
    const key = `${ls}->${lt}`;
    agg.set(key, (agg.get(key) ?? 0) + 1);
  }
  const edges: ViewEdge[] = [...agg.entries()].map(([key, count]) => {
    const [source, target] = key.split("->");
    return { id: key, source, target, label: String(count), count };
  });
  return { nodes, edges };
}

/** Layer detail: file nodes grouped in directory containers; portal nodes for cross-layer edges. */
export function buildLayerDetail(graph: KnowledgeGraph, layerId: string, filters: Filters): ViewModel {
  const layer = graph.layers.find((l) => l.id === layerId);
  if (!layer) return { nodes: [], edges: [] };
  const layerMap = layerOfNode(graph);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));

  const fileNodes = layer.nodeIds
    .map((id) => byId.get(id))
    .filter((n): n is GraphNode => !!n && passesNodeFilters(n, layerId, filters));

  const nodes: ViewNode[] = [];
  const dirIds = new Map<string, string>();
  for (const n of fileNodes) {
    const dir = n.filePath && n.filePath.includes("/") ? n.filePath.slice(0, n.filePath.lastIndexOf("/")) : "(root)";
    if (!dirIds.has(dir)) {
      const did = `dir:${layerId}:${dir}`;
      dirIds.set(dir, did);
      nodes.push({ id: did, kind: "dir", label: dir, width: 280, height: 80 });
    }
  }
  for (const n of fileNodes) {
    const dir = n.filePath && n.filePath.includes("/") ? n.filePath.slice(0, n.filePath.lastIndexOf("/")) : "(root)";
    nodes.push({
      id: n.id,
      kind: "file",
      label: n.name,
      sublabel: n.filePath,
      color: NODE_TYPE_COLORS[n.type] ?? "#a9b1d6",
      parentId: dirIds.get(dir),
      graphNode: n,
      width: 190,
      height: 56,
    });
  }

  const inLayer = new Set(fileNodes.map((n) => n.id));
  const edges: ViewEdge[] = [];
  const portals = new Map<string, ViewNode>();
  const portalEdges = new Map<string, ViewEdge>();
  for (const e of graph.edges) {
    if (!passesEdgeFilters(e, filters)) continue;
    const sIn = inLayer.has(e.source);
    const tIn = inLayer.has(e.target);
    if (sIn && tIn) {
      edges.push({
        id: `${e.source}|${e.target}|${e.type}`,
        source: e.source,
        target: e.target,
        label: e.type,
        type: e.type,
        category: EDGE_CATEGORIES[e.type],
      });
    } else if (sIn || tIn) {
      const otherId = sIn ? e.target : e.source;
      const otherLayer = layerMap.get(otherId);
      if (!otherLayer || otherLayer === layerId) continue;
      const portalId = `portal:${otherLayer}`;
      if (!portals.has(portalId)) {
        const l = graph.layers.find((x) => x.id === otherLayer);
        portals.set(portalId, {
          id: portalId,
          kind: "portal",
          label: `→ ${l?.name ?? otherLayer}`,
          targetLayerId: otherLayer,
          width: 170,
          height: 44,
        });
      }
      const key = sIn ? `${e.source}|${portalId}` : `${portalId}|${e.target}`;
      const existing = portalEdges.get(key);
      if (existing) existing.count = (existing.count ?? 1) + 1;
      else
        portalEdges.set(key, {
          id: key,
          source: sIn ? e.source : portalId,
          target: sIn ? portalId : e.target,
          count: 1,
          category: EDGE_CATEGORIES[e.type],
        });
    }
  }
  nodes.push(...portals.values());
  edges.push(...[...portalEdges.values()].map((e) => ({ ...e, label: e.count && e.count > 1 ? String(e.count) : undefined })));
  return { nodes, edges };
}

export function buildFileTree(graph: KnowledgeGraph): TreeNode {
  const root: TreeNode = { name: "", path: "", children: new Map(), nodeId: undefined };
  for (const n of graph.nodes) {
    if (!n.filePath || n.type === "function" || n.type === "class") continue;
    const parts = n.filePath.split("/");
    let cur = root;
    let acc = "";
    for (let i = 0; i < parts.length; i++) {
      acc = acc ? `${acc}/${parts[i]}` : parts[i];
      if (!cur.children.has(parts[i]))
        cur.children.set(parts[i], { name: parts[i], path: acc, children: new Map() });
      cur = cur.children.get(parts[i])!;
    }
    cur.nodeId = n.id;
  }
  return root;
}

export interface TreeNode {
  name: string;
  path: string;
  children: Map<string, TreeNode>;
  nodeId?: string;
}
