// Phase 1 SCAN — deterministic file enumeration + categorization.
import { execFileSync } from "node:child_process";
import { readFile, readdir, stat } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  IgnoreFilter,
  categorizeFile,
  languageForPath,
  type ScannedFile,
} from "@codeatlas/core";

/** Enumerate files via `git ls-files`; fall back to a recursive walk. Returns repo-relative forward-slash paths. */
export async function enumerateFiles(root: string): Promise<string[]> {
  try {
    const out = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    const files = out.split("\n").map((l) => l.trim()).filter(Boolean);
    if (files.length > 0) return files.sort();
  } catch {
    // not a git repo — fall through
  }
  const results: string[] = [];
  async function walkDir(dir: string, rel: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (err) {
      process.stderr.write(`Warning: cannot read directory ${rel || "."}: ${String(err)}\n`);
      return;
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name === ".git" || e.name === "node_modules") continue;
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walkDir(join(dir, e.name), childRel);
      else if (e.isFile()) results.push(childRel);
    }
  }
  await walkDir(root, "");
  return results.sort();
}

/** Bounded-parallelism mapper (~64 concurrent reads, spec §12.12). */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export interface ScanFilesResult {
  files: ScannedFile[];
  filteredByIgnore: number;
}

export async function scanFiles(root: string, filter: IgnoreFilter): Promise<ScanFilesResult> {
  const all = await enumerateFiles(root);
  const { kept, filtered } = filter.filter(all);
  const files = await mapLimit(kept, 64, async (path): Promise<ScannedFile | null> => {
    try {
      const full = join(root, path);
      const st = await stat(full);
      if (st.size > 5 * 1024 * 1024) {
        process.stderr.write(`Warning: skipping ${path} (>5MB)\n`);
        return null;
      }
      const content = await readFile(full, "utf8");
      return {
        path,
        language: languageForPath(path),
        sizeLines: content.split("\n").length,
        fileCategory: categorizeFile(path),
      };
    } catch (err) {
      process.stderr.write(`Warning: failed to scan ${path}: ${String(err)}\n`);
      return null;
    }
  });
  const ok = files.filter((f): f is ScannedFile => f !== null);
  ok.sort((a, b) => a.path.localeCompare(b.path));
  return { files: ok, filteredByIgnore: filtered };
}

export function loadIgnoreFilter(root: string): IgnoreFilter {
  const ignorePath = join(root, ".codeatlas", ".codeatlasignore");
  let userPatterns: string[] = [];
  if (existsSync(ignorePath)) {
    userPatterns = readFileSync(ignorePath, "utf8").split("\n");
  }
  return new IgnoreFilter(userPatterns);
}

/** Detect entry point per the ordered conventional list (spec §4 phase 0.5). */
export function detectEntryPoint(files: string[]): string | undefined {
  const set = new Set(files);
  const ordered = [
    "src/index.ts",
    "src/main.ts",
    "src/App.tsx",
    "index.js",
    "main.py",
    "manage.py",
    "app.py",
    "main.go",
  ];
  for (const c of ordered) if (set.has(c)) return c;
  const cmdMain = files.filter((f) => /^cmd\/[^/]+\/main\.go$/.test(f)).sort();
  if (cmdMain.length) return cmdMain[0];
  const javaApp = files.filter((f) => /^src\/main\/java\/.*Application\.java$/.test(f)).sort();
  if (javaApp.length) return javaApp[0];
  if (set.has("Program.cs")) return "Program.cs";
  return undefined;
}

/** Detect languages present (code files only), most common first. */
export function detectLanguages(files: ScannedFile[]): string[] {
  const counts = new Map<string, number>();
  for (const f of files) {
    if (f.fileCategory !== "code" || f.language === "unknown") continue;
    counts.set(f.language, (counts.get(f.language) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([l]) => l);
}

const FRAMEWORK_TABLE: Record<string, string> = {
  react: "React",
  vue: "Vue",
  next: "Next.js",
  express: "Express",
  fastify: "Fastify",
  django: "Django",
  flask: "Flask",
  fastapi: "FastAPI",
  "spring-boot": "Spring Boot",
  "spring-boot-starter": "Spring Boot",
  gin: "Gin",
  rails: "Rails",
  svelte: "Svelte",
  angular: "Angular",
  "@angular/core": "Angular",
  nestjs: "NestJS",
  "@nestjs/core": "NestJS",
};

/** Deterministic framework detection from manifest deps + infra file presence. */
export function detectFrameworks(root: string, files: string[]): string[] {
  const found = new Set<string>();
  const pkgPath = join(root, "package.json");
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      for (const dep of Object.keys(deps ?? {})) {
        const key = dep.toLowerCase();
        if (FRAMEWORK_TABLE[key]) found.add(FRAMEWORK_TABLE[key]);
        for (const [k, v] of Object.entries(FRAMEWORK_TABLE))
          if (key === k || key.startsWith(`${k}/`) || key.startsWith(`${k}-`)) found.add(v);
      }
    } catch {
      /* unreadable manifest */
    }
  }
  for (const manifest of ["pyproject.toml", "requirements.txt"]) {
    const p = join(root, manifest);
    if (existsSync(p)) {
      const content = readFileSync(p, "utf8").toLowerCase();
      for (const [k, v] of Object.entries(FRAMEWORK_TABLE))
        if (new RegExp(`\\b${k.replace(/[-/]/g, "[-/]")}\\b`).test(content)) found.add(v);
    }
  }
  if (files.some((f) => /^|\//.test(f) && f.split("/").pop()!.toLowerCase().startsWith("dockerfile")))
    found.add("Docker");
  if (files.some((f) => f.endsWith(".tf"))) found.add("Terraform");
  if (files.some((f) => f.startsWith(".github/workflows/"))) found.add("GitHub Actions");
  return [...found].sort();
}

/** Read the primary manifest content for the project-describer prompt. */
export function readPrimaryManifest(root: string): { name: string; content: string } | null {
  for (const m of ["package.json", "pyproject.toml", "pom.xml", "go.mod"]) {
    const p = join(root, m);
    if (existsSync(p)) return { name: m, content: readFileSync(p, "utf8").slice(0, 4000) };
  }
  return null;
}
