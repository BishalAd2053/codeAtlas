# MASTER BUILD PROMPT — "CodeAtlas": Codebase → Interactive Knowledge Graph

> **How to use this file:** Paste this entire prompt to an AI coding agent (Claude Code, Cursor, Copilot, etc.) in an empty directory. It contains the complete product spec, architecture, data model, pipeline logic, embedded LLM sub-prompts, validation rules, dashboard spec, build order, and acceptance criteria. The agent should build the app milestone by milestone, testing as it goes. Rename "CodeAtlas" to anything you like.

---

You are a senior software architect and engineer. Your mission is to build **CodeAtlas** — a tool that analyzes any codebase and turns it into an interactive knowledge graph: every file, function, class, config, doc, and infrastructure file becomes a node; imports, calls, deployments, and configurations become edges; the result is rendered in an interactive web dashboard with architectural layers, search, filters, and a guided learning tour.

Build it **completely and accurately according to this spec**. Where the spec is explicit, follow it exactly (especially the data model, ID conventions, edge weights, and validation rules — downstream components depend on them byte-for-byte). Where the spec is silent, make pragmatic choices consistent with the architecture and document them in `DECISIONS.md`.

---

# 1. CORE ARCHITECTURAL PRINCIPLE (NON-NEGOTIABLE)

**The LLM never does work a parser can do.**

- **Deterministic code** (tree-sitter parsing, file scanning, import resolution, batching, merging, validation, fingerprinting) extracts *facts*. Same input → same output, every run.
- **The LLM** (Anthropic API) only adds *meaning*: summaries, tags, complexity judgment, layer names, tour narratives.

Every module must respect this boundary. The LLM is never asked to enumerate files, resolve imports, or count anything. The deterministic layer is never asked to judge purpose or write prose.

Second principle: **LLM outputs are never trusted blindly.** Every LLM response passes through deterministic normalization (ID fixing, alias mapping, dangling-reference removal) and validation before it touches the final graph. The pipeline must survive sloppy LLM output gracefully and always save partial results — a partial graph is better than no graph.

---

# 2. PRODUCT DEFINITION

CodeAtlas is a **standalone Node.js CLI tool** (not an editor plugin) that calls the Anthropic API directly for the semantic layer, plus a **React web dashboard**.

## CLI commands

| Command | Behavior |
|---|---|
| `codeatlas analyze [path] [--full] [--language <lang>] [--max-concurrency N]` | Run the full 7-phase pipeline; write `.codeatlas/knowledge-graph.json`. Incremental by default if a graph already exists. |
| `codeatlas dashboard [path]` | Launch the dashboard dev server rendering the graph (token-gated). |
| `codeatlas chat "<question>"` | Answer a question about the codebase using grep-style retrieval over the graph JSON + one LLM call. |
| `codeatlas diff [--base <branch>]` | Impact analysis of current git changes; writes `.codeatlas/diff-overlay.json`. |
| `codeatlas explain <file-or-file:function>` | Deep-dive explanation of one component using its graph neighborhood + source. |
| `codeatlas onboard` | Generate `ONBOARDING.md` from the graph (overview, layers, key concepts, tour, file map). |
| `codeatlas update` | Fingerprint-based incremental update (zero LLM cost for cosmetic changes). |

Config: API key from `ANTHROPIC_API_KEY` env var. Model configurable via `.codeatlas/config.json` (`"model"` field, default a current Claude model; cheap/fast model for file analysis, stronger model optional for architecture/tour).

## Tech stack (fixed)

- Node.js ≥ 22, TypeScript strict mode, ESM (`"type": "module"`), pnpm workspaces monorepo, Vitest.
- **web-tree-sitter (WASM grammars)** — NOT native tree-sitter bindings (they break on darwin/arm64 + newer Node). Ship `.wasm` grammar files for: TypeScript, JavaScript, Python, Java, Go. (Architecture must make adding more languages a config + extractor file, nothing else.)
- `graphology` + `graphology-communities-louvain` for batching.
- `zod` for schema validation. `fuse.js` for fuzzy search. `ignore` npm package for ignore-file handling.
- Dashboard: React 19 + TypeScript, Vite, Zustand, TailwindCSS v4, `@xyflow/react` (React Flow 12), `elkjs` (layout, run in a Web Worker), `prism-react-renderer` (code viewer), `react-markdown`.
- Python is NOT required anywhere — write the merge logic in TypeScript.

## Monorepo layout

