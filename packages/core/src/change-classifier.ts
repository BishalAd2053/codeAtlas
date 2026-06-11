// Decide the update plan from per-file change classifications (spec §8).
import type { FileChangeKind, UpdatePlan } from "./types.js";

export interface ChangeSummary {
  plan: UpdatePlan;
  structuralFiles: string[];
  cosmeticFiles: string[];
  addedFiles: string[];
  deletedFiles: string[];
}

function dirOf(p: string): string {
  const i = p.lastIndexOf("/");
  return i >= 0 ? p.slice(0, i) : ".";
}

export function classifyUpdate(
  changes: Record<string, FileChangeKind>,
  totalGraphFiles: number,
): ChangeSummary {
  const structural: string[] = [];
  const cosmetic: string[] = [];
  const added: string[] = [];
  const deleted: string[] = [];
  for (const [path, kind] of Object.entries(changes).sort()) {
    if (kind === "STRUCTURAL") structural.push(path);
    else if (kind === "COSMETIC") cosmetic.push(path);
    else if (kind === "ADDED") added.push(path);
    else if (kind === "DELETED") deleted.push(path);
  }

  const structuralLike = [...structural, ...added, ...deleted];
  let plan: UpdatePlan;
  if (structuralLike.length === 0) {
    plan = "SKIP";
  } else if (
    structuralLike.length > 30 ||
    (totalGraphFiles > 0 && structuralLike.length / totalGraphFiles > 0.5)
  ) {
    plan = "FULL_UPDATE";
  } else {
    const newDirs = added.some((p) => true) || deleted.length > 0
      ? new Set([...added, ...deleted].map(dirOf))
      : new Set<string>();
    const dirChange = newDirs.size > 0;
    plan = dirChange || structuralLike.length > 10 ? "ARCHITECTURE_UPDATE" : "PARTIAL_UPDATE";
  }
  return { plan, structuralFiles: structural, cosmeticFiles: cosmetic, addedFiles: added, deletedFiles: deleted };
}
