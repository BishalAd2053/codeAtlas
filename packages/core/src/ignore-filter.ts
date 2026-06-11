// .codeatlasignore handling. Pure logic (string-in, matcher-out) — fs handled by callers.
import ignoreFactory, { type Ignore } from "ignore";

export const BUILT_IN_IGNORES = [
  "node_modules/",
  ".git/",
  "dist/",
  "build/",
  "target/",
  "coverage/",
  "venv/",
  ".venv/",
  "__pycache__/",
  "*.lock",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "*.min.js",
  "*.map",
  "*.png",
  "*.jpg",
  "*.jpeg",
  "*.gif",
  "*.svg",
  "*.ico",
  "*.webp",
  "*.woff",
  "*.woff2",
  "*.ttf",
  "*.eot",
  "*.otf",
  "*.mp3",
  "*.mp4",
  "*.mov",
  "*.avi",
  "*.pdf",
  "*.zip",
  "*.tar",
  "*.gz",
  "*.exe",
  "*.dll",
  "*.so",
  "*.dylib",
  "*.wasm",
  ".idea/",
  ".vscode/",
  ".codeatlas/",
  "LICENSE",
  "*.log",
];

export class IgnoreFilter {
  private ig: Ignore;

  /** userPatterns: lines from .codeatlasignore (may contain `!` negations re-including defaults). */
  constructor(userPatterns: string[] = []) {
    this.ig = ignoreFactory();
    this.ig.add(BUILT_IN_IGNORES);
    this.ig.add(
      userPatterns.map((l) => l.trim()).filter((l) => l.length > 0 && !l.startsWith("#")),
    );
  }

  ignores(relPath: string): boolean {
    const p = relPath.replace(/\\/g, "/");
    if (!p) return true;
    return this.ig.ignores(p);
  }

  filter(paths: string[]): { kept: string[]; filtered: number } {
    const kept = paths.filter((p) => !this.ignores(p));
    return { kept, filtered: paths.length - kept.length };
  }
}

/** Starter .codeatlasignore content: gitignore entries + commented suggestions. */
export function starterIgnoreContent(gitignoreLines: string[], detectedDirs: string[]): string {
  const lines: string[] = [
    "# CodeAtlas ignore file (gitignore syntax). Built-in defaults are always active:",
    "# node_modules/, .git/, dist/, build/, coverage/, lockfiles, minified/map files,",
    "# binary media, .idea/, .vscode/, LICENSE, *.log — use `!pattern` to re-include.",
    "",
  ];
  const gi = gitignoreLines.map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  if (gi.length) {
    lines.push("# From .gitignore:");
    lines.push(...gi, "");
  }
  if (detectedDirs.length) {
    lines.push("# Detected directories you may want to exclude (uncomment to enable):");
    lines.push(...detectedDirs.map((d) => `# ${d}/`), "");
  }
  return lines.join("\n");
}
