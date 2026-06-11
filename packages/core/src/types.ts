// Schema source of truth for the CodeAtlas knowledge graph.
// Browser-safe: no Node imports allowed in this file.

export const NODE_TYPES = [
  "file",
  "function",
  "class",
  "module",
  "concept",
  "config",
  "document",
  "service",
  "table",
  "endpoint",
  "pipeline",
  "schema",
  "resource",
] as const;
export type NodeType = (typeof NODE_TYPES)[number];

/** Node types whose IDs are `<type>:<relpath>` and which must appear in exactly one layer. */
export const FILE_LEVEL_NODE_TYPES: readonly NodeType[] = [
  "file",
  "config",
  "document",
  "service",
  "pipeline",
  "table",
  "schema",
  "resource",
  "endpoint",
];

export const COMPLEXITIES = ["simple", "moderate", "complex"] as const;
export type Complexity = (typeof COMPLEXITIES)[number];

export interface GraphNode {
  id: string;
  type: NodeType;
  name: string;
  filePath?: string;
  lineRange?: [number, number];
  summary: string;
  tags: string[];
  complexity: Complexity;
  languageNotes?: string;
}

export const EDGE_TYPES = [
  "contains",
  "inherits",
  "implements",
  "calls",
  "exports",
  "defines_schema",
  "imports",
  "deploys",
  "migrates",
  "depends_on",
  "configures",
  "triggers",
  "tested_by",
  "documents",
  "provisions",
  "serves",
  "routes",
  "subscribes",
  "publishes",
  "middleware",
  "reads_from",
  "writes_to",
  "transforms",
  "validates",
  "related",
  "similar_to",
] as const;
export type EdgeType = (typeof EDGE_TYPES)[number];

/** Fixed weight per edge type (spec §3). */
export const EDGE_WEIGHTS: Record<EdgeType, number> = {
  contains: 1.0,
  inherits: 0.9,
  implements: 0.9,
  calls: 0.8,
  exports: 0.8,
  defines_schema: 0.8,
  imports: 0.7,
  deploys: 0.7,
  migrates: 0.7,
  depends_on: 0.6,
  configures: 0.6,
  triggers: 0.6,
  tested_by: 0.5,
  documents: 0.5,
  provisions: 0.5,
  serves: 0.5,
  routes: 0.5,
  subscribes: 0.5,
  publishes: 0.5,
  middleware: 0.5,
  reads_from: 0.5,
  writes_to: 0.5,
  transforms: 0.5,
  validates: 0.5,
  related: 0.5,
  similar_to: 0.5,
};

export type EdgeCategory =
  | "structural"
  | "dependencies"
  | "behavioral"
  | "data-flow"
  | "semantic"
  | "infrastructure";

export const EDGE_CATEGORIES: Record<EdgeType, EdgeCategory> = {
  contains: "structural",
  inherits: "structural",
  implements: "structural",
  calls: "structural",
  exports: "structural",
  defines_schema: "structural",
  imports: "structural",
  deploys: "infrastructure",
  migrates: "infrastructure",
  depends_on: "dependencies",
  configures: "dependencies",
  triggers: "infrastructure",
  tested_by: "dependencies",
  documents: "dependencies",
  provisions: "infrastructure",
  serves: "infrastructure",
  routes: "infrastructure",
  subscribes: "behavioral",
  publishes: "behavioral",
  middleware: "behavioral",
  reads_from: "data-flow",
  writes_to: "data-flow",
  transforms: "data-flow",
  validates: "data-flow",
  related: "semantic",
  similar_to: "semantic",
};

export interface GraphEdge {
  source: string;
  target: string;
  type: EdgeType;
  direction: "forward";
  weight: number;
}

export interface Layer {
  id: string;
  name: string;
  description: string;
  nodeIds: string[];
}

export interface TourStep {
  order: number;
  title: string;
  description: string;
  nodeIds: string[];
  languageLesson?: string;
}

export interface ProjectInfo {
  name: string;
  description: string;
  languages: string[];
  frameworks: string[];
  analyzedAt: string;
  gitCommitHash: string;
}

export interface KnowledgeGraph {
  version: string;
  project: ProjectInfo;
  nodes: GraphNode[];
  edges: GraphEdge[];
  layers: Layer[];
  tour: TourStep[];
}

