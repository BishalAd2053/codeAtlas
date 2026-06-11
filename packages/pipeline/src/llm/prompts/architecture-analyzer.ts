// architecture-analyzer prompt (spec §5.2).
export interface ArchitectureInput {
  languageDirective: string;
  signals: unknown;
  fileLevelNodes: unknown[];
  previousLayers?: unknown[];
}

export function architectureAnalyzerPrompt(input: ArchitectureInput): string {
  const prev = input.previousLayers?.length
    ? `\nPrevious layers (incremental run — maintain these names/ids where possible):\n${JSON.stringify(input.previousLayers)}`
    : "";
  return `You are an expert software architect. Identify 3–10 logical architecture
layers for this codebase and assign EVERY file-level node to EXACTLY ONE layer.
${input.languageDirective}

Use the precomputed structural signals (directory groups, import matrices,
pattern classifications) as primary evidence — directory structure is strong
evidence for layer boundaries; import direction reveals layering (API imports
Service imports Data, never reverse). Assign non-code nodes to sensible layers
(configs → a Configuration/Build layer or the layer they govern; docs →
Documentation; Dockerfiles/CI → Infrastructure). Typical layer palette:
API/Routes, Services/Business Logic, Data/Models, UI/Components, State,
Utilities, Types, Tests, Configuration, Documentation, Infrastructure —
but name layers after what THIS project actually has.

Signals: ${JSON.stringify(input.signals)}
File-level nodes: ${JSON.stringify(input.fileLevelNodes)}${prev}

Respond with ONLY a JSON array:
[{"id":"layer:<kebab-name>","name":"...","description":"what belongs here","nodeIds":["file:...", ...]}]`;
}
