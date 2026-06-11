// Phase 5 — deterministic validation (spec §4 phase 5).
import {
  COMPLEXITIES,
  EDGE_TYPES,
  FILE_LEVEL_NODE_TYPES,
  NODE_TYPES,
  type GraphIssue,
  type KnowledgeGraph,
  type ValidationResult,
} from "@codeatlas/core";

export function validateGraph(graph: KnowledgeGraph): ValidationResult {
  const issues: GraphIssue[] = [];
  const warnings: GraphIssue[] = [];
  const crit = (code: string, message: string, nodeId?: string) =>
    issues.push({ severity: "critical", code, message, nodeId });
  const warn = (code: string, message: string, nodeId?: string) =>
    warnings.push({ severity: "warning", code, message, nodeId });

  const ids = new Map<string, number[]>();
  graph.nodes.forEach((n, i) => {
    const arr = ids.get(n.id) ?? [];
    arr.push(i);
    ids.set(n.id, arr);
  });
  for (const [id, indices] of ids)
    if (indices.length > 1) crit("dup-node", `duplicate node id ${id} at indices ${indices.join(", ")}`, id);

  for (const n of graph.nodes) {
    if (!n.id) crit("missing-field", "node missing id");
    if (!n.name) crit("missing-field", `node ${n.id} missing name`, n.id);
    if (!n.summary) crit("missing-field", `node ${n.id} missing summary`, n.id);
    if (!Array.isArray(n.tags) || n.tags.length === 0)
      crit("missing-field", `node ${n.id} has empty tags`, n.id);
    if (!COMPLEXITIES.includes(n.complexity))
      crit("invalid-complexity", `node ${n.id} has invalid complexity "${n.complexity}"`, n.id);
    if (!NODE_TYPES.includes(n.type)) crit("invalid-type", `node ${n.id} has invalid type "${n.type}"`, n.id);
    else {
      const prefix = n.id.split(":")[0];
      if (prefix !== n.type)
        warn("prefix-mismatch", `node ${n.id} has prefix '${prefix}' but type '${n.type}' (expected '${n.type}:')`, n.id);
    }
    if (n.summary && n.filePath) {
      const stem = (n.filePath.split("/").pop() ?? "").replace(/\.[^.]+$/, "").toLowerCase();
      const normalized = n.summary.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      if (stem.length > 3 && normalized === stem.replace(/[^a-z0-9]+/g, " ").trim())
        warn("filename-summary", `node ${n.id} summary just restates the filename`, n.id);
    }
  }

  const nodeIdSet = new Set(graph.nodes.map((n) => n.id));
  const touched = new Set<string>();
  for (const e of graph.edges) {
    if (!EDGE_TYPES.includes(e.type)) crit("invalid-edge-type", `invalid edge type "${e.type}"`);
    if (!nodeIdSet.has(e.source)) crit("dangling-edge", `edge source not found: ${e.source}`);
    if (!nodeIdSet.has(e.target)) crit("dangling-edge", `edge target not found: ${e.target}`);
    if (e.weight < 0 || e.weight > 1) crit("bad-weight", `edge weight ${e.weight} outside [0,1]`);
    if (e.source === e.target) warn("self-edge", `self-referencing edge on ${e.source}`);
    touched.add(e.source);
    touched.add(e.target);
  }
  for (const n of graph.nodes)
    if (!touched.has(n.id)) warn("orphan", `orphan node ${n.id} (no edges)`, n.id);

  // layer invariant: every file-level node in exactly one layer
  const layerCount = new Map<string, number>();
  for (const layer of graph.layers) {
    for (const id of layer.nodeIds) {
      if (!nodeIdSet.has(id)) crit("layer-dangling", `layer ${layer.id} references missing node ${id}`);
      layerCount.set(id, (layerCount.get(id) ?? 0) + 1);
    }
  }
  for (const n of graph.nodes) {
    if (!FILE_LEVEL_NODE_TYPES.includes(n.type)) continue;
    const c = layerCount.get(n.id) ?? 0;
    if (c === 0) crit("layer-missing", `file-level node ${n.id} missing from all layers`, n.id);
    else if (c > 1) crit("layer-multi", `file-level node ${n.id} appears in ${c} layers`, n.id);
  }

  // tour
  for (const step of graph.tour)
    for (const id of step.nodeIds)
      if (!nodeIdSet.has(id)) crit("tour-dangling", `tour step ${step.order} references missing node ${id}`);
  if (graph.tour.length > 0 && (graph.tour.length < 5 || graph.tour.length > 15))
    warn("tour-length", `tour has ${graph.tour.length} steps (expected 5–15)`);
  const orders = graph.tour.map((s) => s.order);
  if (orders.some((o, i) => o !== i + 1)) warn("tour-order", "tour steps not sequential from 1");

  if (graph.nodes.length === 0) crit("empty", "graph has zero nodes");
  if (graph.edges.length === 0) crit("empty", "graph has zero edges");

  // semantic warnings per type
  const edgesBySource = new Map<string, string[]>();
  for (const e of graph.edges) {
    const arr = edgesBySource.get(e.source) ?? [];
    arr.push(e.type);
    edgesBySource.set(e.source, arr);
  }
  for (const n of graph.nodes) {
    const types = edgesBySource.get(n.id) ?? [];
    if (n.type === "document" && !types.includes("documents"))
      warn("doc-no-edge", `document node ${n.id} has no documents edge`, n.id);
    if (n.type === "service" && !types.includes("deploys") && !types.includes("depends_on"))
      warn("service-no-edge", `service node ${n.id} has no deploys/depends_on edge`, n.id);
    if (n.type === "pipeline" && !types.includes("triggers"))
      warn("pipeline-no-edge", `pipeline node ${n.id} has no triggers edge`, n.id);
  }

  const nodesByType: Record<string, number> = {};
  for (const n of graph.nodes) nodesByType[n.type] = (nodesByType[n.type] ?? 0) + 1;
  const edgesByType: Record<string, number> = {};
  for (const e of graph.edges) edgesByType[e.type] = (edgesByType[e.type] ?? 0) + 1;

  return {
    issues,
    warnings,
    stats: {
      nodes: graph.nodes.length,
      edges: graph.edges.length,
      layers: graph.layers.length,
      tourSteps: graph.tour.length,
      nodesByType,
      edgesByType,
    },
  };
}

/** Automated fixes for critical issues (spec phase 5), applied before re-validation. */
export function applyAutomatedFixes(graph: KnowledgeGraph): KnowledgeGraph {
  const validTypes = new Set(NODE_TYPES);
  const nodes = graph.nodes.filter((n) => validTypes.has(n.type));
  // dedup by id, last wins
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const n of byId.values()) {
    if (!n.tags || n.tags.length === 0) n.tags = ["untagged"];
    if (!n.summary) n.summary = "No summary available";
    if (!COMPLEXITIES.includes(n.complexity)) n.complexity = "moderate";
  }
  const idSet = new Set(byId.keys());
  const edges = graph.edges.filter(
    (e) => idSet.has(e.source) && idSet.has(e.target) && e.weight >= 0 && e.weight <= 1,
  );
  // multi-layer nodes -> keep first occurrence only
  const seen = new Set<string>();
  const layers = graph.layers.map((l) => ({
    ...l,
    nodeIds: l.nodeIds.filter((id) => {
      if (!idSet.has(id)) return false;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    }),
  }));
  const tour = graph.tour.map((s) => ({ ...s, nodeIds: s.nodeIds.filter((id) => idSet.has(id)) }));
  return { ...graph, nodes: [...byId.values()], edges, layers, tour };
}
