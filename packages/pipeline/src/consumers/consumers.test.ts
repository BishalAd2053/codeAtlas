// M5 acceptance: diff impact analysis + onboard generation.
import { beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runAnalyze } from "../orchestrator.js";
import { MockLLM } from "../llm/mock-client.js";
import { runDiff } from "./diff.js";
import { runOnboard } from "./onboard.js";
import { retrieve, loadGraph } from "./retrieval.js";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(here, "..", "..", "..", "..", "fixtures", "sample-app");

let work: string;

function git(args: string[]): void {
  execFileSync("git", args, { cwd: work, encoding: "utf8" });
}

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "codeatlas-consumers-"));
  cpSync(FIXTURE, work, { recursive: true, filter: (src) => !src.includes(".codeatlas") });
  git(["init", "-q"]);
  git(["config", "user.email", "test@test"]);
  git(["config", "user.name", "test"]);
  git(["add", "-A"]);
  git(["commit", "-qm", "init"]);
  await runAnalyze({ root: work, full: true, yes: true, llm: new MockLLM() });
}, 120000);

describe("diff", () => {
  it("lists affected components and writes a valid diff-overlay.json", async () => {
    const target = join(work, "src", "utils", "validation.ts");
    writeFileSync(target, readFileSync(target, "utf8") + "\n// changed\n", "utf8");
    const overlay = await runDiff(work);
    expect(overlay.changedFiles).toEqual(["src/utils/validation.ts"]);
    expect(overlay.changedNodeIds).toContain("file:src/utils/validation.ts");
    // importers of validation.ts are affected
    expect(overlay.affectedNodeIds).toContain("file:src/routes/users.ts");
    expect(overlay.affectedNodeIds).toContain("file:src/services/user-service.ts");
    const onDisk = JSON.parse(readFileSync(join(work, ".codeatlas", "diff-overlay.json"), "utf8"));
    expect(onDisk.version).toBe("1.0.0");
    expect(onDisk.baseBranch).toBe("HEAD");
    expect(Array.isArray(onDisk.affectedNodeIds)).toBe(true);
  });
});

describe("onboard", () => {
  it("writes a coherent ONBOARDING.md", async () => {
    await runOnboard(work, new MockLLM());
    const md = readFileSync(join(work, "ONBOARDING.md"), "utf8");
    expect(md).toContain("# Onboarding: sample-app");
    expect(md).toContain("## Architecture Layers");
    expect(md).toContain("## Guided Tour");
    expect(md).toContain("## File Map");
    expect(md).toContain("src/index.ts");
  });
});

describe("retrieval", () => {
  it("finds nodes by keyword and expands 1-hop", async () => {
    const graph = await loadGraph(work);
    const sub = retrieve(graph, "user validation email");
    expect(sub.matched.length).toBeGreaterThan(0);
    expect(sub.matched.some((n) => (n.filePath ?? "").includes("validation"))).toBe(true);
    expect(sub.edges.length).toBeGreaterThan(0);
    expect(sub.layers.length).toBeGreaterThan(0);
  });
});
