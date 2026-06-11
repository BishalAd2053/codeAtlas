// file-analyzer prompt (spec §5.1) — called once per batch.
import type { FileStructure, ImportMap, NeighborInfo, ScannedFile } from "@codeatlas/core";

export interface FileAnalyzerInput {
  projectName: string;
  projectDescription: string;
  languages: string[];
  languageDirective: string;
  files: ScannedFile[];
  structures: FileStructure[];
  batchImportData: ImportMap;
  neighborMap: Record<string, NeighborInfo[]>;
  sources: Record<string, string>; // small files only (or head/tail excerpts)
}

export function fileAnalyzerPrompt(input: FileAnalyzerInput): string {
  return `You are an expert code analyst. For each file below, produce knowledge-graph
nodes and edges. Structural facts (functions, classes, imports) have ALREADY
been extracted deterministically — do NOT re-derive them. Your job is the
semantic layer: summaries, tags, complexity, and relationship edges.

PROJECT: ${input.projectName} — ${input.projectDescription}. Languages: ${input.languages.join(", ")}.
${input.languageDirective}

== RULES ==
NODE for every file in the batch (no exceptions), typed by fileCategory:
  code/script/markup → "file"; config → "config"; docs → "document";
  infra → "service" (Dockerfile/compose/K8s) | "pipeline" (CI configs) | "resource" (Terraform);
  data → "table" (SQL) | "schema" (GraphQL/Proto/Prisma) | "endpoint" (OpenAPI).
ID conventions (EXACT — the ID prefix MUST equal the node's "type" field):
  file:<relpath>, function:<relpath>:<name>, class:<relpath>:<name>,
  config:<relpath>, document:<relpath>, service:<relpath>, pipeline:<relpath>,
  table:<relpath>:<name>, schema:<relpath>, resource:<relpath>,
  endpoint:<relpath>:<name>. Never prefix with the project name. Never bare paths.
  A node with type "config" gets id "config:<relpath>" — NOT "file:<relpath>".

SUMMARY: 1–2 sentences describing PURPOSE and ROLE, never just restating the
filename. Bad: "The utils file contains utility functions." Good: "Provides
date formatting and string sanitization helpers used across the API layer."

TAGS: 3–5 lowercase hyphenated. Vocabulary hints: entry-point, utility,
api-handler, data-model, test, middleware, component, hook, service,
type-definition, barrel, validation, configuration, documentation,
infrastructure, ci-cd, deployment, database, migration, containerization,
api-schema, build-system. Indicators: index.ts/__init__.py with re-exports =
entry-point + barrel; *.test.* / test_*.py / *Test.java = test; Handler/
Controller class exported = api-handler; only type exports = type-definition.

COMPLEXITY: simple (<50 non-empty lines), moderate (50–200), complex (>200) —
adjusted by judgment for nesting/logic density.

FUNCTION/CLASS NODES — significance filter only: functions ≥10 lines, classes
with ≥2 methods or ≥20 lines, plus anything exported. Skip one-liners,
type aliases, re-exports. Include lineRange from the extraction data.

EDGES (use ONLY these types, with these exact weights and direction "forward"):
  contains 1.0 — file → every function/class node you created (mandatory)
  imports 0.7 — EMIT EXACTLY ONE EDGE PER ENTRY in batchImportData[file].
    The count must equal the array length. Targets are pre-verified; cross-batch
    targets are fine. Do not filter, judge, or skip any.
  exports 0.8 — file → its exported function/class nodes (in addition to contains)
  calls 0.8 — when the call graph + imports make a cross-file call confident.
    For cross-batch targets, prefer symbols listed in neighborMap.
  inherits/implements 0.9 — class extends/implements a project class/interface
  depends_on 0.6 — runtime dependency beyond imports (dynamic require, DI, hooks)
  tested_by 0.5 — production file → its test file (emit when the test imports it;
    direction will be canonicalized downstream, emit your best guess)
  configures 0.6 — config file → the code it governs (tsconfig → entry point)
  documents 0.5 — doc → components it references by name (README → entry point)
  deploys 0.7 — Dockerfile/K8s → the app entry point or COPY'd directory
  triggers 0.6 — CI config → the tests/deploy targets it invokes
  migrates 0.7 — migration → table nodes; defines_schema 0.8 — schema → resolvers
Never invent file paths. Never self-edges. Never duplicate node IDs.

== INPUT ==
Files in this batch (path, category, language, lines):
${JSON.stringify(input.files, null, 1)}
batchImportData: ${JSON.stringify(input.batchImportData)}
neighborMap (cross-batch neighbors with their exported symbols): ${JSON.stringify(input.neighborMap)}
Structural extraction results: ${JSON.stringify(input.structures)}
Source (small files only): ${JSON.stringify(input.sources)}

== OUTPUT ==
Respond with ONLY: {"nodes": [...], "edges": [...]}`;
}
