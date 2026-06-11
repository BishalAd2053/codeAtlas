// `codeatlas explain <file-or-file:function>` — deep dive on one component (spec §9).
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { LLMLike } from "../llm/client.js";
import { expand, loadGraph, subgraphContext } from "./retrieval.js";

export async function runExplain(root: string, target: string, llm: LLMLike): Promise<void> {
  const graph = await loadGraph(root);
  const t = target.replace(/\\/g, "/");
  // locate: exact filePath, or "<path>:<name>" member
  let node = graph.nodes.find((n) => n.filePath === t && n.type !== "function" && n.type !== "class");
  if (!node && t.includes(":")) {
    const [path, name] = [t.slice(0, t.lastIndexOf(":")), t.slice(t.lastIndexOf(":") + 1)];
    node = graph.nodes.find((n) => n.filePath === path && n.name === name);
  }
  if (!node) node = graph.nodes.find((n) => n.id === t || n.name === t);
  if (!node) {
    console.log(`No node found for "${target}". Try a relative path like src/index.ts or src/utils.ts:formatDate.`);
    return;
  }
  const sub = expand(graph, [node]);
  const tourMentions = graph.tour.filter((s) => s.nodeIds.includes(node.id)).map((s) => `${s.order}. ${s.title}`);
  let source = "";
  if (node.filePath && existsSync(join(root, node.filePath))) {
    source = await readFile(join(root, node.filePath), "utf8");
    if (node.lineRange) {
      const lines = source.split("\n");
      source = lines.slice(Math.max(0, node.lineRange[0] - 5), node.lineRange[1] + 5).join("\n");
    }
    if (source.length > 12000) source = source.slice(0, 12000) + "\n/* truncated */";
  }
  const prompt = `Explain this component of "${graph.project.name}" in depth for a developer new to the codebase:
what it does, its role in the architecture, how it connects to its neighbors, and anything tricky.

Component: ${JSON.stringify({ id: node.id, type: node.type, name: node.name, filePath: node.filePath, summary: node.summary, tags: node.tags, complexity: node.complexity })}
Graph neighborhood: ${subgraphContext(sub)}
Tour mentions: ${JSON.stringify(tourMentions)}
Source:
${source}

Respond with ONLY: {"explanation": "<markdown-formatted deep dive>"}`;
  const { explanation } = await llm.callForJSON(prompt, z.object({ explanation: z.string() }), { phase: "explain" });
  console.log(explanation);
}
