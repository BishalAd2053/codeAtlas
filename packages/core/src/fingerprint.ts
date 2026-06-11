// Structural fingerprints for incremental updates (spec §8).
import { createHash } from "node:crypto";
import type { FileChangeKind, FileFingerprint, FileStructure } from "./types.js";

export function contentHash(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

export function buildFingerprint(
  filePath: string,
  content: string,
  structure: FileStructure | null,
): FileFingerprint {
  const sortByName = <T extends { name: string }>(arr: T[]) =>
    [...arr].sort((a, b) => a.name.localeCompare(b.name));
  return {
    filePath: filePath.replace(/\\/g, "/"),
    contentHash: contentHash(content),
    functions: sortByName(structure?.functions ?? []).map((f) => ({
      name: f.name,
      params: f.params,
      exported: f.exported ?? false,
      lineCount: f.endLine - f.startLine + 1,
    })),
    classes: sortByName(structure?.classes ?? []).map((c) => ({
      name: c.name,
      methods: [...c.methods].sort(),
      properties: [...c.properties].sort(),
      exported: c.exported ?? false,
      lineCount: c.endLine - c.startLine + 1,
    })),
    imports: [...(structure?.imports ?? [])]
      .sort((a, b) => a.source.localeCompare(b.source))
      .map((i) => ({ source: i.source, specifiers: [...i.specifiers].sort() })),
    exports: [...(structure?.exports ?? [])].map((e) => e.name).sort(),
    totalLines: content.split("\n").length,
  };
}

/** Structure-only comparison: ignores lineCount changes from pure reformatting? No — spec says
 * structurally identical means functions/classes/imports/exports identical. lineCount shifts from
 * added comments would flag STRUCTURAL, so we exclude lineCount from the comparison and compare
 * names/params/members/exported flags only. (DECISIONS.md) */
function structuralKey(fp: FileFingerprint): string {
  return JSON.stringify({
    f: fp.functions.map((f) => [f.name, f.params, f.exported]),
    c: fp.classes.map((c) => [c.name, c.methods, c.properties, c.exported]),
    i: fp.imports,
    e: fp.exports,
  });
}

export function classifyChange(
  oldFp: FileFingerprint | undefined,
  newFp: FileFingerprint | undefined,
): FileChangeKind {
  if (!oldFp && newFp) return "ADDED";
  if (oldFp && !newFp) return "DELETED";
  if (!oldFp || !newFp) return "NONE";
  if (oldFp.contentHash === newFp.contentHash) return "NONE";
  return structuralKey(oldFp) === structuralKey(newFp) ? "COSMETIC" : "STRUCTURAL";
}
