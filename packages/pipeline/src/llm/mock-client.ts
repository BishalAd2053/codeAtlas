// Deterministic mock LLM for CI tests (no API key needed). Deliberately produces
// slightly sloppy output (file: prefix on everything, some dropped imports edges)
// to exercise the merge/normalization recovery passes.
import type { ZodType } from "zod";
import type { CostTracker, LLMCallOptions, LLMLike } from "./client.js";
import { newCostTracker } from "./client.js";

interface PromptFile {
  path: string;
  fileCategory: string;
  sizeLines: number;
}

function typeForCategory(path: string, category: string): string {
  const base = path.split("/").pop()!.toLowerCase();
  switch (category) {
    case "config":
      return "config";
    case "docs":
      return "document";
    case "infra":
      if (base.startsWith("dockerfile") || base.startsWith("docker-compose") || path.includes("k8s/")) return "service";
      if (path.includes(".github/workflows/")) return "pipeline";
      if (base.endsWith(".tf")) return "resource";
      return "service";
    case "data":
      if (base.endsWith(".sql")) return "table";
      return "schema";
    default:
      return "file";
  }
}

export class MockLLM implements LLMLike {
  readonly model = "mock-model";
  readonly maxConcurrency = 5;
  readonly cost: CostTracker = newCostTracker();
  /** When true, mimics the prior-build bug: every ID stamped with "file:" regardless of type. */
  sloppyPrefixes = true;
  /** Drop every other imports edge to exercise the recovery pass. */
  dropImports = true;

  async callForJSON<T>(prompt: string, schema: ZodType<T>, opts: LLMCallOptions): Promise<T> {
    const t = this.cost.byPhase[opts.phase] ?? { inputTokens: 0, outputTokens: 0, calls: 0 };
    t.inputTokens += Math.ceil(prompt.length / 4);
    t.outputTokens += 200;
    t.calls += 1;
    this.cost.byPhase[opts.phase] = t;

    let result: unknown;
    if (prompt.includes("README excerpt and package manifest")) {
      result = { name: "sample-app", description: "A tiny sample REST API used for integration tests.", frameworks: ["Express"] };
    } else if (prompt.includes("expert code analyst")) {
      result = this.fileAnalyzer(prompt);
    } else if (prompt.includes("expert software architect")) {
      result = this.architecture(prompt);
    } else if (prompt.includes("expert technical educator")) {
      result = this.tour(prompt);
    } else if (prompt.includes('"Project Overview" and "Key Concepts"')) {
      result = {
        overview: "A small REST API used as a test fixture. It exposes user and health routes backed by an in-memory service layer.",
        keyConcepts: "- Routes delegate to services\n- Validation utilities are shared\n- Users are stored in memory",
      };
    } else if (prompt.includes('{"explanation"')) {
      result = { explanation: "Mock explanation of the component and its role." };
    } else {
      result = { answer: "mock answer" };
    }
    const parsed = schema.safeParse(result);
    if (!parsed.success) throw new Error(`MockLLM produced invalid shape: ${parsed.error.message}`);
    return parsed.data;
  }

