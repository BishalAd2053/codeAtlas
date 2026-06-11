// SearchBar, FilterPanel, TourPanel, WarningBanner, Breadcrumb, TokenGate, DiffToggle.
import { useEffect, useMemo, useRef, useState } from "react";
import { SearchEngine } from "@codeatlas/core/search";
import { COMPLEXITIES, NODE_TYPES } from "@codeatlas/core/types";
import { useAtlas } from "../store";
import { layerOfNode } from "../utils/graph";

const EDGE_CATEGORY_NAMES = ["structural", "behavioral", "data-flow", "dependencies", "semantic", "infrastructure"];

export function SearchBar() {
  const graph = useAtlas((s) => s.graph);
  const query = useAtlas((s) => s.searchQuery);
  const setSearch = useAtlas((s) => s.setSearch);
  const setHighlights = useAtlas((s) => s.setHighlights);
  const select = useAtlas((s) => s.select);
  const navigate = useAtlas((s) => s.navigate);
  const inputRef = useRef<HTMLInputElement>(null);
  const engine = useMemo(() => (graph ? new SearchEngine(graph.nodes) : null), [graph]);
  const layerMap = useMemo(() => (graph ? layerOfNode(graph) : new Map<string, string>()), [graph]);
  const results = useMemo(() => (engine && query ? engine.search(query, 12) : []), [engine, query]);

  useEffect(() => {
    setHighlights(results.map((r) => r.node.id));
  }, [results, setHighlights]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && document.activeElement?.tagName !== "INPUT") {
        e.preventDefault();
        inputRef.current?.focus();
      } else if (e.key === "Escape") {
        setSearch("");
        select(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setSearch, select]);

  return (
    <div className="relative w-80">
      <input
        ref={inputRef}
        value={query}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search nodes…  ( / )"
        className="w-full px-3 py-1.5 rounded text-sm outline-none border"
        style={{ background: "var(--ca-panel)", borderColor: "var(--ca-border)", color: "var(--ca-text)" }}
      />
      {results.length > 0 && (
        <div className="absolute top-full mt-1 w-full rounded border z-50 max-h-80 overflow-y-auto"
          style={{ background: "var(--ca-panel)", borderColor: "var(--ca-border)" }}>
          {results.map((r) => (
            <button
              key={r.node.id}
              className="block w-full text-left px-3 py-1.5 text-xs hover:bg-white/5"
              onClick={() => {
                const layerId = layerMap.get(r.node.id);
                if (layerId) navigate({ level: "layer", layerId });
                select(r.node.id);
                setSearch("");
              }}
            >
              <span style={{ color: "var(--ca-accent)" }}>{r.node.name}</span>
              <span className="ml-2" style={{ color: "var(--ca-muted)" }}>{r.node.type} · {r.node.filePath ?? ""}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function FilterGroup({ title, options, kind }: { title: string; options: string[]; kind: "nodeTypes" | "complexities" | "layers" | "edgeCategories" }) {
  const filters = useAtlas((s) => s.filters);
  const toggle = useAtlas((s) => s.toggleFilter);
  const graph = useAtlas((s) => s.graph);
  const labelFor = (v: string) => (kind === "layers" ? graph?.layers.find((l) => l.id === v)?.name ?? v : v);
  return (
    <div className="mb-3">
      <h4 className="text-[10px] uppercase tracking-wider mb-1" style={{ color: "var(--ca-muted)" }}>{title}</h4>
      <div className="flex flex-wrap gap-1">
        {options.map((o) => (
          <button
            key={o}
            onClick={() => toggle(kind, o)}
            className="text-[10px] px-1.5 py-0.5 rounded border"
            style={{
              borderColor: filters[kind].has(o) ? "var(--ca-accent)" : "var(--ca-border)",
              color: filters[kind].has(o) ? "var(--ca-accent)" : "var(--ca-muted)",
            }}
          >
            {labelFor(o)}
          </button>
        ))}
      </div>
    </div>
  );
}

export function FilterPanel() {
  const graph = useAtlas((s) => s.graph);
  const [open, setOpen] = useState(false);
  if (!graph) return null;
  const presentTypes = [...new Set(graph.nodes.map((n) => n.type))].sort((a, b) => NODE_TYPES.indexOf(a) - NODE_TYPES.indexOf(b));
  return (
    <div className="relative">
      <button
        onClick={() => setOpen(!open)}
        className="px-3 py-1.5 rounded text-sm border"
        style={{ background: "var(--ca-panel)", borderColor: open ? "var(--ca-accent)" : "var(--ca-border)" }}
      >
        Filters
      </button>
      {open && (
        <div className="absolute top-full mt-1 right-0 w-80 rounded border p-3 z-50"
          style={{ background: "var(--ca-panel)", borderColor: "var(--ca-border)" }}>
          <FilterGroup title="Node types" options={presentTypes} kind="nodeTypes" />
          <FilterGroup title="Complexity" options={[...COMPLEXITIES]} kind="complexities" />
          <FilterGroup title="Layers" options={graph.layers.map((l) => l.id)} kind="layers" />
          <FilterGroup title="Edge categories" options={EDGE_CATEGORY_NAMES} kind="edgeCategories" />
        </div>
      )}
    </div>
  );
}

export function TourPanel() {
  const graph = useAtlas((s) => s.graph);
  const tourIndex = useAtlas((s) => s.tourIndex);
  const setTourIndex = useAtlas((s) => s.setTourIndex);
  const setHighlights = useAtlas((s) => s.setHighlights);
  const navigate = useAtlas((s) => s.navigate);
  const select = useAtlas((s) => s.select);
  const layerMap = useMemo(() => (graph ? layerOfNode(graph) : new Map<string, string>()), [graph]);

  useEffect(() => {
    if (!graph || tourIndex === null) return;
    const step = graph.tour[tourIndex];
    if (!step) return;
    setHighlights(step.nodeIds);
    const layerId = layerMap.get(step.nodeIds[0] ?? "");
    if (layerId) navigate({ level: "layer", layerId });
    if (step.nodeIds[0]) select(step.nodeIds[0]);
  }, [tourIndex, graph, layerMap, navigate, select, setHighlights]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (tourIndex === null || !graph) return;
      if (e.key === "ArrowRight" && tourIndex < graph.tour.length - 1) setTourIndex(tourIndex + 1);
      if (e.key === "ArrowLeft" && tourIndex > 0) setTourIndex(tourIndex - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tourIndex, graph, setTourIndex]);

  if (!graph || graph.tour.length === 0) return null;
  if (tourIndex === null)
    return (
      <button
        onClick={() => setTourIndex(0)}
        className="px-3 py-1.5 rounded text-sm border"
        style={{ background: "var(--ca-panel)", borderColor: "var(--ca-border)" }}
      >
        Tour
      </button>
    );
  const step = graph.tour[tourIndex];
  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 w-[560px] rounded-lg border p-4 z-50 shadow-xl"
      style={{ background: "var(--ca-panel)", borderColor: "var(--ca-accent)" }}>
      <div className="flex justify-between items-center mb-1">
        <h3 className="text-base" style={{ color: "var(--ca-accent)" }}>
          {step.order}. {step.title}
        </h3>
        <button onClick={() => { setTourIndex(null); setHighlights([]); }} style={{ color: "var(--ca-muted)" }}>✕</button>
      </div>
      <p className="text-sm mb-2">{step.description}</p>
      {step.languageLesson && (
        <div className="text-xs p-2 rounded mb-2 border" style={{ borderColor: "var(--ca-accent)" }}>
          📚 {step.languageLesson}
        </div>
      )}
      <div className="flex justify-between text-xs" style={{ color: "var(--ca-muted)" }}>
        <button disabled={tourIndex === 0} onClick={() => setTourIndex(tourIndex - 1)} className="disabled:opacity-30">← Prev</button>
        <span>{tourIndex + 1} / {graph.tour.length}</span>
        <button disabled={tourIndex >= graph.tour.length - 1} onClick={() => setTourIndex(tourIndex + 1)} className="disabled:opacity-30">Next →</button>
      </div>
    </div>
  );
}

export function WarningBanner() {
  const issues = useAtlas((s) => s.loadIssues);
  const [open, setOpen] = useState(true);
  if (issues.length === 0 || !open) return null;
  return (
    <div className="px-4 py-2 text-xs flex items-start gap-2" style={{ background: "#3a2a12", color: "#f0c674" }}>
      <span>⚠ {issues.length} issue(s) loading the graph:</span>
      <div className="flex-1 max-h-20 overflow-y-auto">
        {issues.slice(0, 10).map((i, k) => <div key={k}>{i.message}</div>)}
        {issues.length > 10 && <div>…and {issues.length - 10} more</div>}
      </div>
      <button onClick={() => setOpen(false)}>✕</button>
    </div>
  );
}

export function Breadcrumb() {
  const graph = useAtlas((s) => s.graph);
  const nav = useAtlas((s) => s.nav);
  const navigate = useAtlas((s) => s.navigate);
  if (!graph) return null;
  return (
    <div className="text-sm flex items-center gap-1">
      <button
        onClick={() => navigate({ level: "overview" })}
        className="hover:underline"
        style={{ color: nav.level === "overview" ? "var(--ca-text)" : "var(--ca-accent)" }}
      >
        Overview
      </button>
      {nav.level === "layer" && (
        <>
          <span style={{ color: "var(--ca-muted)" }}>/</span>
          <span>{graph.layers.find((l) => l.id === nav.layerId)?.name ?? nav.layerId}</span>
        </>
      )}
    </div>
  );
}

export function DiffToggle() {
  const diff = useAtlas((s) => s.diff);
  const enabled = useAtlas((s) => s.diffEnabled);
  const toggle = useAtlas((s) => s.toggleDiff);
  if (!diff) return null;
  return (
    <div className="flex items-center gap-2">
      <button
        onClick={toggle}
        className="px-3 py-1.5 rounded text-sm border"
        style={{ background: "var(--ca-panel)", borderColor: enabled ? "var(--ca-accent)" : "var(--ca-border)", color: enabled ? "var(--ca-accent)" : "var(--ca-text)" }}
      >
        Diff vs {diff.baseBranch} ({diff.changedNodeIds.length} changed)
      </button>
      {enabled && (
        <span className="text-[10px]" style={{ color: "var(--ca-muted)" }}>
          <span style={{ color: "#f59e0b" }}>■</span> changed&nbsp;
          <span style={{ color: "#3b82f6" }}>○</span> affected
        </span>
      )}
    </div>
  );
}

export function TokenGate({ children }: { children: React.ReactNode }) {
  const token = useAtlas((s) => s.token);
  const [input, setInput] = useState("");
  const setToken = useAtlas((s) => s.setToken);
  if (token) return <>{children}</>;
  return (
    <div className="h-full flex items-center justify-center">
      <div className="w-96 p-6 rounded-lg border text-center" style={{ background: "var(--ca-panel)", borderColor: "var(--ca-border)" }}>
        <h1 className="text-2xl mb-2" style={{ color: "var(--ca-accent)" }}>CodeAtlas</h1>
        <p className="text-sm mb-4" style={{ color: "var(--ca-muted)" }}>
          This dashboard requires the access token printed by <code>codeatlas dashboard</code>.
        </p>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="paste token"
          className="w-full px-3 py-2 rounded border text-sm mb-2"
          style={{ background: "var(--ca-bg)", borderColor: "var(--ca-border)", color: "var(--ca-text)" }}
        />
        <button
          onClick={() => {
            const url = new URL(window.location.href);
            url.searchParams.set("token", input);
            window.location.href = url.toString();
          }}
          className="w-full py-2 rounded text-sm"
          style={{ background: "var(--ca-accent)", color: "#0a0a0a" }}
        >
          Open
        </button>
      </div>
    </div>
  );
}
