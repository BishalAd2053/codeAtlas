// WASM tree-sitter loader (never native bindings — spec §12.7).
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Parser, Language, type Tree } from "web-tree-sitter";

const here = dirname(fileURLToPath(import.meta.url));

// wasm dir candidates: packaged location and dev location
const WASM_DIRS = [
  join(here, "..", "..", "wasm"), // src/plugins -> packages/core/wasm
  join(here, "..", "..", "..", "wasm"),
];

function wasmPath(file: string): string {
  for (const dir of WASM_DIRS) {
    const p = join(dir, file);
    if (existsSync(p)) return p;
  }
  throw new Error(`Grammar wasm not found: ${file} (looked in ${WASM_DIRS.join(", ")})`);
}

let initialized = false;
const languages = new Map<string, Language>();

export async function initTreeSitter(): Promise<void> {
  if (initialized) return;
  await Parser.init();
  initialized = true;
}

export async function loadGrammar(wasmFile: string): Promise<Language> {
  await initTreeSitter();
  const cached = languages.get(wasmFile);
  if (cached) return cached;
  const bytes = await readFile(wasmPath(wasmFile));
  const lang = await Language.load(bytes);
  languages.set(wasmFile, lang);
  return lang;
}

export async function parseWith(wasmFile: string, source: string): Promise<Tree> {
  const lang = await loadGrammar(wasmFile);
  const parser = new Parser();
  parser.setLanguage(lang);
  // web-tree-sitter has a default ~32KB-per-line buffer concern; parse() handles strings fine.
  const tree = parser.parse(source);
  parser.delete();
  if (!tree) throw new Error("tree-sitter returned null tree");
  return tree;
}

export type { Tree };
export type TSNode = NonNullable<ReturnType<Tree["rootNode"]["child"]>>;