  private extractSection(prompt: string, label: string): unknown {
    const idx = prompt.indexOf(label);
    if (idx < 0) return null;
    const rest = prompt.slice(idx + label.length);
    // find first JSON value and parse incrementally to its end
    const start = rest.search(/[[{]/);
    if (start < 0) return null;
    const s = rest.slice(start);
    let depth = 0;
    let inStr = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inStr) {
        if (ch === "\\") i++;
        else if (ch === '"') inStr = false;
      } else if (ch === '"') inStr = true;
      else if (ch === "{" || ch === "[") depth++;
      else if (ch === "}" || ch === "]") {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(s.slice(0, i + 1));
          } catch {
            return null;
          }
        }
      }
    }
    return null;
  }

  private fileAnalyzer(prompt: string): unknown {
    const files = (this.extractSection(prompt, "Files in this batch") as PromptFile[]) ?? [];
    const importData = (this.extractSection(prompt, "batchImportData:") as Record<string, string[]>) ?? {};
    const structures = (this.extractSection(prompt, "Structural extraction results:") as {
      path: string;
      functions: { name: string; startLine: number; endLine: number; exported?: boolean }[];
      classes: { name: string; startLine: number; endLine: number; methods: string[]; exported?: boolean }[];
      definitions?: string[];
    }[]) ?? [];
    const structByPath = new Map(structures.map((s) => [s.path, s]));

    const nodes: unknown[] = [];
    const edges: unknown[] = [];
    for (const f of files) {
      const type = typeForCategory(f.path, f.fileCategory);
      // sloppy: always "file:" prefix (prior-build bug) — merge must fix this
      const idPrefix = this.sloppyPrefixes ? "file" : type;
      const fileId = `${idPrefix}:${f.path}`;
      const properId = `${type}:${f.path}`;
      nodes.push({
        id: fileId,
        type,
        name: f.path.split("/").pop(),
        filePath: f.path,
        summary: `Provides the ${f.path.split("/").pop()} functionality for the sample application.`,
        tags: ["mock", f.fileCategory, "sample"],
        complexity: f.sizeLines < 50 ? "simple" : f.sizeLines <= 200 ? "moderate" : "complex",
      });
      const st = structByPath.get(f.path);
      if (st) {
        for (const fn of st.functions ?? []) {
          if (!(fn.exported || fn.endLine - fn.startLine + 1 >= 10)) continue;
          const fid = `function:${f.path}:${fn.name}`;
          nodes.push({
            id: fid, type: "function", name: fn.name, filePath: f.path,
            lineRange: [fn.startLine, fn.endLine],
            summary: `Implements the ${fn.name} operation.`,
            tags: ["function", "mock", "sample"], complexity: "simple",
          });
          edges.push({ source: fileId, target: fid, type: "contains", direction: "forward", weight: 1.0 });
          if (fn.exported) edges.push({ source: fileId, target: fid, type: "exports", direction: "forward", weight: 0.8 });
        }
        for (const c of st.classes ?? []) {
          const cid = `class:${f.path}:${c.name}`;
          nodes.push({
            id: cid, type: "class", name: c.name, filePath: f.path,
            lineRange: [c.startLine, c.endLine],
            summary: `Defines the ${c.name} type with ${c.methods?.length ?? 0} methods.`,
            tags: ["class", "mock", "sample"], complexity: "simple",
          });
          edges.push({ source: fileId, target: cid, type: "contains", direction: "forward", weight: 1.0 });
          if (c.exported) edges.push({ source: fileId, target: cid, type: "exports", direction: "forward", weight: 0.8 });
        }
        if (type === "table") {
          for (const d of st.definitions ?? []) {
            if (d.startsWith("idx")) continue;
            const tid = `table:${f.path}:${d}`;
            nodes.push({
              id: tid, type: "table", name: d, filePath: f.path,
              summary: `Database table ${d} defined by this migration.`,
              tags: ["table", "database", "migration"], complexity: "simple",
            });
            edges.push({ source: properId, target: tid, type: "migrates", direction: "forward", weight: 0.7 });
          }
        }
      }
      // imports — drop every 2nd to exercise recovery
      const targets = importData[f.path] ?? [];
      targets.forEach((tgt, i) => {
        if (this.dropImports && i % 2 === 1) return;
        edges.push({ source: fileId, target: `file:${tgt}`, type: "imports", direction: "forward", weight: 0.7 });
      });
      // tested_by: emit inverted on purpose (test -> production) for canonicalization
      if (/\.test\./.test(f.path)) {
        const prod = targets[0];
        if (prod) edges.push({ source: fileId, target: `file:${prod}`, type: "tested_by", direction: "forward", weight: 0.5 });
      }
      if (type === "document") {
        edges.push({ source: fileId, target: "file:src/index.ts", type: "documents", direction: "forward", weight: 0.5 });
      }
      if (type === "service") {
        edges.push({ source: fileId, target: "file:src/index.ts", type: "deploys", direction: "forward", weight: 0.7 });
      }
      if (type === "pipeline") {
        edges.push({ source: fileId, target: "file:src/services/user-service.test.ts", type: "triggers", direction: "forward", weight: 0.6 });
      }
      if (type === "config" && f.path === "tsconfig.json") {
        edges.push({ source: fileId, target: "file:src/index.ts", type: "configures", direction: "forward", weight: 0.6 });
      }
    }
    return { nodes, edges };
  }

  private architecture(prompt: string): unknown {
    const nodes = (this.extractSection(prompt, "File-level nodes:") as { id: string; filePath?: string }[]) ?? [];
    const layers: Record<string, string[]> = {};
    for (const n of nodes) {
      const p = n.filePath ?? n.id;
      const layer = p.startsWith("src/routes") ? "API Layer"
        : p.startsWith("src/services") ? "Service Layer"
        : p.startsWith("src/utils") ? "Utilities"
        : p.startsWith("src/") ? "Application Core"
        : p.includes("Dockerfile") || p.startsWith(".github") ? "Infrastructure"
        : p.endsWith(".md") ? "Documentation"
        : p.endsWith(".sql") ? "Data"
        : "Configuration";
      (layers[layer] ??= []).push(n.id);
    }
    return Object.entries(layers).map(([name, nodeIds]) => ({
      id: `layer:${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      name,
      description: `${name} of the application.`,
      nodeIds,
    }));
  }

  private tour(prompt: string): unknown {
    const nodes = (this.extractSection(prompt, "Nodes:") as { id: string }[]) ?? [];
    const ids = nodes.map((n) => n.id);
    const pick = (pred: (id: string) => boolean) => ids.filter(pred).slice(0, 3);
    const steps = [
      { title: "Project Overview", ids: pick((i) => i.includes("README")) },
      { title: "Entry Point", ids: pick((i) => i.includes("index.ts")) },
      { title: "Routes", ids: pick((i) => i.includes("routes/")) },
      { title: "Services", ids: pick((i) => i.includes("services/") && !i.includes(".test.")) },
      { title: "Utilities", ids: pick((i) => i.includes("utils/")) },
      { title: "Infrastructure", ids: pick((i) => i.includes("Dockerfile") || i.includes("workflows")) },
      { title: "Tests", ids: pick((i) => i.includes(".test.")) },
    ].filter((s) => s.ids.length > 0);
    return steps.map((s, i) => ({
      order: i + 1,
      title: s.title,
      description: `This step covers ${s.title.toLowerCase()}. Look at how the pieces connect and why they are organized this way.`,
      nodeIds: s.ids,
    }));
  }
}