```
codeatlas/
├── package.json, pnpm-workspace.yaml, tsconfig.json, vitest.config.ts
├── DECISIONS.md
├── packages/
│   ├── core/                 # @codeatlas/core — shared engine (browser-safe subpath exports!)
│   │   └── src/
│   │       ├── types.ts          # schema source of truth
│   │       ├── schema.ts         # zod validators → GraphIssue[]
│   │       ├── search.ts         # Fuse.js SearchEngine
│   │       ├── fingerprint.ts    # structural fingerprints
│   │       ├── change-classifier.ts
│   │       ├── ignore-filter.ts  # .codeatlasignore handling
│   │       ├── languages/        # language configs: ext ↔ language ↔ grammar ↔ category
│   │       └── plugins/
│   │           ├── tree-sitter-plugin.ts   # WASM loader + parse
│   │           ├── registry.ts             # PluginRegistry.analyzeFile(path, content)
│   │           ├── extractors/             # per-language CST → structure (ts, js, python, java, go)
│   │           └── parsers/                # non-code: dockerfile, yaml, json, toml, sql, markdown, env, shell
│   ├── pipeline/             # @codeatlas/pipeline — the analyze engine + CLI
│   │   └── src/
│   │       ├── cli.ts            # commander-based CLI entry
│   │       ├── orchestrator.ts   # the 7-phase state machine
│   │       ├── scan-project.ts
│   │       ├── extract-import-map.ts
│   │       ├── compute-batches.ts
│   │       ├── extract-structure.ts
│   │       ├── merge-graphs.ts   # normalization + dedup + recovery passes
│   │       ├── validate-graph.ts # deterministic validator
│   │       ├── llm/
│   │       │   ├── client.ts         # Anthropic API wrapper: retries, JSON parsing, concurrency pool
│   │       │   └── prompts/          # the agent sub-prompts as exported template functions
│   │       │       ├── file-analyzer.ts
│   │       │       ├── architecture-analyzer.ts
│   │       │       ├── tour-builder.ts
│   │       │       └── project-describer.ts
│   │       ├── build-fingerprints.ts
│   │       └── consumers/        # chat.ts, diff.ts, explain.ts, onboard.ts
│   └── dashboard/            # @codeatlas/dashboard — React app
│       ├── vite.config.ts        # token-gated graph/file endpoints
│       └── src/ (App, store, components/, utils/, themes/)
```

**Critical constraint:** the dashboard may only import from core's browser-safe subpath exports (`@codeatlas/core/types`, `/search`, `/schema`). The core main entry pulls in Node modules (fs, tree-sitter) and must never reach the browser bundle. Configure `exports` in core's package.json accordingly.

---

# 3. DATA MODEL (FOLLOW EXACTLY)

One output artifact: `.codeatlas/knowledge-graph.json`.

```jsonc
{
  "version": "1.0.0",
  "project": {
    "name": "...", "description": "...",
    "languages": ["typescript"], "frameworks": ["React"],
    "analyzedAt": "<ISO 8601>", "gitCommitHash": "<sha or 'no-git'>"
  },
  "nodes": [ /* GraphNode */ ],
  "edges": [ /* GraphEdge */ ],
  "layers": [ /* Layer */ ],
  "tour":  [ /* TourStep */ ]
}
```

## GraphNode

```ts
interface GraphNode {
  id: string;                      // typed-prefix ID — see table
  type: NodeType;
  name: string;
  filePath?: string;               // REQUIRED for all file-level nodes
  lineRange?: [number, number];    // for function/class nodes
  summary: string;                 // 1–2 sentences, NEVER empty
  tags: string[];                  // 3–5 lowercase hyphenated, NEVER empty
  complexity: "simple" | "moderate" | "complex";
  languageNotes?: string;          // optional educational note
}
```

## Node types & ID conventions (13 types)

| Type | ID format | Example | When |
|---|---|---|---|
| `file` | `file:<relpath>` | `file:src/index.ts` | code, script, markup files |
| `function` | `function:<relpath>:<name>` | `function:src/utils.ts:formatDate` | significant functions |
| `class` | `class:<relpath>:<name>` | `class:src/models/User.ts:User` | significant classes/interfaces |
| `module` | `module:<name>` | reserved — never created by file analysis | |
| `concept` | `concept:<name>` | reserved | |
| `config` | `config:<relpath>` | `config:tsconfig.json` | config files |
| `document` | `document:<relpath>` | `document:README.md` | docs |
| `service` | `service:<relpath>` | `service:Dockerfile` | Dockerfile, compose, K8s |
| `table` | `table:<relpath>:<name>` | `table:migrations/001.sql:users` | SQL tables/migrations |
| `endpoint` | `endpoint:<relpath>:<name>` | `endpoint:api/openapi.yaml:/users` | OpenAPI/Swagger routes |
| `pipeline` | `pipeline:<relpath>` | `pipeline:.github/workflows/ci.yml` | CI/CD configs |
| `schema` | `schema:<relpath>` | `schema:schema.graphql` | GraphQL/Proto/Prisma |
| `resource` | `resource:<relpath>` | `resource:main.tf` | Terraform/CFN |

Hard rules: never prefix IDs with the project name; never use bare paths as IDs; relpaths use forward slashes.

## GraphEdge

```ts
interface GraphEdge {
  source: string;   // must reference an existing node id
  target: string;   // must reference an existing node id
  type: EdgeType;
  direction: "forward";          // always forward in v1
  weight: number;                // fixed per type, see table
}
```

## Edge types (26) and fixed weights

