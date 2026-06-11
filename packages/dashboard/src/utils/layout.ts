// Layout orchestration: ELK layered algorithm running in ELK's own Web Worker
// (never blocks the main thread — spec §10), deterministic grid fallback so the
// canvas is never empty (prior-build bug fix), and a position cache per level.
import ELK from "elkjs/lib/elk-api.js";
import type { ViewNode, ViewEdge } from "./graph";

export interface Positioned {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  parentId?: string;
}

const cache = new Map<string, Positioned[]>();

let elk: InstanceType<typeof ELK> | null = null;
function getElk() {
  if (!elk) {
    elk = new ELK({
      workerFactory: () =>
        new Worker(new URL("elkjs/lib/elk-worker.min.js", import.meta.url), { type: "module" }),
    });
  }
  return elk;
}

/** Deterministic grid fallback so the canvas is never empty. */
export function gridLayout(nodes: ViewNode[]): Positioned[] {
  const top = nodes.filter((n) => !n.parentId);
  const byParent = new Map<string, ViewNode[]>();
  for (const n of nodes) {
    if (!n.parentId) continue;
    const arr = byParent.get(n.parentId) ?? [];
    arr.push(n);
    byParent.set(n.parentId, arr);
  }
  const out: Positioned[] = [];
  if (top.length === 0) return out;
  const cols = Math.max(1, Math.ceil(Math.sqrt(top.length)));
  const containerSize = new Map<string, { w: number; h: number }>();
  for (const t of top) {
    const kids = byParent.get(t.id) ?? [];
    if (kids.length) {
      const kc = Math.max(1, Math.ceil(Math.sqrt(kids.length)));
      const kw = Math.max(...kids.map((k) => k.width)) + 16;
      const kh = Math.max(...kids.map((k) => k.height)) + 16;
      containerSize.set(t.id, {
        w: Math.max(t.width, kc * kw + 24),
        h: Math.max(t.height, Math.ceil(kids.length / kc) * kh + 48),
      });
    } else containerSize.set(t.id, { w: t.width, h: t.height });
  }
  const cellW = Math.max(...top.map((t) => containerSize.get(t.id)!.w)) + 60;
  const cellH = Math.max(...top.map((t) => containerSize.get(t.id)!.h)) + 60;
  top.forEach((t, i) => {
    const size = containerSize.get(t.id)!;
    out.push({ id: t.id, x: (i % cols) * cellW, y: Math.floor(i / cols) * cellH, width: size.w, height: size.h });
    const kids = byParent.get(t.id) ?? [];
    const kc = Math.max(1, Math.ceil(Math.sqrt(kids.length)));
    kids.forEach((k, j) => {
      out.push({
        id: k.id,
        x: 12 + (j % kc) * (k.width + 16),
        y: 40 + Math.floor(j / kc) * (k.height + 16),
        width: k.width,
        height: k.height,
        parentId: t.id,
      });
    });
  });
  return out;
}

interface ElkShape {
  id: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  children?: ElkShape[];
}

async function elkLayout(nodes: ViewNode[], edges: ViewEdge[]): Promise<Positioned[] | null> {
  const byParent = new Map<string | undefined, ViewNode[]>();
  for (const n of nodes) {
    const arr = byParent.get(n.parentId) ?? [];
    arr.push(n);
    byParent.set(n.parentId, arr);
  }
  const toElk = (n: ViewNode): Record<string, unknown> => {
    const children = byParent.get(n.id);
    return {
      id: n.id,
      width: n.width,
      height: n.height,
      ...(children?.length
        ? { children: children.map(toElk), layoutOptions: { "elk.padding": "[top=36,left=12,bottom=12,right=12]" } }
        : {}),
    };
  };
  const graph = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.spacing.nodeNode": "40",
      "elk.layered.spacing.nodeNodeBetweenLayers": "80",
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
    },
    children: (byParent.get(undefined) ?? []).map(toElk),
    edges: edges.map((e) => ({ id: e.id, sources: [e.source], targets: [e.target] })),
  };
  const timeout = new Promise<null>((r) => setTimeout(() => r(null), 15000));
  const result = (await Promise.race([getElk().layout(graph as never), timeout])) as ElkShape | null;
  if (!result) return null;
  const positions: Positioned[] = [];
  const parentOf = new Map(nodes.map((n) => [n.id, n.parentId]));
  const visit = (node: ElkShape) => {
    positions.push({
      id: node.id,
      x: node.x ?? 0,
      y: node.y ?? 0,
      width: node.width ?? 100,
      height: node.height ?? 50,
      parentId: parentOf.get(node.id),
    });
    for (const c of node.children ?? []) visit(c);
  };
  for (const c of result.children ?? []) visit(c);
  return positions.length ? positions : null;
}

export async function layoutGraph(
  cacheKey: string,
  nodes: ViewNode[],
  edges: ViewEdge[],
): Promise<Positioned[]> {
  if (nodes.length === 0) return [];
  const cached = cache.get(cacheKey);
  if (cached) return cached;
  let positioned: Positioned[] | null = null;
  try {
    positioned = await elkLayout(nodes, edges);
  } catch (err) {
    console.warn(`ELK layout error: ${err instanceof Error ? err.message : err}`);
  }
  if (!positioned) {
    console.warn("ELK layout unavailable; using grid fallback");
    positioned = gridLayout(nodes);
  }
  cache.set(cacheKey, positioned);
  return positioned;
}

export function clearLayoutCache(): void {
  cache.clear();
}
