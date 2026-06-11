// Language registry: extension <-> language <-> grammar <-> category.
// Adding a language = add an entry here + an extractor file.
import type { FileCategory } from "../types.js";

export interface LanguageConfig {
  id: string; // e.g. "typescript"
  extensions: string[]; // with dot
  grammarWasm?: string; // wasm filename in core/wasm, when tree-sitter-parseable
  category: FileCategory;
}

export const LANGUAGES: LanguageConfig[] = [
  { id: "typescript", extensions: [".ts", ".mts", ".cts"], grammarWasm: "tree-sitter-typescript.wasm", category: "code" },
  { id: "tsx", extensions: [".tsx"], grammarWasm: "tree-sitter-tsx.wasm", category: "code" },
  { id: "javascript", extensions: [".js", ".mjs", ".cjs", ".jsx"], grammarWasm: "tree-sitter-javascript.wasm", category: "code" },
  { id: "python", extensions: [".py"], grammarWasm: "tree-sitter-python.wasm", category: "code" },
  { id: "java", extensions: [".java"], grammarWasm: "tree-sitter-java.wasm", category: "code" },
  { id: "go", extensions: [".go"], grammarWasm: "tree-sitter-go.wasm", category: "code" },
  { id: "markdown", extensions: [".md", ".mdx", ".rst", ".txt"], category: "docs" },
  { id: "yaml", extensions: [".yaml", ".yml"], category: "config" },
  { id: "json", extensions: [".json"], category: "config" },
  { id: "toml", extensions: [".toml"], category: "config" },
  { id: "xml", extensions: [".xml", ".csproj"], category: "config" },
  { id: "ini", extensions: [".ini", ".env", ".properties"], category: "config" },
  { id: "gradle", extensions: [".gradle"], category: "config" },
  { id: "terraform", extensions: [".tf", ".tfvars"], category: "infra" },
  { id: "sql", extensions: [".sql"], category: "data" },
  { id: "graphql", extensions: [".graphql", ".gql"], category: "data" },
  { id: "proto", extensions: [".proto"], category: "data" },
  { id: "prisma", extensions: [".prisma"], category: "data" },
  { id: "csv", extensions: [".csv"], category: "data" },
  { id: "shell", extensions: [".sh", ".bash", ".ps1", ".bat"], category: "script" },
  { id: "html", extensions: [".html"], category: "markup" },
  { id: "css", extensions: [".css", ".scss", ".less"], category: "markup" },
];

const extMap = new Map<string, LanguageConfig>();
for (const lang of LANGUAGES) for (const ext of lang.extensions) extMap.set(ext, lang);

export function languageForExtension(ext: string): LanguageConfig | undefined {
  return extMap.get(ext.toLowerCase());
}

function basename(p: string): string {
  const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return i >= 0 ? p.slice(i + 1) : p;
}

function extOf(p: string): string {
  const b = basename(p);
  const i = b.lastIndexOf(".");
  return i > 0 ? b.slice(i).toLowerCase() : "";
}

/**
 * Priority-ordered categorization (spec §4 phase 1): filename/path rules beat extension rules.
 */
export function categorizeFile(relPath: string): FileCategory {
  const p = relPath.replace(/\\/g, "/");
  const base = basename(p);
  const lower = base.toLowerCase();

  if (base === "LICENSE" || lower.startsWith("license.")) return "code"; // spec exception (ignored by default anyway)
  if (
    lower.startsWith("dockerfile") ||
    lower.startsWith("docker-compose.") ||
    base === "Makefile" ||
    base === "Jenkinsfile" ||
    base === ".gitlab-ci.yml" ||
    p.startsWith(".github/workflows/") ||
    p.includes("/k8s/") ||
    p.startsWith("k8s/")
  ) {
    return "infra";
  }
  const ext = extOf(p);
  if ([".md", ".mdx", ".rst", ".txt"].includes(ext)) return "docs";
  if ([".yaml", ".yml", ".json", ".toml", ".xml", ".ini", ".env", ".properties", ".gradle", ".csproj"].includes(ext))
    return "config";
  if ([".tf", ".tfvars"].includes(ext)) return "infra";
  if ([".sql", ".graphql", ".gql", ".proto", ".prisma", ".csv"].includes(ext)) return "data";
  if ([".sh", ".bash", ".ps1", ".bat"].includes(ext)) return "script";
  if ([".html", ".css", ".scss", ".less"].includes(ext)) return "markup";
  return "code";
}

/** Language id for a path; "unknown" if not in the registry. */
export function languageForPath(relPath: string): string {
  const base = basename(relPath).toLowerCase();
  if (base.startsWith("dockerfile")) return "dockerfile";
  const lang = languageForExtension(extOf(relPath));
  return lang ? lang.id : "unknown";
}

/** Grammar wasm filename for a path, when tree-sitter parseable. */
export function grammarForPath(relPath: string): string | undefined {
  const lang = languageForExtension(extOf(relPath));
  return lang?.grammarWasm;
}
