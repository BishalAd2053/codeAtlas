import { useEffect, useMemo, useState } from "react";
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  useReactFlow,
  type Edge,
  type Node,
  type NodeMouseHandler,
} from "@xyflow/react";
import { useAtlas } from "../store";
import { buildLayerDetail, buildOverview, NODE_TYPE_COLORS, type ViewNode } from "../utils/graph";
import { layoutGraph } from "../utils/layout";

const COMPLEXITY_BADGE: Record<string, string> = { simple: "●", moderate: "●●", complex: "●●●" };

function nodeStyle(vn: ViewNode, highlighted: boolean, diffTint?: "changed" | "affected"): React.CSSProperties {
  const base: React.CSSProperties = {
    borderRadius: 8,
    border: `1px solid ${highlighted ? "var(--ca-accent)" : "var(--ca-border)"}`,
    background: "var(--ca-panel)",
    color: "var(--ca-text)",
    fontSize: 12,
    width: vn.width,
    height: vn.height,
    boxShadow: highlighted ? "0 0 0 2px var(--ca-accent)" : undefined,
  };
  if (vn.kind === "layer") {
    base.border = `1.5px solid ${highlighted ? "var(--ca-accent)" : "#3a3a3a"}`;
    base.background = "#161412";
  }
  if (vn.kind === "dir") {
    base.background = "rgba(212,165,116,0.04)";
    base.border = "1px dashed #3a3a3a";
  }
  if (vn.kind === "portal") {
    base.background = "#1a1714";
    base.border = "1px solid var(--ca-accent)";
    base.color = "var(--ca-accent)";
  }
  if (diffTint === "changed") {
    base.background = "rgba(245,158,11,0.18)";
    base.border = "1.5px solid #f59e0b";
  } else if (diffTint === "affected") {
    base.boxShadow = "0 0 0 2px #3b82f6";
  }
  return base;
}

export function GraphView() {
  const graph = useAtlas((s) => s.graph);
  const nav = useAtlas((s) => s.nav);
  const filters = useAtlas((s) => s.filters);
  const navigate = useAtlas((s) => s.navigate);
  const select = useAtlas((s) => s.select);
  const openCode = useAtlas((s) => s.openCode);
  const highlightedIds = useAtlas((s) => s.highlightedIds);
  const diff = useAtlas((s) => s.diff);
  const diffEnabled = useAtlas((s) => s.diffEnabled);
  const { fitView } = useReactFlow();

  const view = useMemo(() => {
    if (!graph) return { nodes: [], edges: [] };
    return nav.level === "overview"
      ? buildOverview(graph, filters)
      : buildLayerDetail(graph, nav.layerId, filters);
  }, [graph, nav, filters]);

  const [rfNodes, setRfNodes] = useState<Node[]>([]);
  const [rfEdges, setRfEdges] = useState<Edge[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const filterSig = [
        ...filters.nodeTypes, "|", ...filters.complexities, "|", ...filters.layers, "|", ...filters.edgeCategories,
      ].join(",");
      const key = `${nav.level === "overview" ? "overview" : nav.layerId}::${filterSig}`;
      const positions = await layoutGraph(key, view.nodes, view.edges);
      if (cancelled) return;
      const posById = new Map(positions.map((p) => [p.id, p]));
      const changed = new Set(diffEnabled && diff ? diff.changedNodeIds : []);
      const affected = new Set(diffEnabled && diff ? diff.affectedNodeIds : []);
      // parents must precede children in React Flow
      const ordered = [...view.nodes].sort((a, b) => Number(!!a.parentId) - Number(!!b.parentId));
      setRfNodes(
        ordered.map((vn) => {
          const p = posById.get(vn.id);
          const tint = changed.has(vn.id) ? "changed" : affected.has(vn.id) ? "affected" : undefined;
          return {
            id: vn.id,
            position: { x: p?.x ?? 0, y: p?.y ?? 0 },
            data: {
              label: (
                <div style={{ padding: 6, textAlign: "left", overflow: "hidden" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {vn.color && <span style={{ width: 8, height: 8, borderRadius: 4, background: vn.color, flexShrink: 0 }} />}
                    <strong style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{vn.label}</strong>
                    {vn.count !== undefined && <span style={{ color: "var(--ca-muted)" }}>({vn.count})</span>}
                    {vn.graphNode && (
                      <span title={vn.graphNode.complexity} style={{ color: "var(--ca-accent)", fontSize: 9, flexShrink: 0 }}>
                        {COMPLEXITY_BADGE[vn.graphNode.complexity]}
                      </span>
                    )}
                  </div>
                  {vn.sublabel && vn.kind !== "layer" && (
                    <div style={{ color: "var(--ca-muted)", fontSize: 10, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {vn.sublabel}
                    </div>
                  )}
                </div>
              ),
            },
            style: { ...nodeStyle(vn, highlightedIds.has(vn.id), tint), width: p?.width ?? vn.width, height: p?.height ?? vn.height },
            parentId: vn.parentId,
            extent: vn.parentId ? ("parent" as const) : undefined,
            connectable: false,
          } satisfies Node;
        }),
      );
      setRfEdges(
        view.edges.map((ve) => ({
          id: ve.id,
          source: ve.source,
          target: ve.target,
          label: ve.label,
          animated: false,
          style: {
            stroke:
              ve.category === "infrastructure" ? "#f7768e"
              : ve.category === "data-flow" ? "#2ac3de"
              : ve.category === "behavioral" ? "#ff9e64"
              : ve.category === "dependencies" ? "#e0af68"
              : ve.category === "semantic" ? "#565f89"
              : "#4a4a4a",
            strokeWidth: ve.count && ve.count > 3 ? 2.5 : 1.2,
          },
          labelStyle: { fill: "var(--ca-muted)", fontSize: 10 },
          labelBgStyle: { fill: "var(--ca-bg)" },
        })),
      );
      requestAnimationFrame(() => fitView({ padding: 0.15, duration: 300 }));
    })();
    return () => {
      cancelled = true;
    };
  }, [view, highlightedIds, diff, diffEnabled, fitView, nav, filters]);

  const onNodeClick: NodeMouseHandler = (_ev, node) => {
    const vn = view.nodes.find((n) => n.id === node.id);
    if (!vn) return;
    if (vn.kind === "layer") navigate({ level: "layer", layerId: vn.id });
    else if (vn.kind === "portal" && vn.targetLayerId) navigate({ level: "layer", layerId: vn.targetLayerId });
    else if (vn.kind === "file" && vn.graphNode) {
      select(vn.id);
      if (vn.graphNode.filePath) openCode(vn.graphNode.filePath);
    } else if (vn.graphNode) select(vn.id);
  };

  return (
    <ReactFlow
      nodes={rfNodes}
      edges={rfEdges}
      onNodeClick={onNodeClick}
      onPaneClick={() => select(null)}
      minZoom={0.05}
      proOptions={{ hideAttribution: true }}
      nodesDraggable
      nodesConnectable={false}
    >
      <Background color="#1c1c1c" gap={24} />
      <Controls position="bottom-left" />
      <MiniMap
        position="bottom-right"
        pannable
        zoomable
        nodeColor={(n) => {
          const vn = view.nodes.find((v) => v.id === n.id);
          return vn?.color ?? (vn?.kind === "layer" ? "#d4a574" : "#333");
        }}
        maskColor="rgba(10,10,10,0.85)"
        style={{ background: "#141414" }}
      />
    </ReactFlow>
  );
}
