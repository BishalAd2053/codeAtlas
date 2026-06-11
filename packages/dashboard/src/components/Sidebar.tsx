import { useMemo, useState } from "react";
import type { GraphNode } from "@codeatlas/core/types";
import { useAtlas } from "../store";
import { buildFileTree, layerOfNode, type TreeNode } from "../utils/graph";

function ProjectOverview() {
  const graph = useAtlas((s) => s.graph)!;
  return (
    <div className="p-4 space-y-3">
      <h2 className="text-xl" style={{ color: "var(--ca-accent)" }}>{graph.project.name}</h2>
      <p className="text-sm" style={{ color: "var(--ca-text)" }}>{graph.project.description}</p>
      <div className="text-xs space-y-1" style={{ color: "var(--ca-muted)" }}>
        <div>Languages: {graph.project.languages.join(", ") || "—"}</div>
        <div>Frameworks: {graph.project.frameworks.join(", ") || "—"}</div>
        <div>Analyzed: {new Date(graph.project.analyzedAt).toLocaleString()}</div>
        <div>Commit: {graph.project.gitCommitHash.slice(0, 8)}</div>
        <div>{graph.nodes.length} nodes · {graph.edges.length} edges · {graph.layers.length} layers</div>
      </div>
      <div>
        <h3 className="text-sm mb-1" style={{ color: "var(--ca-accent)" }}>Layers</h3>
        {graph.layers.map((l) => (
          <LayerRow key={l.id} id={l.id} name={l.name} count={l.nodeIds.length} />
        ))}
      </div>
    </div>
  );
}

function LayerRow({ id, name, count }: { id: string; name: string; count: number }) {
  const navigate = useAtlas((s) => s.navigate);
  return (
    <button
      onClick={() => navigate({ level: "layer", layerId: id })}
      className="block w-full text-left text-xs py-1 px-2 rounded hover:bg-white/5"
    >
      {name} <span style={{ color: "var(--ca-muted)" }}>({count})</span>
    </button>
  );
}

