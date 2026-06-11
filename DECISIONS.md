# DECISIONS

Judgment calls made beyond the spec, per §12 rule 15.

- **2026-06-11 — ID prefix derived from node type at construction time.** Prior build feedback showed file-analyzer stamping every node `file:` while `type` was `config`/`document`/etc. We (a) instruct the LLM with explicit per-type prefixes, and (b) in `merge-graphs.ts` deterministically rewrite any node whose ID prefix mismatches its type (and remap all edges). Prefix/type mismatch can never reach validation.
- **2026-06-11 — Dashboard layout fallback.** If the ELK worker fails or returns no positions, nodes render in a deterministic grid layout instead of an empty canvas (prior-build bug).
- **2026-06-11 — tsconfig:** root `tsconfig.base.json` shared; packages use project references. Vitest runs TS directly (no build needed for tests).
- **2026-06-11 — web-tree-sitter v0.25.x** with grammar `.wasm` files copied into `packages/core/wasm/` at install time from the corresponding `tree-sitter-*` npm packages' prebuilt wasm artifacts.
