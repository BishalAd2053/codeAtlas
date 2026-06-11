// M3 acceptance: end-to-end pipeline on the fixture with a mocked LLM.
import { beforeAll, describe, expect, it } from "vitest";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { KnowledgeGraph } from "@codeatlas/core";
import { FILE_LEVEL_NODE_TYPES } from "@codeatlas/core";
import { runAnalyze } from "./orchestrator.js";
import { runUpdate } from "./update.js";
import { validateGraph } from "./validate-graph.js";
import { MockLLM } from "./llm/mock-client.js";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(here, "..", "..", "..", "fixtures", "sample-app");

let work: string;
let graph: KnowledgeGraph;

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "codeatlas-e2e-"));
  cpSync(FIXTURE, work, { recursive: true });
  const result = await runAnalyze({ root: work, full: true, yes: true, llm: new MockLLM() });
  expect(result).not.toBeNull();
  graph = result!;
}, 120000);

describe("analyze end-to-end (mock LLM)", () => {
  it("produces a graph with zero critical issues", () => {
    const result = validateGraph(graph);
    expect(result.issues).toEqual([]);
  });

  it("ID prefixes match node types despite sloppy LLM output", () => {
    for (const n of graph.nodes) {
      expect(n.id.startsWith(`${n.type}:`), `${n.id} should start with ${n.type}:`).toBe(true);
    }
    // the fixture must yield typed non-file nodes
    expect(graph.nodes.some((n) => n.type === "config")).toBe(true);
    expect(graph.nodes.some((n) => n.type === "document")).toBe(true);
    expect(graph.nodes.some((n) => n.type === "service")).toBe(true);
    expect(graph.nodes.some((n) => n.type === "pipeline")).toBe(true);
    expect(graph.nodes.some((n) => n.type === "table")).toBe(true);
  });

  it("imports edge count equals sum of importMap lengths (recovery pass)", () => {
    const scan = JSON.parse(
      readFileSync(join(work, ".codeatlas", "intermediate", "scan-result.json"), "utf8"),
    );
    const expected = Object.values(scan.importMap as Record<string, string[]>).reduce(
      (a, b) => a + b.length,
      0,
    );
    const got = graph.edges.filter((e) => e.type === "imports").length;
    expect(got).toBe(expected);
  });

  it("every file-level node is in exactly one layer", () => {
    const counts = new Map<string, number>();
    for (const l of graph.layers)
      for (const id of l.nodeIds) counts.set(id, (counts.get(id) ?? 0) + 1);
    for (const n of graph.nodes) {
      if (!FILE_LEVEL_NODE_TYPES.includes(n.type)) continue;
      expect(counts.get(n.id), `${n.id} layer count`).toBe(1);
    }
  });

  it("tour has 5–15 sequential steps with valid node refs", () => {
    expect(graph.tour.length).toBeGreaterThanOrEqual(5);
    expect(graph.tour.length).toBeLessThanOrEqual(15);
    const ids = new Set(graph.nodes.map((n) => n.id));
    graph.tour.forEach((s, i) => {
      expect(s.order).toBe(i + 1);
      for (const id of s.nodeIds) expect(ids.has(id)).toBe(true);
    });
  });

  it("tested_by canonicalized to production → test", () => {
    const tb = graph.edges.filter((e) => e.type === "tested_by");
    expect(tb.length).toBeGreaterThan(0);
    for (const e of tb) {
      expect(e.source).toContain("user-service.ts");
      expect(e.target).toContain("user-service.test.ts");
    }
  });

  it("writes meta.json, fingerprints.json, and preserves scan-result.json", () => {
    expect(existsSync(join(work, ".codeatlas", "meta.json"))).toBe(true);
    expect(existsSync(join(work, ".codeatlas", "fingerprints.json"))).toBe(true);
    expect(existsSync(join(work, ".codeatlas", "intermediate", "scan-result.json"))).toBe(true);
    expect(existsSync(join(work, ".codeatlas", "intermediate", "batches.json"))).toBe(false);
  });
});

describe("incremental update", () => {
  it("cosmetic change → SKIP with zero LLM tokens", async () => {
    const target = join(work, "src", "utils", "logger.ts");
    writeFileSync(target, readFileSync(target, "utf8") + "\n// a harmless comment\n", "utf8");
    const llm = new MockLLM();
    await runUpdate({ root: work, yes: true, llm });
    expect(Object.keys(llm.cost.byPhase)).toEqual([]); // no LLM calls at all
  }, 60000);

  it("structural change → PARTIAL_UPDATE re-analyzes only affected batches", async () => {
    const target = join(work, "src", "utils", "validation.ts");
    writeFileSync(
      target,
      readFileSync(target, "utf8") +
        "\nexport function isUUID(s: string): boolean {\n  return /^[0-9a-f-]{36}$/.test(s);\n}\n",
      "utf8",
    );
    const llm = new MockLLM();
    await runUpdate({ root: work, yes: true, llm });
    // analyze phase ran, but on fewer batches than a full run (fixture has 6 batches)
    const analyzeCalls = llm.cost.byPhase["analyze"]?.calls ?? 0;
    expect(analyzeCalls).toBeGreaterThanOrEqual(1);
    expect(analyzeCalls).toBeLessThan(4);
    const updated: KnowledgeGraph = JSON.parse(
      readFileSync(join(work, ".codeatlas", "knowledge-graph.json"), "utf8"),
    );
    expect(updated.nodes.some((n) => n.id === "function:src/utils/validation.ts:isUUID")).toBe(true);
    // untouched nodes survive
    expect(updated.nodes.some((n) => n.id === "document:README.md")).toBe(true);
    expect(validateGraph(updated).issues).toEqual([]);
  }, 120000);
});