| Category | Types | Weight |
|---|---|---|
| Structural | `contains` | 1.0 |
| | `inherits`, `implements` | 0.9 |
| | `calls`, `exports`, `defines_schema` | 0.8 |
| | `imports`, `deploys`, `migrates` | 0.7 |
| Dependencies | `depends_on`, `configures`, `triggers` | 0.6 |
| | `tested_by`, `documents`, `provisions`, `serves`, `routes` | 0.5 |
| Behavioral | `subscribes`, `publishes`, `middleware` | 0.5 |
| Data flow | `reads_from`, `writes_to`, `transforms`, `validates` | 0.5 |
| Semantic | `related`, `similar_to` | 0.5 |

## Layer

```json
{ "id": "layer:api-layer", "name": "API Layer", "description": "...", "nodeIds": ["file:src/routes/index.ts"] }
```

**Invariant: every file-level node (types file, config, document, service, pipeline, table, schema, resource, endpoint) appears in exactly one layer.** Validation treats violations as critical.

## TourStep

```json
{ "order": 1, "title": "Project Overview", "description": "...", "nodeIds": ["document:README.md"], "languageLesson": "<optional>" }
```

5–15 steps, sequential order from 1, step 1 is usually the README, step 2 the entry point.

## Auxiliary files in `.codeatlas/`

- `meta.json` — `{ lastAnalyzedAt, gitCommitHash, version, analyzedFiles }`
- `config.json` — `{ outputLanguage?, model?, maxConcurrency? }`
- `fingerprints.json` — structural baseline (see §8)
- `diff-overlay.json` — `{ version, baseBranch, generatedAt, changedFiles[], changedNodeIds[], affectedNodeIds[] }`
- `.codeatlasignore` — gitignore-syntax exclusions (auto-generated starter on first run)
- `intermediate/` — scratch: `scan-result.json` (preserved across runs), `batches.json`, `batch-*.json`, `assembled-graph.json`, `layers.json`, `tour.json`, `review.json`

---

# 4. PIPELINE SPECIFICATION (`codeatlas analyze`)

The orchestrator is a TypeScript state machine printing progress at every phase: `[Phase N/7] <name>...` and per-batch progress lines.

## Phase 0 — Pre-flight

