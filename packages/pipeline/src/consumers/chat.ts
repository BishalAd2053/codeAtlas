// `codeatlas chat` — grep-style retrieval + one LLM call (spec §9).
import { z } from "zod";
import type { LLMLike } from "../llm/client.js";
import { loadGraph, retrieve, subgraphContext } from "./retrieval.js";

export async function runChat(root: string, question: string, llm: LLMLike): Promise<void> {
  const graph = await loadGraph(root);
  const sub = retrieve(graph, question);
  if (sub.matched.length === 0) {
    // suggest terms that DO exist
    const tags = new Map<string, number>();
    for (const n of graph.nodes) for (const t of n.tags) tags.set(t, (tags.get(t) ?? 0) + 1);
    const top = [...tags.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([t]) => t);
    console.log(`No components in the graph match "${question}".`);
    console.log(`Terms that do exist: ${top.join(", ")}`);
    console.log(`Layers: ${graph.layers.map((l) => l.name).join(", ")}`);
    return;
  }
  const prompt = `You are answering a question about the codebase "${graph.project.name}" (${graph.project.description}).
Use ONLY the knowledge-graph excerpt below. Answer concretely with file and function references
(use filePath values). If the excerpt is insufficient, say what is missing.

Question: ${question}

Graph excerpt: ${subgraphContext(sub)}

Respond with ONLY: {"answer": "<your answer, plain text, may contain newlines>"}`;
  const { answer } = await llm.callForJSON(prompt, z.object({ answer: z.string() }), { phase: "chat" });
  console.log(answer);
}
