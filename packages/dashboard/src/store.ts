// Single Zustand store (spec §10).
import { create } from "zustand";
import type { DiffOverlay, GraphIssue, KnowledgeGraph } from "@codeatlas/core/types";

export type NavLevel = { level: "overview" } | { level: "layer"; layerId: string };
export type Persona = "non-technical" | "junior" | "experienced";

export interface Filters {
  nodeTypes: Set<string>;
  complexities: Set<string>;
  layers: Set<string>;
  edgeCategories: Set<string>;
}

interface AtlasState {
  token: string;
  graph: KnowledgeGraph | null;
  loadIssues: GraphIssue[];
  diff: DiffOverlay | null;
  diffEnabled: boolean;
  nav: NavLevel;
  selectedNodeId: string | null;
  searchQuery: string;
  highlightedIds: Set<string>;
  filters: Filters;
  tourIndex: number | null; // null = tour closed
  codeViewerPath: string | null;
  codeViewerFull: boolean;
  sidebarTab: "info" | "files";
  persona: Persona;

  setToken(t: string): void;
  setGraph(g: KnowledgeGraph | null, issues: GraphIssue[]): void;
  setDiff(d: DiffOverlay | null): void;
  toggleDiff(): void;
  navigate(nav: NavLevel): void;
  select(id: string | null): void;
  setSearch(q: string): void;
  setHighlights(ids: string[]): void;
  toggleFilter(kind: keyof Filters, value: string): void;
  setTourIndex(i: number | null): void;
  openCode(path: string | null): void;
  setCodeViewerFull(b: boolean): void;
  setSidebarTab(t: "info" | "files"): void;
  setPersona(p: Persona): void;
}

export const useAtlas = create<AtlasState>((set) => ({
  token: new URLSearchParams(window.location.search).get("token") ?? "",
  graph: null,
  loadIssues: [],
  diff: null,
  diffEnabled: false,
  nav: { level: "overview" },
  selectedNodeId: null,
  searchQuery: "",
  highlightedIds: new Set(),
  filters: {
    nodeTypes: new Set(),
    complexities: new Set(),
    layers: new Set(),
    edgeCategories: new Set(),
  },
  tourIndex: null,
  codeViewerPath: null,
  codeViewerFull: false,
  sidebarTab: "info",
  persona: "experienced",

  setToken: (token) => set({ token }),
  setGraph: (graph, loadIssues) => set({ graph, loadIssues }),
  setDiff: (diff) => set({ diff }),
  toggleDiff: () => set((s) => ({ diffEnabled: !s.diffEnabled })),
  navigate: (nav) => set({ nav, selectedNodeId: null }),
  select: (selectedNodeId) => set({ selectedNodeId, sidebarTab: "info" }),
  setSearch: (searchQuery) => set({ searchQuery }),
  setHighlights: (ids) => set({ highlightedIds: new Set(ids) }),
  toggleFilter: (kind, value) =>
    set((s) => {
      const next = new Set(s.filters[kind]);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return { filters: { ...s.filters, [kind]: next } };
    }),
  setTourIndex: (tourIndex) => set({ tourIndex }),
  openCode: (codeViewerPath) => set({ codeViewerPath, codeViewerFull: false }),
  setCodeViewerFull: (codeViewerFull) => set({ codeViewerFull }),
  setSidebarTab: (sidebarTab) => set({ sidebarTab }),
  setPersona: (persona) => set({ persona }),
}));