1. Resolve `PROJECT_ROOT` (arg or cwd; verify it's a directory).
2. `git rev-parse HEAD` (tolerate non-git: use `"no-git"` and content hashing only).
3. `mkdir -p .codeatlas/intermediate`.
4. **Decision matrix:**
   - `--full` OR no existing graph/meta → full analysis.
   - Graph exists + same commit hash → print "up to date", offer `--full`, exit.
   - Graph exists + changed files (`git diff <last>..HEAD --name-only`) → incremental path.
5. Collect injection context: README first 3000 chars, primary manifest (package.json / pyproject.toml / pom.xml / go.mod), top-2-level dir tree (max 100 entries), detected entry point (check in order: `src/index.ts`, `src/main.ts`, `src/App.tsx`, `index.js`, `main.py`, `manage.py`, `app.py`, `main.go`, `cmd/*/main.go`, `src/main/java/**/Application.java`, `Program.cs`).
6. `--language <lang>`: normalize friendly names → ISO codes (`chinese`→`zh`, `japanese`→`ja`, `nepali`→`ne`, etc.); persist to config.json; build a `LANGUAGE_DIRECTIVE` string injected into every LLM prompt: *"Generate all textual content (summaries, descriptions, tags, titles) in {language}. Natural native-level phrasing; keep technical terms in English when no standard translation exists."*

## Phase 0.5 — Ignore configuration

If `.codeatlas/.codeatlasignore` missing, generate a starter: built-in defaults always active (node_modules/, .git/, dist/, build/, target/, coverage/, venv/, __pycache__/, *.lock, package-lock.json, pnpm-lock.yaml, *.min.js, *.map, images/fonts/media binaries, .idea/, .vscode/, LICENSE, *.log); entries from `.gitignore` plus detected dirs (tests/, docs/, fixtures/, migrations/) written **commented out** as suggestions. Support `!` negation to re-include defaults. In interactive TTY mode, pause and ask the user to review before continuing; with `--yes` or non-TTY, proceed.

## Phase 1 — SCAN (deterministic + one small LLM call)

`scan-project.ts`:
- Enumerate via `git ls-files` (fallback: recursive walk), apply ignore filter.
- Per file emit `{path, language, sizeLines, fileCategory}` where `fileCategory ∈ {code, config, docs, infra, data, script, markup}` using a **priority-ordered table — filename/path rules beat extension rules**:

| Pattern | Category |
|---|---|
| `LICENSE` | code (exception) |
| `Dockerfile*`, `docker-compose.*`, `Makefile`, `Jenkinsfile`, `.gitlab-ci.yml`, `.github/workflows/*`, `k8s/` paths | infra |
| `.md .mdx .rst .txt` | docs |
| `.yaml .yml .json .toml .xml .ini .env .properties .gradle .csproj` | config |
| `.tf .tfvars` | infra |
| `.sql .graphql .proto .prisma .csv` | data |
| `.sh .bash .ps1 .bat` | script |
| `.html .css .scss .less` | markup |
| everything else | code |

- Sort deterministically; count `filteredByIgnore`; per-file failures → stderr `Warning:` lines, never abort.

`extract-import-map.ts`: tree-sitter parse each code file, extract import statements, resolve to **project-internal relative paths** with per-language resolvers (TS/JS: relative + index files + CJS require; Python: relative + dotted absolute + `__init__.py`; Java: package path → src tree; Go: go.mod prefix stripping). Drop external packages. Output `importMap: { "<path>": ["<resolved internal path>", ...] }` — every scanned file gets an entry (non-code = `[]`). **This importMap is the single source of truth for import edges in the entire system.**

**One LLM call** (`project-describer` prompt): given README head + manifest, produce `{name, description (1–2 sentences), frameworks[]}`. Also detect frameworks deterministically by matching dependency names against a table (react, vue, next, express, fastify, django, flask, fastapi, spring-boot, gin, rails…) and infra by file presence (Dockerfile→Docker, *.tf→Terraform, .github/workflows→GitHub Actions). Merge.

Write `intermediate/scan-result.json` = `{name, description, languages, frameworks, files[], totalFiles, filteredByIgnore, importMap}`.

If totalFiles > 400, warn the user about cost/time and require confirmation (or `--yes`).

## Phase 1.5 — BATCH (deterministic)

`compute-batches.ts`:
1. Build an undirected graph of code files; edges from importMap. Run **Louvain community detection** → semantically cohesive batches.
2. Communities > 35 files: split alphabetically into chunks ≤ 35.
3. Batches < 3 files that are mergeable: pool into "misc" batches of ≤ 25 (Louvain on real repos produces many singletons; without pooling, dispatch overhead explodes).
4. Louvain throws → fall back to alphabetical chunks of 12, log `Warning:`.
5. Non-code files get their own batches: (A) per-directory Dockerfile clusters (Dockerfile + .dockerignore + docker-compose.*) — non-mergeable; (B) `.github/workflows/*` — non-mergeable; (C) SQL files per `migrations/` dir — non-mergeable; (D) the rest grouped by parent dir, max 20, mergeable.
6. **Per batch, attach:**
   - `batchImportData`: the importMap slice for this batch's files.
   - `neighborMap`: per file, its 1-hop cross-batch neighbors (imports out + imported-by in) each as `{path, batchIndex, symbols}` where `symbols` = that neighbor's **exported symbol names** (extract via tree-sitter in this script). Cap 50 per file, kept by total-degree ranking, deterministic tiebreaks. This is what makes cross-batch `calls`/`inherits` edges emittable.
7. Everything deterministic: stable sorts, byte-identical reruns. Write `intermediate/batches.json`.

## Phase 2 — ANALYZE (the LLM workhorse)

For each batch, in a **concurrency pool of 5** (configurable):

1. Run `extract-structure.ts` on the batch (deterministic): per file via PluginRegistry → `{functions: [{name, startLine, endLine, params}], classes: [{name, startLine, endLine, methods, properties}], exports: [{name, isDefault}], callGraph: [{caller, callee, lineNumber}], metrics}`. Non-code parsers populate `sections` (markdown headings, YAML top keys), `services` (Docker stages/compose services), `steps` (CI jobs), `definitions` (SQL tables, proto messages), `resources` (Terraform).
2. Call the LLM with the **file-analyzer prompt** (§5.1), passing: project context, structural extraction results, the file source **only for files ≤ 400 lines** (for larger files pass structure + first/last 60 lines), batchImportData, neighborMap, LANGUAGE_DIRECTIVE.
3. Parse the JSON response (strip markdown fences; retry once with an error-feedback message on parse failure). Write `intermediate/batch-<i>.json`.
4. **Post-call deterministic check:** count `imports` edges in the response; if ≠ Σ batchImportData lengths, don't retry — the recovery pass in merge fixes it (log the delta).

After all batches: run `merge-graphs.ts` (§6) → `intermediate/assembled-graph.json`.

**Incremental path:** changed-file list → filter batches to those containing changed files (batchIndex keeps full-graph numbering so neighborMap still resolves) → analyze those → prune old nodes whose filePath is in the changed set (and edges touching them) → merge pruned remainder with fresh batches.

## Phase 3 — ARCHITECTURE (deterministic signals + one LLM call)

Compute deterministically in TypeScript (NOT by the LLM):
- Directory grouping (common-prefix aware: strip shared prefix like `src/`, group by next segment; flat projects group by filename pattern).
- Fan-in/fan-out per file; inter-group import frequency matrix; intra-group density.
- Cross-category matrix (config→file configures counts, service→file deploys…).
- Directory pattern classification table: `routes|api|controllers|handlers`→api; `services|core|domain|lib`→service; `models|db|repository|entities`→data; `components|views|pages|ui`→ui; `middleware|guards`→middleware; `utils|helpers|shared`→utility; `types|interfaces|dtos`→types; `hooks`→hooks; `store|state|reducers`→state; test dirs/globs→test; `docs`→documentation; `.github|k8s|terraform|docker`→infrastructure; `cmd|bin`→entry. Plus file-level: `*.test.*|*.spec.*|test_*.py|*Test.java`→test, entry-point filenames→entry.

Send these signals + all file-level nodes (id, type, name, filePath, summary, tags) to the LLM with the **architecture-analyzer prompt** (§5.2). Receive 3–10 layers. Then **defensively normalize**: unwrap `{layers:[...]}` envelopes; rename `nodes`→`nodeIds`; extract `.id` from object entries; synthesize missing ids as `layer:<kebab-name>`; convert raw paths to `file:<path>`; drop dangling nodeIds; **assign any uncovered file-level node to a synthesized "Other" layer** so the exactly-one-layer invariant always holds.

Incremental: always re-run on the full node set, injecting previous layer definitions for naming stability.

## Phase 4 — TOUR (deterministic signals + one LLM call)

Compute: fan-in top 20 (importance), fan-out top 20 (scope), entry-point scoring (+3 conventional filename, +1 path depth ≤ 1, +1 top-10% fan-out, +1 bottom-25% fan-in; README at root +5 as tour opener), BFS from the top *code* entry point over imports/calls with depth grouping (natural reading order), tightly-coupled clusters (mutual-edge pairs expanded by 2+-connection members), non-code inventory by category.

Send to the LLM with the **tour-builder prompt** (§5.3). Normalize the output the same defensive way (envelope unwrap, `nodesToInspect`→`nodeIds`, `whyItMatters`→`description`, path→prefix conversion, drop dangling, sort by order, clamp to 5–15 steps).

## Phase 5 — VALIDATE (deterministic)

`validate-graph.ts` checks and returns `{issues[], warnings[], stats}`:

**Critical (issues):** missing required node fields (id/type/name/summary/non-empty tags/valid complexity); invalid node type or edge type; duplicate node IDs (report indices); edge source/target not found; edge weight outside [0,1]; file-level node missing from all layers or in multiple layers; layer/tour nodeIds referencing missing nodes; zero nodes or zero edges.

**Warnings:** orphan nodes (no edges); summaries that just restate the filename; self-referencing edges; tour outside 5–15 steps or non-sequential order; document nodes with no `documents` edge; service nodes with no `deploys`/`depends_on` edge; pipeline nodes with no `triggers` edge; type/ID-prefix mismatches.

If issues exist: apply automated fixes (drop dangling edges, default-fill `tags:["untagged"]` / `summary:"No summary available"`, remove invalid-type nodes, move multi-layer nodes to their first layer), re-validate once. If still failing: **save anyway with warnings** and skip dashboard auto-launch.

## Phase 6 — SAVE

1. Assemble final KnowledgeGraph; write `knowledge-graph.json`.
2. Run `build-fingerprints.ts` (must succeed **before** meta.json is written — otherwise incremental updates later see a fresh commit with no baseline and degrade to full rebuilds forever).
3. Write `meta.json`.
4. Clean `intermediate/` **except `scan-result.json`** (preserving it lets incremental runs skip the scan).
5. Print a summary: files by category, nodes by type, edges by type, layers (names), tour step count, all accumulated warnings, output path. Offer to launch the dashboard.

## Phase 7 — (Optional) auto-launch dashboard if validation passed.

## Global error policy

Retry each failed LLM call once with the failure appended as context. On second failure, skip that batch/phase, continue with partial results, and record it in `$PHASE_WARNINGS`. Every warning from every phase appears in the final summary. **Never silently drop an error. Always save partial graphs.**

---

# 5. EMBEDDED LLM SUB-PROMPTS

Implement these as template functions in `packages/pipeline/src/llm/prompts/`. Each instructs the model to **respond with ONLY a JSON object, no markdown fences, no prose**. Each receives the LANGUAGE_DIRECTIVE when set.

## 5.1 file-analyzer prompt (called once per batch)

```
You are an expert code analyst. For each file below, produce knowledge-graph
nodes and edges. Structural facts (functions, classes, imports) have ALREADY
been extracted deterministically — do NOT re-derive them. Your job is the
semantic layer: summaries, tags, complexity, and relationship edges.

PROJECT: {name} — {description}. Languages: {languages}.
{LANGUAGE_DIRECTIVE}

== RULES ==
NODE for every file in the batch (no exceptions), typed by fileCategory:
  code/script/markup → "file"; config → "config"; docs → "document";
  infra → "service" (Dockerfile/compose/K8s) | "pipeline" (CI configs) | "resource" (Terraform);
  data → "table" (SQL) | "schema" (GraphQL/Proto/Prisma) | "endpoint" (OpenAPI).
ID conventions (EXACT): file:<relpath>, function:<relpath>:<name>,
  class:<relpath>:<name>, config:<relpath>, document:<relpath>, service:<relpath>,
  pipeline:<relpath>, table:<relpath>:<name>, schema:<relpath>, resource:<relpath>,
  endpoint:<relpath>:<name>. Never prefix with the project name. Never bare paths.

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
batchImportData: {json}
neighborMap (cross-batch neighbors with their exported symbols): {json}
Structural extraction results: {json}
Source (small files only): {sources}

== OUTPUT ==
Respond with ONLY: {"nodes": [...], "edges": [...]}
```

## 5.2 architecture-analyzer prompt

```
You are an expert software architect. Identify 3–10 logical architecture
layers for this codebase and assign EVERY file-level node to EXACTLY ONE layer.
{LANGUAGE_DIRECTIVE}

Use the precomputed structural signals (directory groups, import matrices,
pattern classifications) as primary evidence — directory structure is strong
evidence for layer boundaries; import direction reveals layering (API imports
Service imports Data, never reverse). Assign non-code nodes to sensible layers
(configs → a Configuration/Build layer or the layer they govern; docs →
Documentation; Dockerfiles/CI → Infrastructure). Typical layer palette:
API/Routes, Services/Business Logic, Data/Models, UI/Components, State,
Utilities, Types, Tests, Configuration, Documentation, Infrastructure —
but name layers after what THIS project actually has.

Signals: {json}
File-level nodes: {json}  // [{id, type, name, filePath, summary, tags}]
{previousLayers — when incremental: "Maintain these names/ids where possible"}

Respond with ONLY a JSON array:
[{"id":"layer:<kebab-name>","name":"...","description":"what belongs here","nodeIds":["file:...", ...]}]
```

## 5.3 tour-builder prompt

```
You are an expert technical educator. Design a guided tour of 5–15 steps that
takes a newcomer from "what is this project?" to "I understand how it works".
{LANGUAGE_DIRECTIVE}

Pedagogy: step 1 = README/overview; step 2 = entry point; then follow the BFS
dependency order outward (the precomputed reading order); explain tightly-
coupled clusters together in one step; weave in key non-code files (the
Dockerfile, the CI pipeline, the DB schema) where they fit the story; finish
with utilities/tests. Each description: 2–4 sentences explaining WHY this step
matters and what to look for. Optionally add a "languageLesson" string when a
step showcases a teachable language pattern (generics, closures, decorators,
async patterns, dependency injection).
Reference ONLY node IDs from the provided list.

Topology signals (fan-in/out rankings, entry-point scores, BFS order, clusters): {json}
Nodes: {json}   Layers: {json}   README head: {text}

Respond with ONLY a JSON array:
[{"order":1,"title":"...","description":"...","nodeIds":["document:README.md"],"languageLesson":"<optional>"}]
```

## 5.4 project-describer prompt

```
Given this README excerpt and package manifest, return ONLY:
{"name":"<from manifest, else dir name>","description":"<1–2 plain sentences,
no marketing fluff>","frameworks":["<only frameworks clearly evidenced by
dependencies>"]}
```

---

# 6. MERGE & NORMALIZATION (`merge-graphs.ts`) — EXACT RULES

Read all `intermediate/batch-*.json` (plus `batch-existing.json` on incremental runs). In one pass:

1. **ID normalization:** strip double prefixes (`file:file:x` → `file:x`); strip project-name prefixes (`myproj:file:x` → `file:x`); add missing prefixes by inferring from `type` (`type:"function"` with id `src/a.ts:fn` → `function:src/a.ts:fn`); alias `func` → `function`. Maintain an old→new ID map and **rewrite every edge endpoint** through it.
2. **Complexity aliases:** `low|trivial`→`simple`, `medium|moderate`→`moderate`, `high|very-high`→`complex`.
3. **Dedup:** nodes by id (last occurrence wins); edges by `(source, target, type)`.
4. **Import recovery pass (critical):** using the importMap as ground truth, for every code file ensure an `imports` edge exists per resolved target; synthesize any the LLM dropped (`weight 0.7, forward`). Log how many were recovered.
5. **tested_by canonicalization:** pass 1 — walk LLM `tested_by` edges; classify endpoints as test vs production by path conventions (`*.test.*`, `*.spec.*`, `test_*.py`, `*_test.go`, `*Test.java`, `__tests__/`, `tests/`); flip inverted edges to `production → test`; drop test↔test, prod↔prod, and orphan-endpoint edges. Pass 2 — supplement by path-convention pairing (`foo.ts` ↔ `foo.test.ts` in the same/adjacent dir). Tag tested production nodes with `"tested"`.
6. **Drop dangling edges** (either endpoint missing after all rewrites). Log every drop.
7. Log every correction to stderr with `Warning:`/`Info:` discipline: `Warning:` ONLY for fallbacks and data-loss events (these surface in the final report); `Info:` for routine normalizations.

Output: `intermediate/assembled-graph.json` + a structured correction report.

---

# 7. LLM CLIENT (`llm/client.ts`)

- Anthropic Messages API; `ANTHROPIC_API_KEY` from env; model from config (default a current fast Claude model for file-analyzer; allow a stronger model override for architecture/tour).
- Concurrency pool (default 5), exponential backoff on 429/5xx (max 3 retries), per-call timeout.
- `callForJSON(prompt, schema)`: send → strip ```json fences → `JSON.parse` → zod-validate against the expected shape → on failure, ONE retry appending: "Your previous response failed validation: {errors}. Respond with ONLY corrected JSON." → on second failure, throw a typed error the orchestrator catches (skip + warn).
- Token guard: estimate prompt size; if a batch prompt would exceed the context budget, split the batch in half and recurse.
- Cost tracking: accumulate input/output tokens per phase; print a cost summary at the end.

---

# 8. INCREMENTAL UPDATES & FINGERPRINTS

`fingerprint.ts` — per file: `{ filePath, contentHash (sha256), functions: [{name, params, exported, lineCount}], classes: [{name, methods, properties, exported, lineCount}], imports: [{source, specifiers}], exports: [names], totalLines }`. Store all in `fingerprints.json` with the commit hash.

Change classification per file (old vs new fingerprint):
- `NONE` — identical contentHash.
- `COSMETIC` — hash differs but functions/classes/imports/exports structurally identical → **re-analysis skipped, zero LLM cost**.
- `STRUCTURAL` — structure differs → re-analyze.

`change-classifier.ts` decision:
```
SKIP                — all NONE/COSMETIC (just update meta.json hash)
PARTIAL_UPDATE      — some STRUCTURAL, same directory set → re-analyze those files only
ARCHITECTURE_UPDATE — new/deleted directories OR >10 structural files → also re-run Phase 3 (+ tour)
FULL_UPDATE         — >30 structural files OR >50% of graph structurally changed → full pipeline
```

`codeatlas update` runs: diff since last hash → extension+ignore filter → fingerprint compare → classify → execute only the needed phases → rebuild fingerprints → meta.json. **Fingerprint rebuild must complete before meta.json is written.**

---

# 9. CONSUMER COMMANDS (cheap — retrieval protocols over the JSON)

Shared retrieval protocol (never load the whole graph into the LLM context): read the `project` section → find nodes matching query keywords in name/summary/tags/filePath → collect 1-hop edges around matches → identify the layers of matched nodes → feed only this subgraph to one LLM call.

- **chat:** protocol above → answer with concrete file/function references; if nothing matches, say so and suggest related terms that DO exist in the graph.
- **diff:** `git diff --name-only` (or `--base <branch>` → `base...HEAD`) → nodes by filePath → 1-hop = affected components → layers → report sections: Changed Components / Affected Components / Affected Layers / Risk Assessment (driven by complexity values, cross-layer edge count, blast radius) → write `diff-overlay.json`.
- **explain:** locate node (filePath, or `path:name`) → full edge neighborhood + layer + tour mentions → read actual source → deep-dive answer.
- **onboard:** project meta + layers + tour + **file-level nodes only** + complexity hotspots → write `ONBOARDING.md` with: Project Overview, Architecture Layers, Key Concepts, Guided Tour, File Map.

---

# 10. DASHBOARD SPECIFICATION

`codeatlas dashboard` starts a Vite dev server with these endpoints (middleware in vite.config.ts):

**Security (mandatory):** generate a random 16-byte hex token at startup; print `Dashboard: http://127.0.0.1:<port>?token=<hex>`. `/knowledge-graph.json`, `/diff-overlay.json`, and `/file-content?path=...` require the token. File serving additionally enforces: an **allowlist of paths derived from the graph's node filePaths**, normalization that rejects `..`/absolute/NUL paths, and a 1 MB size cap. A TokenGate component blocks the UI without the token.

**Views & navigation:**
- Load graph → zod-validate → render a WarningBanner listing issues instead of a blank screen on bad data.
- **Overview level:** layers rendered as cluster nodes with aggregated inter-layer edges (count badges). Click → **layer-detail level:** that layer's file nodes, grouped into directory containers; edges leaving the layer render as **portal nodes** (click jumps to the other layer). Breadcrumb for navigation. This aggregation is what keeps 1000+ node graphs usable — do NOT render the full flat graph by default.
- Layout: ELK layered algorithm **in a Web Worker** (never block the main thread); position cache per level.
- Right sidebar (≈360px): Info tab (ProjectOverview → NodeInfo on selection: summary, tags, complexity, languageNotes, grouped in/out edges as clickable chips, layer, tour mentions) and Files tab (tree built from graph filePaths).
- **CodeViewer:** slides up on file-node click; prism-highlighted source fetched from `/file-content`; expand-to-fullscreen.
- **SearchBar:** Fuse.js via core's SearchEngine — keys weighted name 0.4 / tags 0.3 / summary 0.2 / languageNotes 0.1, threshold 0.4, ignoreLocation, extended search with space-separated tokens OR-joined. Results jump-and-highlight.
- **FilterPanel:** node types, complexities, layers, edge categories (structural / behavioral / data-flow / dependencies / semantic / infrastructure).
- **Tour panel:** ordered steps; selecting a step highlights and fits its nodeIds; prev/next; shows languageLesson callouts.
- **Diff overlay toggle:** when diff-overlay.json exists, tint changed nodes (e.g., amber) and affected nodes (e.g., blue ring); legend.
- Node visuals: color by type, badge by complexity; edge styling by category; MiniMap + zoom controls; keyboard shortcuts (/ focus search, Esc deselect, arrows tour navigation).
- Theme: dark default — near-black background (#0a0a0a), one warm accent (#d4a574), a serif display font for headings; clean and restrained.
- State: a single Zustand store: graph, selection, navigation level, filters, search results, tour position, persona (optional: non-technical/junior/experienced detail levels).

---

# 11. BUILD ORDER & ACCEPTANCE CRITERIA

Build in this order. Do not start a milestone before the previous one's acceptance tests pass. Create a tiny fixture repo in `fixtures/sample-app/` (~15 files: TS app with src/routes, src/services, src/utils, a test file, README, tsconfig, Dockerfile, a GitHub workflow, a .sql migration) used by all integration tests.

**M1 — Core + deterministic scan.** types.ts + zod schema; tree-sitter WASM loading; TS/JS + Python extractors; dockerfile/yaml/markdown/sql parsers; scan-project; extract-import-map.
✅ Accept: scanning the fixture twice yields byte-identical scan-result.json; importMap correctly resolves all fixture imports (assert exact expected map); categories match the table; unit tests for extractors on snippet fixtures.

**M2 — Batching.** compute-batches with Louvain + splitting + pooling + neighborMap.
✅ Accept: deterministic across runs; fixture produces ≥1 code batch + Dockerfile cluster + workflow batch; neighborMap entries carry correct exported symbols; forced-Louvain-failure env flag exercises the count fallback.

**M3 — LLM pipeline end to end.** llm client; the 4 prompts; orchestrator phases 0–6; merge-graphs with all recovery passes; validate-graph; fingerprints.
✅ Accept: `codeatlas analyze fixtures/sample-app` produces a graph that passes validation with zero critical issues; imports edge count == Σ importMap lengths (recovery pass guarantees this even if the LLM drops some); every file-level node in exactly one layer; tour has 5–15 valid steps; rerun with no changes → "up to date"; touch a comment in one file → `update` classifies COSMETIC and spends zero LLM tokens; add a function → PARTIAL_UPDATE re-analyzes only that file's batch. Mock the LLM client in CI tests (record/replay fixtures) so tests don't need an API key.

**M4 — Dashboard.** Everything in §10.
✅ Accept: loads the fixture graph; overview→detail drill-down works; clicking a file shows code via the token-gated endpoint; requests without token are rejected; path traversal attempts (`?path=../../etc/passwd`) are rejected; search finds nodes by tag; tour navigation highlights nodes; deliberately corrupted graph shows the warning banner, not a blank page.

**M5 — Consumers + polish.** chat/diff/explain/onboard; cost summary; README with usage docs.
✅ Accept: `diff` on a branch with one changed fixture file lists correct affected components and writes a valid diff-overlay.json the dashboard renders; `onboard` writes a coherent ONBOARDING.md.

---

# 12. ENGINEERING RULES & KNOWN PITFALLS (ENCODE ALL OF THESE)

1. **Determinism everywhere** in non-LLM code: stable sorts, deterministic tiebreaks, reruns byte-identical. Add tests that assert it.
2. **Defensive normalization of every LLM output** — unwrap envelopes, rename legacy fields, fix IDs, drop dangling refs. Never hard-fail on format drift; never trust the LLM to follow the schema perfectly.
3. **Deterministic recovery passes** (import recovery, tested_by canonicalization) make LLM omissions survivable. Log recoveries so prompt quality regressions are visible.
4. **Always save partial results.** Every skipped batch/phase appears in the final summary. Never silently drop errors.
5. **Fingerprints before meta.json** — wrong order permanently breaks incremental updates.
6. **Preserve scan-result.json between runs** — re-scanning large repos is the most expensive redundant step.
7. **WASM tree-sitter, never native bindings.** Wrap all dynamic `import()` paths in `pathToFileURL()` (raw `C:\` paths crash Node ESM on Windows).
8. **Concurrency-safe temp files:** every batch's temp/output paths include the batchIndex.
9. **Strict output naming + post-step existence verification** for per-batch artifacts; the merge reads `batch-(\d+)\.json` only.
10. **stderr discipline:** `Warning:` strictly for fallbacks/degradations (bubbled to the final report); `Info:` for routine notes.
11. **Token-gate + allowlist + traversal-reject + size-cap** the dashboard file endpoint — a localhost server exposing arbitrary source is a real exfiltration surface.
12. **Bounded I/O parallelism** (~64 concurrent reads) when reading thousands of files; parsing stays on the main thread (WASM is single-threaded).
13. **Human confirmation gates only where they pay:** the ignore-file review and the >400-file cost warning; everything else autonomous (all gates skippable with `--yes`).
14. **Browser-safe core subpath exports** — the dashboard must never import core's Node-dependent main entry.
15. Write `DECISIONS.md` entries for every judgment call you make beyond this spec.

---

# 13. DEFINITION OF DONE

- All five milestones' acceptance criteria pass (`pnpm test` green, including the determinism and recovery-pass tests).
- `codeatlas analyze` on a real-world medium repo (~100–300 files) completes, produces a valid graph, and prints a cost summary.
- The dashboard renders that graph smoothly with drill-down, search, code viewing, and the tour.
- `codeatlas update` after a cosmetic commit spends zero LLM tokens; after a structural commit re-analyzes only affected batches.
- README documents installation, all commands, the data model, and how to add a new language (config + extractor only).

Begin with Milestone 1. Show me the monorepo scaffold and `types.ts` first, then proceed milestone by milestone, running tests after each.
