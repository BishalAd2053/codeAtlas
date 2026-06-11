// `codeatlas diff` — impact analysis of current git changes (spec §9). No LLM needed.
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { DiffOverlay, GraphNode } from "@codeatlas/core";
import { expand, loadGraph } from "./retrieval.js";

export async function runDiff(root: string, base?: string): Promise<DiffOverlay> {
  const graph = await loadGraph(root);
  let changedFiles: string[];
  const args = base ? ["diff", "--name-only", `${base}...HEAD`] : ["diff", "--name-only", "HEAD"];
  try {
    changedFiles = execFileSync("git", args, { cwd: root, encoding: "utf8" })
      .split("\n").map((l) => l.trim()).filter(Boolean);
  } catch (err) {
    throw new Error(`git diff failed: ${err instanceof Error ? err.message : err}`);
  }
  const changedSet = new Set(changedFiles.map((p) => p.replace(/\\/g, "/")));
  const changedNodes = graph.nodes.filter((n) => n.filePath && changedSet.has(n.filePath));
  const sub = expand(graph, changedNodes);
  const affected = sub.neighbors;

  const layerOf = new Map<string, string>();
  for (const l of graph.layers) for (const id of l.nodeIds) layerOf.set(id, l.name);
  const affectedLayers = [...new Set([...changedNodes, ...affected].map((n) => layerOf.get(n.id)).filter(Boolean))] as string[];

  // risk assessment: complexity + cross-layer edges + blast radius
  const complexChanged = changedNodes.filter((n) => n.complexity === "complex").length;
  const crossLayerEdges = sub.edges.filter((e) => layerOf.get(e.source) !== layerOf.get(e.target)).length;
  const blast = affected.length;
  const riskScore = complexChanged * 3 + crossLayerEdges + Math.floor(blast / 5);
  const risk = riskScore >= 8 ? "HIGH" : riskScore >= 3 ? "MEDIUM" : "LOW";

  const fmt = (n: GraphNode) => `  - ${n.name} (${n.filePath ?? n.id}) [${n.complexity}]`;
  console.log(`# Impact analysis vs ${base ?? "HEAD"}\n`);
  console.log(`## Changed Components (${changedNodes.length})`);
  console.log(changedNodes.map(fmt).join("\n") || "  (none in graph)");
  console.log(`\n## Affected Components (${affected.length})`);
  console.log(affected.map(fmt).join("\n") || "  (none)");
  console.log(`\n## Affected Layers\n  ${affectedLayers.join(", ") || "(none)"}`);
  console.log(`\n## Risk Assessment: ${risk}`);
  console.log(`  complex changed: ${complexChanged}, cross-layer edges: ${crossLayerEdges}, blast radius: ${blast}`);

  const overlay: DiffOverlay = {
    version: "1.0.0",
    baseBranch: base ?? "HEAD",
    generatedAt: new Date().toISOString(),
    changedFiles,
    changedNodeIds: changedNodes.map((n) => n.id),
    affectedNodeIds: affected.map((n) => n.id),
  };
  const out = join(root, ".codeatlas", "diff-overlay.json");
  await writeFile(out, JSON.stringify(overlay, null, 2), "utf8");
  console.log(`\nWrote ${out}`);
  return overlay;
}
