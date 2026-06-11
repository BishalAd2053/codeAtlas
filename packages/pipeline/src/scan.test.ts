import { describe, expect, it } from "vitest";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { IgnoreFilter } from "@codeatlas/core";
import { detectEntryPoint, detectFrameworks, detectLanguages, scanFiles } from "./scan-project.js";
import { extractImportMap } from "./extract-import-map.js";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(here, "..", "..", "..", "fixtures", "sample-app");

describe("scan-project on fixture", () => {
  it("scans deterministically (byte-identical)", async () => {
    const filter = new IgnoreFilter();
    const a = await scanFiles(FIXTURE, filter);
    const b = await scanFiles(FIXTURE, filter);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("categorizes fixture files per the table", async () => {
    const { files } = await scanFiles(FIXTURE, new IgnoreFilter());
    const cat = Object.fromEntries(files.map((f) => [f.path, f.fileCategory]));
    expect(cat["README.md"]).toBe("docs");
    expect(cat["Dockerfile"]).toBe("infra");
    expect(cat[".github/workflows/ci.yml"]).toBe("infra");
    expect(cat["tsconfig.json"]).toBe("config");
    expect(cat["package.json"]).toBe("config");
    expect(cat["migrations/001-create-users.sql"]).toBe("data");
    expect(cat["src/index.ts"]).toBe("code");
  });

  it("detects entry point, languages, frameworks", async () => {
    const { files } = await scanFiles(FIXTURE, new IgnoreFilter());
    expect(detectEntryPoint(files.map((f) => f.path))).toBe("src/index.ts");
    expect(detectLanguages(files)).toEqual(["typescript"]);
    const fw = detectFrameworks(FIXTURE, files.map((f) => f.path));
    expect(fw).toContain("Express");
    expect(fw).toContain("Docker");
    expect(fw).toContain("GitHub Actions");
  });
});

describe("extract-import-map on fixture", () => {
  it("resolves the exact expected import map", async () => {
    const { files } = await scanFiles(FIXTURE, new IgnoreFilter());
    const map = await extractImportMap(FIXTURE, files);
    expect(map["src/index.ts"]).toEqual([
      "src/routes/health.ts",
      "src/routes/users.ts",
      "src/utils/logger.ts",
    ]);
    expect(map["src/routes/users.ts"]).toEqual([
      "src/services/user-service.ts",
      "src/utils/validation.ts",
    ]);
    expect(map["src/routes/health.ts"]).toEqual(["src/utils/logger.ts"]);
    expect(map["src/services/user-service.ts"]).toEqual(["src/utils/validation.ts"]);
    expect(map["src/services/user-service.test.ts"]).toEqual(["src/services/user-service.ts"]);
    expect(map["src/utils/logger.ts"]).toEqual([]);
    expect(map["src/utils/validation.ts"]).toEqual([]);
    // non-code files get empty entries
    expect(map["README.md"]).toEqual([]);
    expect(map["Dockerfile"]).toEqual([]);
  });

  it("is byte-identical across runs", async () => {
    const { files } = await scanFiles(FIXTURE, new IgnoreFilter());
    const a = await extractImportMap(FIXTURE, files);
    const b = await extractImportMap(FIXTURE, files);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
