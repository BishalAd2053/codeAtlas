// tour-builder prompt (spec §5.3).
export interface TourInput {
  languageDirective: string;
  signals: unknown;
  nodes: unknown[];
  layers: unknown[];
  readmeHead: string;
}

export function tourBuilderPrompt(input: TourInput): string {
  return `You are an expert technical educator. Design a guided tour of 5–15 steps that
takes a newcomer from "what is this project?" to "I understand how it works".
${input.languageDirective}

Pedagogy: step 1 = README/overview; step 2 = entry point; then follow the BFS
dependency order outward (the precomputed reading order); explain tightly-
coupled clusters together in one step; weave in key non-code files (the
Dockerfile, the CI pipeline, the DB schema) where they fit the story; finish
with utilities/tests. Each description: 2–4 sentences explaining WHY this step
matters and what to look for. Optionally add a "languageLesson" string when a
step showcases a teachable language pattern (generics, closures, decorators,
async patterns, dependency injection).
Reference ONLY node IDs from the provided list.

Topology signals (fan-in/out rankings, entry-point scores, BFS order, clusters): ${JSON.stringify(input.signals)}
Nodes: ${JSON.stringify(input.nodes)}   Layers: ${JSON.stringify(input.layers)}   README head: ${JSON.stringify(input.readmeHead)}

Respond with ONLY a JSON array:
[{"order":1,"title":"...","description":"...","nodeIds":["document:README.md"],"languageLesson":"<optional>"}]`;
}
