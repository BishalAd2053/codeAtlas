import { useEffect } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import { validateGraphShape } from "@codeatlas/core/schema";
import { useAtlas } from "./store";
import { GraphView } from "./components/GraphView";
import { Sidebar } from "./components/Sidebar";
import { CodeViewer } from "./components/CodeViewer";
import {
  Breadcrumb,
  DiffToggle,
  FilterPanel,
  SearchBar,
  TokenGate,
  TourPanel,
  WarningBanner,
} from "./components/Panels";

function useLoadGraph() {
  const token = useAtlas((s) => s.token);
  const setGraph = useAtlas((s) => s.setGraph);
  const setDiff = useAtlas((s) => s.setDiff);
  useEffect(() => {
    if (!token) return;
    fetch(`/knowledge-graph.json?token=${encodeURIComponent(token)}`)
      .then(async (r) => {
        if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `HTTP ${r.status}`);
        return r.json();
      })
      .then((data) => {
        const { graph, issues } = validateGraphShape(data);
        if (graph) setGraph(graph, issues);
        else {
          // render the banner instead of a blank screen; salvage what we can
          setGraph(null, issues.length ? issues : [{ severity: "critical", code: "load", message: "graph failed schema validation" }]);
        }
      })
      .catch((e) =>
        setGraph(null, [{ severity: "critical", code: "fetch", message: `Could not load graph: ${e.message ?? e}` }]),
      );
    fetch(`/diff-overlay.json?token=${encodeURIComponent(token)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setDiff(d))
      .catch(() => {});
  }, [token, setGraph, setDiff]);
}

function Shell() {
  useLoadGraph();
  const graph = useAtlas((s) => s.graph);
  const issues = useAtlas((s) => s.loadIssues);
  return (
    <div className="h-full flex flex-col">
      <header
        className="flex items-center gap-4 px-4 py-2 border-b z-50"
        style={{ background: "var(--ca-panel)", borderColor: "var(--ca-border)" }}
      >
        <h1 className="text-xl" style={{ color: "var(--ca-accent)" }}>CodeAtlas</h1>
        <Breadcrumb />
        <div className="flex-1" />
        <SearchBar />
        <FilterPanel />
        <TourPanel />
        <DiffToggle />
      </header>
      <WarningBanner />
      <div className="flex-1 flex min-h-0 relative">
        <main className="flex-1 relative">
          {graph ? (
            <GraphView />
          ) : issues.length > 0 ? (
            <div className="h-full flex items-center justify-center text-sm" style={{ color: "var(--ca-muted)" }}>
              Graph could not be rendered — see warnings above.
            </div>
          ) : (
            <div className="h-full flex items-center justify-center text-sm" style={{ color: "var(--ca-muted)" }}>
              Loading graph…
            </div>
          )}
          <CodeViewer />
        </main>
        <Sidebar />
      </div>
    </div>
  );
}

export default function App() {
  return (
    <TokenGate>
      <ReactFlowProvider>
        <Shell />
      </ReactFlowProvider>
    </TokenGate>
  );
}
