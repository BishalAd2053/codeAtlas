import { describe, expect, it } from "vitest";
import { categorizeFile, languageForPath } from "./index.js";

describe("categorizeFile", () => {
  it("filename/path rules beat extension rules", () => {
    expect(categorizeFile("Dockerfile")).toBe("infra");
    expect(categorizeFile("docker-compose.yaml")).toBe("infra");
    expect(categorizeFile(".github/workflows/ci.yml")).toBe("infra");
    expect(categorizeFile("Makefile")).toBe("infra");
    expect(categorizeFile("k8s/deploy.yaml")).toBe("infra");
    expect(categorizeFile("LICENSE")).toBe("code");
  });

  it("extension table", () => {
    expect(categorizeFile("README.md")).toBe("docs");
    expect(categorizeFile("tsconfig.json")).toBe("config");
    expect(categorizeFile("main.tf")).toBe("infra");
    expect(categorizeFile("migrations/001.sql")).toBe("data");
    expect(categorizeFile("scripts/run.sh")).toBe("script");
    expect(categorizeFile("index.html")).toBe("markup");
    expect(categorizeFile("src/app.ts")).toBe("code");
    expect(categorizeFile("weird.xyz")).toBe("code");
  });
});

describe("languageForPath", () => {
  it("maps extensions and dockerfiles", () => {
    expect(languageForPath("a/b.ts")).toBe("typescript");
    expect(languageForPath("a/b.tsx")).toBe("tsx");
    expect(languageForPath("x.py")).toBe("python");
    expect(languageForPath("Dockerfile.prod")).toBe("dockerfile");
    expect(languageForPath("x.unknownext")).toBe("unknown");
  });
});
