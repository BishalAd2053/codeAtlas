// Deterministic per-batch structural extraction via the PluginRegistry.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { registry, type Batch, type FileStructure } from "@codeatlas/core";
import { mapLimit } from "./scan-project.js";

export interface BatchStructures {
  structures: FileStructure[];
  /** Source text per file: full text ≤400 lines, else structure + head/tail 60 lines. */
  sources: Record<string, string>;
  contents: Record<string, string>;
}

export async function extractStructure(root: string, batch: Batch): Promise<BatchStructures> {
  const structures: FileStructure[] = [];
  const sources: Record<string, string> = {};
  const contents: Record<string, string> = {};
  const results = await mapLimit(batch.files, 16, async (f) => {
    let content = "";
    try {
      content = await readFile(join(root, f.path), "utf8");
    } catch (err) {
      process.stderr.write(`Warning: cannot read ${f.path}: ${String(err)}\n`);
    }
    const structure = await registry.analyzeFile(f.path, content);
    const lines = content.split("\n");
    const excerpt =
      lines.length <= 400
        ? content
        : [
            ...lines.slice(0, 60),
            `\n/* ... ${lines.length - 120} lines omitted ... */\n`,
            ...lines.slice(-60),
          ].join("\n");
    return { path: f.path, structure, excerpt, content };
  });
  for (const r of results.sort((a, b) => a.path.localeCompare(b.path))) {
    structures.push(r.structure);
    sources[r.path] = r.excerpt;
    contents[r.path] = r.content;
  }
  return { structures, sources, contents };
}
