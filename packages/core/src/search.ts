// Fuse.js search engine over graph nodes. Browser-safe.
import Fuse from "fuse.js";
import type { GraphNode } from "./types.js";

export interface SearchResult {
  node: GraphNode;
  score: number;
}

export class SearchEngine {
  private fuse: Fuse<GraphNode>;

  constructor(nodes: GraphNode[]) {
    this.fuse = new Fuse(nodes, {
      keys: [
        { name: "name", weight: 0.4 },
        { name: "tags", weight: 0.3 },
        { name: "summary", weight: 0.2 },
        { name: "languageNotes", weight: 0.1 },
      ],
      threshold: 0.4,
      ignoreLocation: true,
      useExtendedSearch: true,
      includeScore: true,
    });
  }

  search(query: string, limit = 50): SearchResult[] {
    const q = query.trim();
    if (!q) return [];
    // space-separated tokens OR-joined (extended search)
    const extended = q.split(/\s+/).join(" | ");
    return this.fuse.search(extended, { limit }).map((r) => ({
      node: r.item,
      score: r.score ?? 1,
    }));
  }
}
