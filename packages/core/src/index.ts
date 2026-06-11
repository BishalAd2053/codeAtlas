// Node entry — NOT browser-safe (pulls in fs/tree-sitter via registry).
export * from "./types.js";
export * from "./schema.js";
export * from "./search.js";
export * from "./fingerprint.js";
export * from "./change-classifier.js";
export * from "./ignore-filter.js";
export * from "./languages/index.js";
export { PluginRegistry, registry } from "./plugins/registry.js";
export { initTreeSitter, loadGrammar, parseWith } from "./plugins/tree-sitter-plugin.js";