// ---- scan / pipeline intermediates ----

export const FILE_CATEGORIES = [
  "code",
  "config",
  "docs",
  "infra",
  "data",
  "script",
  "markup",
] as const;
export type FileCategory = (typeof FILE_CATEGORIES)[number];

export interface ScannedFile {
  path: string;
  language: string;
  sizeLines: number;
  fileCategory: FileCategory;
}

export type ImportMap = Record<string, string[]>;

export interface ScanResult {
  name: string;
  description: string;
  languages: string[];
  frameworks: string[];
  files: ScannedFile[];
  totalFiles: number;
  filteredByIgnore: number;
  importMap: ImportMap;
}

export interface NeighborInfo {
  path: string;
  batchIndex: number;
  symbols: string[];
}

export interface Batch {
  batchIndex: number;
  files: ScannedFile[];
  kind: "code" | "docker" | "workflow" | "sql" | "misc";
  mergeable: boolean;
  batchImportData: ImportMap;
  neighborMap: Record<string, NeighborInfo[]>;
}

// ---- structural extraction ----

export interface ExtractedFunction {
  name: string;
  startLine: number;
  endLine: number;
  params: string[];
  exported?: boolean;
}

export interface ExtractedClass {
  name: string;
  startLine: number;
  endLine: number;
  methods: string[];
  properties: string[];
  exported?: boolean;
}

export interface ExtractedExport {
  name: string;
  isDefault: boolean;
}

export interface CallEdge {
  caller: string;
  callee: string;
  lineNumber: number;
}

export interface ImportStatement {
  source: string;
  specifiers: string[];
}

export interface FileStructure {
  path: string;
  language: string;
  functions: ExtractedFunction[];
  classes: ExtractedClass[];
  exports: ExtractedExport[];
  imports: ImportStatement[];
  callGraph: CallEdge[];
  metrics: { totalLines: number; nonEmptyLines: number };
  // non-code extras
  sections?: string[];
  services?: string[];
  steps?: string[];
  definitions?: string[];
  resources?: string[];
}

// ---- validation ----

export interface GraphIssue {
  severity: "critical" | "warning";
  code: string;
  message: string;
  nodeId?: string;
}

export interface ValidationResult {
  issues: GraphIssue[];
  warnings: GraphIssue[];
  stats: {
    nodes: number;
    edges: number;
    layers: number;
    tourSteps: number;
    nodesByType: Record<string, number>;
    edgesByType: Record<string, number>;
  };
}

// ---- fingerprints ----

export interface FileFingerprint {
  filePath: string;
  contentHash: string;
  functions: { name: string; params: string[]; exported: boolean; lineCount: number }[];
  classes: {
    name: string;
    methods: string[];
    properties: string[];
    exported: boolean;
    lineCount: number;
  }[];
  imports: ImportStatement[];
  exports: string[];
  totalLines: number;
}

export interface FingerprintsFile {
  gitCommitHash: string;
  generatedAt: string;
  files: Record<string, FileFingerprint>;
}

export type FileChangeKind = "NONE" | "COSMETIC" | "STRUCTURAL" | "ADDED" | "DELETED";

export type UpdatePlan = "SKIP" | "PARTIAL_UPDATE" | "ARCHITECTURE_UPDATE" | "FULL_UPDATE";

export interface DiffOverlay {
  version: string;
  baseBranch: string;
  generatedAt: string;
  changedFiles: string[];
  changedNodeIds: string[];
  affectedNodeIds: string[];
}

/** Derive the required ID prefix for a node type. */
export function idPrefixForType(type: NodeType): string {
  return type;
}

/** Build a file-level node id: `<type>:<relpath>` with forward slashes. */
export function fileNodeId(type: NodeType, relPath: string): string {
  return `${type}:${relPath.replace(/\\/g, "/")}`;
}

/** Build a member node id: `<type>:<relpath>:<name>`. */
export function memberNodeId(
  type: "function" | "class" | "table" | "endpoint",
  relPath: string,
  name: string,
): string {
  return `${type}:${relPath.replace(/\\/g, "/")}:${name}`;
}
