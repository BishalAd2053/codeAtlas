import { afterEach, describe, expect, it } from "vitest";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { IgnoreFilter } from "@codeatlas/core";
import { scanFiles } from "./scan-project.js";
import { extractImportMap } from "./extract-import-map.js";
import { computeBatches } from "./compute-batches.js";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(here, "..", "..", "..", "fixtures", "sample-app");

async function build() {
  const { files } = await scanFiles(FIXTURE, new IgnoreFilter());
  const importMap = await extractImportMap(FIXTURE, files);
  return computeBatches(FIXTURE, files, importMap);
}

afterEach(() => {
  delete process.env.CODEATLAS_FORCE_LOUVAIN_FAIL;
});

describe("compute-batches on fixture", () => {
  it("is deterministic across runs", async () => {
    const a = await build();
    const b = await build();
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("produces >=1 code batch, a docker cluster, and a workflow batch", async () => {
    const batches = await build();
    expect(batches.some((b) => b.kind === "code")).toBe(true);
    const docker = batches.find((b) => b.kind === "docker");
    expect(docker?.files.map((f) => f.path)).toEqual(["Dockerfile"]);
    expect(docker?.mergeable).toBe(false);
    const wf = batches.find((b) => b.kind === "workflow");
    expect(wf?.files.map((f) => f.path)).toEqual([".github/workflows/ci.yml"]);
    const sql = batches.find((b) => b.kind === "sql");
    expect(sql?.files.map((f) => f.path)).toEqual(["migrations/001-create-users.sql"]);
  });

  it("every batch carries batchImportData for its files", async () => {
    const batches = await build();
    for (const b of batches)
      for (const f of b.files) expect(b.batchImportData).toHaveProperty([f.path]);
  });

  it("neighborMap entries carry correct exported symbols", async () => {
    const batches = await build();
    // find any neighborMap entry pointing at validation.ts (cross-batch or not present if same batch)
    let checked = false;
    for (const b of batches) {
      for (const neighbors of Object.values(b.neighborMap)) {
        for (const n of neighbors) {
          expect(n.batchIndex).toBeGreaterThanOrEqual(0);
          if (n.path === "src/routes/users.ts") {
            expect(n.symbols).toEqual([
              "createUserHandler",
              "listUsersHandler",
              "registerUserRoutes",
            ]);
            checked = true;
          }
          if (n.path === "src/index.ts") {
            expect(n.symbols).toEqual(["startServer"]);
            checked = true;
          }
        }
      }
    }
    // With a small fixture all code may land in one batch; if so neighborMap is empty — that's valid.
    // Force the assertion only when cross-batch neighbors exist.
    const anyNeighbors = batches.some((b) => Object.values(b.neighborMap).some((n) => n.length > 0));
    if (anyNeighbors) expect(checked).toBe(true);
  });

  it("falls back to alphabetical chunks of 12 when Louvain fails", async () => {
    process.env.CODEATLAS_FORCE_LOUVAIN_FAIL = "1";
    const batches = await build();
    const codeBatches = batches.filter((b) => b.kind === "code");
    expect(codeBatches.length).toBeGreaterThanOrEqual(1);
    for (const b of codeBatches) expect(b.files.length).toBeLessThanOrEqual(12);
    const allCodePaths = codeBatches.flatMap((b) => b.files.map((f) => f.path));
    expect(allCodePaths).toEqual([...allCodePaths].sort());
  });
});