function EdgeChips({ node }: { node: GraphNode }) {
  const graph = useAtlas((s) => s.graph)!;
  const select = useAtlas((s) => s.select);
  const groups = useMemo(() => {
    const incoming = new Map<string, string[]>();
    const outgoing = new Map<string, string[]>();
    for (const e of graph.edges) {
      if (e.source === node.id) (outgoing.get(e.type) ?? outgoing.set(e.type, []).get(e.type)!).push(e.target);
      if (e.target === node.id) (incoming.get(e.type) ?? incoming.set(e.type, []).get(e.type)!).push(e.source);
    }
    return { incoming, outgoing };
  }, [graph, node]);
  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);

  const renderGroup = (title: string, m: Map<string, string[]>) =>
    m.size > 0 && (
      <div>
        <h4 className="text-xs uppercase tracking-wide mt-2" style={{ color: "var(--ca-muted)" }}>{title}</h4>
        {[...m.entries()].map(([type, ids]) => (
          <div key={type} className="mt-1">
            <span className="text-[10px]" style={{ color: "var(--ca-accent)" }}>{type}</span>
            <div className="flex flex-wrap gap-1 mt-0.5">
              {ids.slice(0, 20).map((id) => (
                <button
                  key={id}
                  onClick={() => select(id)}
                  className="text-[10px] px-1.5 py-0.5 rounded border hover:bg-white/10"
                  style={{ borderColor: "var(--ca-border)" }}
                  title={id}
                >
                  {byId.get(id)?.name ?? id}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    );

  return (
    <>
      {renderGroup("Outgoing", groups.outgoing)}
      {renderGroup("Incoming", groups.incoming)}
    </>
  );
}

function NodeInfo({ node }: { node: GraphNode }) {
  const graph = useAtlas((s) => s.graph)!;
  const openCode = useAtlas((s) => s.openCode);
  const setTourIndex = useAtlas((s) => s.setTourIndex);
  const layerMap = useMemo(() => layerOfNode(graph), [graph]);
  const layer = graph.layers.find((l) => l.id === layerMap.get(node.id));
  const tourMentions = graph.tour.filter((t) => t.nodeIds.includes(node.id));
  return (
    <div className="p-4 space-y-2 text-sm">
      <h2 className="text-lg" style={{ color: "var(--ca-accent)" }}>{node.name}</h2>
      <div className="text-xs" style={{ color: "var(--ca-muted)" }}>
        {node.type} · {node.complexity}
        {node.filePath && (
          <button className="ml-2 underline" onClick={() => openCode(node.filePath!)}>view code</button>
        )}
      </div>
      <p>{node.summary}</p>
      <div className="flex flex-wrap gap-1">
        {node.tags.map((t) => (
          <span key={t} className="text-[10px] px-1.5 py-0.5 rounded-full" style={{ background: "#1f1b16", color: "var(--ca-accent)" }}>
            {t}
          </span>
        ))}
      </div>
      {node.languageNotes && (
        <div className="text-xs p-2 rounded border" style={{ borderColor: "var(--ca-accent)", color: "var(--ca-text)" }}>
          💡 {node.languageNotes}
        </div>
      )}
      {layer && <div className="text-xs" style={{ color: "var(--ca-muted)" }}>Layer: {layer.name}</div>}
      {tourMentions.length > 0 && (
        <div className="text-xs">
          Tour: {tourMentions.map((t) => (
            <button key={t.order} className="underline mr-2" onClick={() => setTourIndex(t.order - 1)}>
              step {t.order}
            </button>
          ))}
        </div>
      )}
      <EdgeChips node={node} />
    </div>
  );
}

function Tree({ node, depth }: { node: TreeNode; depth: number }) {
  const [open, setOpen] = useState(depth < 2);
  const select = useAtlas((s) => s.select);
  const openCode = useAtlas((s) => s.openCode);
  const children = [...node.children.values()].sort((a, b) =>
    Number(b.children.size > 0) - Number(a.children.size > 0) || a.name.localeCompare(b.name),
  );
  if (node.name === "")
    return <>{children.map((c) => <Tree key={c.path} node={c} depth={depth} />)}</>;
  const isDir = node.children.size > 0;
  return (
    <div style={{ paddingLeft: depth * 10 }}>
      <button
        className="text-xs py-0.5 block w-full text-left hover:bg-white/5 rounded px-1 truncate"
        onClick={() => {
          if (isDir) setOpen(!open);
          else if (node.nodeId) {
            select(node.nodeId);
            openCode(node.path);
          }
        }}
      >
        {isDir ? (open ? "▾ " : "▸ ") : "· "}{node.name}
      </button>
      {open && children.map((c) => <Tree key={c.path} node={c} depth={depth + 1} />)}
    </div>
  );
}

export function Sidebar() {
  const graph = useAtlas((s) => s.graph);
  const selectedNodeId = useAtlas((s) => s.selectedNodeId);
  const tab = useAtlas((s) => s.sidebarTab);
  const setTab = useAtlas((s) => s.setSidebarTab);
  const tree = useMemo(() => (graph ? buildFileTree(graph) : null), [graph]);
  if (!graph) return null;
  const selected = selectedNodeId ? graph.nodes.find((n) => n.id === selectedNodeId) : null;
  return (
    <aside
      className="h-full overflow-y-auto border-l flex flex-col"
      style={{ width: 360, background: "var(--ca-panel)", borderColor: "var(--ca-border)" }}
    >
      <div className="flex border-b" style={{ borderColor: "var(--ca-border)" }}>
        {(["info", "files"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className="flex-1 py-2 text-xs uppercase tracking-wider"
            style={{ color: tab === t ? "var(--ca-accent)" : "var(--ca-muted)", borderBottom: tab === t ? "2px solid var(--ca-accent)" : "none" }}
          >
            {t}
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-y-auto">
        {tab === "info" ? (selected ? <NodeInfo node={selected} /> : <ProjectOverview />) : (
          <div className="p-2">{tree && <Tree node={tree} depth={0} />}</div>
        )}
      </div>
    </aside>
  );
}
