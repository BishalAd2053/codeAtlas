// Copy prebuilt grammar .wasm files from tree-sitter-* packages into packages/core/wasm.
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "wasm");
mkdirSync(outDir, { recursive: true });

const grammars = [
  ["tree-sitter-typescript", "tree-sitter-typescript.wasm"],
  ["tree-sitter-typescript", "tree-sitter-tsx.wasm"],
  ["tree-sitter-javascript", "tree-sitter-javascript.wasm"],
  ["tree-sitter-python", "tree-sitter-python.wasm"],
  ["tree-sitter-java", "tree-sitter-java.wasm"],
  ["tree-sitter-go", "tree-sitter-go.wasm"],
];

for (const [pkg, file] of grammars) {
  const pkgDir = dirname(require.resolve(`${pkg}/package.json`));
  copyFileSync(join(pkgDir, file), join(outDir, file));
  console.log(`copied ${file}`);
}
