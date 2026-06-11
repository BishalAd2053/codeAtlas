// Token-gated graph/file endpoints (spec §10 security — mandatory).
// Used as Vite middleware and unit-testable standalone.
import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, normalize, resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

const MAX_FILE_BYTES = 1024 * 1024; // 1 MB cap

export interface GateOptions {
  projectRoot: string;
  token: string;
}

function loadAllowlist(projectRoot: string): Set<string> {
  const graphPath = join(projectRoot, ".codeatlas", "knowledge-graph.json");
  const allow = new Set<string>();
  try {
    const graph = JSON.parse(readFileSync(graphPath, "utf8"));
    for (const n of graph.nodes ?? []) {
      if (typeof n.filePath === "string") allow.add(n.filePath.replace(/\\/g, "/"));
    }
  } catch {
    // no graph yet — empty allowlist
  }
  return allow;
}

/** Reject `..`, absolute, NUL, drive-letter paths. Returns normalized rel path or null. */
export function safeRelPath(raw: string): string | null {
  if (!raw || raw.includes("\0")) return null;
  const p = raw.replace(/\\/g, "/");
  if (isAbsolute(p) || /^[A-Za-z]:/.test(p)) return null;
  const norm = normalize(p).replace(/\\/g, "/");
  if (norm.startsWith("..") || norm.includes("/../") || norm === "..") return null;
  return norm;
}

/** Node http middleware handling /knowledge-graph.json, /diff-overlay.json, /file-content. */
export function createGateMiddleware(opts: GateOptions) {
  // allowlist re-read lazily so a re-analyze is picked up on refresh
  return function gate(req: IncomingMessage, res: ServerResponse, next: () => void): void {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    if (!["/knowledge-graph.json", "/diff-overlay.json", "/file-content"].includes(path)) {
      next();
      return;
    }
    const token = url.searchParams.get("token") ?? (req.headers["x-codeatlas-token"] as string | undefined);
    if (token !== opts.token) {
      res.statusCode = 401;
      res.end(JSON.stringify({ error: "missing or invalid token" }));
      return;
    }
    if (path === "/knowledge-graph.json" || path === "/diff-overlay.json") {
      const file = join(opts.projectRoot, ".codeatlas", path.slice(1));
      if (!existsSync(file)) {
        res.statusCode = 404;
        res.end(JSON.stringify({ error: `${path.slice(1)} not found — run codeatlas analyze first` }));
        return;
      }
      res.setHeader("content-type", "application/json");
      res.end(readFileSync(file, "utf8"));
      return;
    }
    // /file-content?path=...
    const raw = url.searchParams.get("path") ?? "";
    const rel = safeRelPath(raw);
    if (!rel) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: "invalid path" }));
      return;
    }
    const allow = loadAllowlist(opts.projectRoot);
    if (!allow.has(rel)) {
      res.statusCode = 403;
      res.end(JSON.stringify({ error: "path not in graph allowlist" }));
      return;
    }
    const full = resolve(opts.projectRoot, rel);
    if (!full.startsWith(resolve(opts.projectRoot))) {
      res.statusCode = 403;
      res.end(JSON.stringify({ error: "path escapes project root" }));
      return;
    }
    if (!existsSync(full)) {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: "file not found" }));
      return;
    }
    if (statSync(full).size > MAX_FILE_BYTES) {
      res.statusCode = 413;
      res.end(JSON.stringify({ error: "file exceeds 1 MB cap" }));
      return;
    }
    res.setHeader("content-type", "text/plain; charset=utf-8");
    res.end(readFileSync(full, "utf8"));
  };
}
