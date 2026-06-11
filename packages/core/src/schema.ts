// Zod validators for the knowledge graph. Browser-safe.
import { z } from "zod";
import {
  COMPLEXITIES,
  EDGE_TYPES,
  NODE_TYPES,
  type GraphIssue,
  type KnowledgeGraph,
} from "./types.js";

export const graphNodeSchema = z.object({
  id: z.string().min(1),
  type: z.enum(NODE_TYPES),
  name: z.string().min(1),
  filePath: z.string().optional(),
  lineRange: z.tuple([z.number(), z.number()]).optional(),
  summary: z.string().min(1),
  tags: z.array(z.string()).min(1),
  complexity: z.enum(COMPLEXITIES),
  languageNotes: z.string().optional(),
});

export const graphEdgeSchema = z.object({
  source: z.string().min(1),
  target: z.string().min(1),
  type: z.enum(EDGE_TYPES),
  direction: z.literal("forward"),
  weight: z.number().min(0).max(1),
});

export const layerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  nodeIds: z.array(z.string()),
});

export const tourStepSchema = z.object({
  order: z.number().int().positive(),
  title: z.string().min(1),
  description: z.string().min(1),
  nodeIds: z.array(z.string()),
  languageLesson: z.string().optional(),
});

export const projectInfoSchema = z.object({
  name: z.string(),
  description: z.string(),
  languages: z.array(z.string()),
  frameworks: z.array(z.string()),
  analyzedAt: z.string(),
  gitCommitHash: z.string(),
});

export const knowledgeGraphSchema = z.object({
  version: z.string(),
  project: projectInfoSchema,
  nodes: z.array(graphNodeSchema),
  edges: z.array(graphEdgeSchema),
  layers: z.array(layerSchema),
  tour: z.array(tourStepSchema),
});

/** Validate an unknown payload as a KnowledgeGraph; returns issues rather than throwing. */
export function validateGraphShape(data: unknown): {
  graph: KnowledgeGraph | null;
  issues: GraphIssue[];
} {
  const result = knowledgeGraphSchema.safeParse(data);
  if (result.success) return { graph: result.data as KnowledgeGraph, issues: [] };
  const issues: GraphIssue[] = result.error.issues.slice(0, 100).map((i) => ({
    severity: "critical" as const,
    code: "schema",
    message: `${i.path.join(".")}: ${i.message}`,
  }));
  return { graph: null, issues };
}
