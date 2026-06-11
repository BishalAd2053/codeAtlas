// Build the project-internal import map — the single source of truth for import edges.
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { registry, type ImportMap, type ScannedFile } from "@codeatlas/core";
import { mapLimit } from "./scan-project.js";

function posix(p: string): string {
  return p.replace(/\\/g, "/");
}

/** Resolve `./a/../b` style segments without touching the filesystem. */
function normalizeRel(base: string, spec: string): string {
  const baseDir = base.includes("/") ? base.slice(0, base.lastIndexOf("/")) : "";
  const parts = (baseDir ? baseDir.split("/") : []).concat(spec.split("/"));
  const out: string[] = [];
  for (const part of parts) {
    if (part === "." || part === "") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

function resolveTsJs(importer: string, spec: string, fileSet: Set<string>): string | null {
  if (!spec.startsWith(".")) return null; // external package
  const base = normalizeRel(importer, spec);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    `${base}.mjs`,
    `${base}.cjs`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
    `${base}/index.js`,
  ];
  // TS ESM style: ./foo.js -> foo.ts
  if (/\.(js|mjs|cjs)$/.test(base)) {
    const stripped = base.replace(/\.(js|mjs|cjs)$/, "");
    candidates.push(`${stripped}.ts`, `${stripped}.tsx`);
  }
  for (const c of candidates) if (fileSet.has(c)) return c;
  return null;
}

function resolvePython(importer: string, spec: string, fileSet: Set<string>): string | null {
  // relative: .mod / ..pkg.mod  — leading dots
  const relMatch = /^(\.+)(.*)$/.exec(spec);
  let modulePath: string;
  if (relMatch) {
    const ups = relMatch[1].length;
    const rest = relMatch[2];
    let dir = importer.includes("/") ? importer.slice(0, importer.lastIndexOf("/")) : "";
    for (let i = 1; i < ups; i++) dir = dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : "";
    modulePath = (dir ? dir + "/" : "") + rest.split(".").filter(Boolean).join("/");
  } else {
    modulePath = spec.split(".").join("/");
  }
  modulePath = modulePath.replace(/\/+$/, "");
  const candidates = [`${modulePath}.py`, `${modulePath}/__init__.py`];
  for (const c of candidates) if (fileSet.has(c)) return c;
  return null;
}

function resolveJava(spec: string, fileSet: Set<string>): string | null {
  // com.example.Foo -> any src tree ending with com/example/Foo.java
  const tail = spec.replace(/\.\*$/, "").split(".").join("/") + ".java";
  for (const f of fileSet) if (f.endsWith(tail)) return f;
  // wildcard import of a package: skip
  return null;
}

function resolveGo(spec: string, fileSet: Set<string>, goModule: string | null): string | null {
  if (!goModule || !spec.startsWith(goModule)) return null;
  const rel = spec.slice(goModule.length).replace(/^\//, "");
  // package import -> any .go file in that dir; pick lexicographically first
  const matches = [...fileSet].filter((f) => {
    const dir = f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "";
    return dir === rel && f.endsWith(".go");
  });
  return matches.sort()[0] ?? null;
}

function readGoModule(root: string): string | null {
  const p = join(root, "go.mod");
  if (!existsSync(p)) return null;
  const m = /^module\s+(\S+)/m.exec(readFileSync(p, "utf8"));
  return m ? m[1] : null;
}

/**
 * Build the importMap: every scanned file gets an entry (non-code = []).
 * Targets are project-internal forward-slash relative paths only.
 */
export async function extractImportMap(root: string, files: ScannedFile[]): Promise<ImportMap> {
  const fileSet = new Set(files.map((f) => posix(f.path)));
  const goModule = readGoModule(root);
  const importMap: ImportMap = {};

  const entries = await mapLimit(files, 64, async (f) => {
    const path = posix(f.path);
    if (f.fileCategory !== "code") return [path, []] as const;
    let content: string;
    try {
      content = await readFile(join(root, f.path), "utf8");
    } catch (err) {
      process.stderr.write(`Warning: failed to read ${path}: ${String(err)}\n`);
      return [path, []] as const;
    }
    const structure = await registry.analyzeFile(path, content);
    const resolved = new Set<string>();
    for (const imp of structure.imports) {
      let target: string | null = null;
      switch (f.language) {
        case "typescript":
        case "tsx":
        case "javascript":
          target = resolveTsJs(path, imp.source, fileSet);
          break;
        case "python":
          target = resolvePython(path, imp.source, fileSet);
          break;
        case "java":
          target = resolveJava(imp.source, fileSet);
          break;
        case "go":
          target = resolveGo(imp.source, fileSet, goModule);
          break;
      }
      if (target && target !== path) resolved.add(target);
    }
    return [path, [...resolved].sort()] as const;
  });

  for (const [path, targets] of entries) importMap[path] = [...targets];
  // deterministic key order
  const sorted: ImportMap = {};
  for (const k of Object.keys(importMap).sort()) sorted[k] = importMap[k];
  return sorted;
}
