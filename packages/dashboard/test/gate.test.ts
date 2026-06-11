// M4 acceptance: token gate + path traversal rejection + allowlist + size cap.
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGateMiddleware, safeRelPath } from "../server.js";

let server: Server;
let base: string;
let root: string;
const TOKEN = "test-token-123";

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "codeatlas-gate-"));
  mkdirSync(join(root, ".codeatlas"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "app.ts"), "export const x = 1;\n");
  writeFileSync(join(root, "secret.txt"), "do not serve\n");
  writeFileSync(join(root, "big.ts"), "x".repeat(2 * 1024 * 1024));
  writeFileSync(
    join(root, ".codeatlas", "knowledge-graph.json"),
    JSON.stringify({
      version: "1.0.0",
      project: { name: "t", description: "", languages: [], frameworks: [], analyzedAt: "", gitCommitHash: "no-git" },
      nodes: [
        { id: "file:src/app.ts", type: "file", name: "app.ts", filePath: "src/app.ts", summary: "s", tags: ["t"], complexity: "simple" },
        { id: "file:big.ts", type: "file", name: "big.ts", filePath: "big.ts", summary: "s", tags: ["t"], complexity: "simple" },
      ],
      edges: [],
      layers: [],
      tour: [],
    }),
  );
  const gate = createGateMiddleware({ projectRoot: root, token: TOKEN });
  server = createServer((req, res) => gate(req, res, () => { res.statusCode = 404; res.end("no"); }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address() as { port: number };
  base = `http://127.0.0.1:${addr.port}`;
});

afterAll(() => server.close());

describe("token gate", () => {
  it("rejects requests without token", async () => {
    expect((await fetch(`${base}/knowledge-graph.json`)).status).toBe(401);
    expect((await fetch(`${base}/file-content?path=src/app.ts`)).status).toBe(401);
  });

  it("rejects wrong token", async () => {
    expect((await fetch(`${base}/knowledge-graph.json?token=nope`)).status).toBe(401);
  });

  it("serves graph with valid token", async () => {
    const r = await fetch(`${base}/knowledge-graph.json?token=${TOKEN}`);
    expect(r.status).toBe(200);
    expect((await r.json()).version).toBe("1.0.0");
  });

  it("serves allowlisted file content", async () => {
    const r = await fetch(`${base}/file-content?path=src/app.ts&token=${TOKEN}`);
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("export const x");
  });

  it("rejects path traversal", async () => {
    for (const p of ["../../etc/passwd", "..%2F..%2Fetc%2Fpasswd", "src/../../etc/passwd", "/etc/passwd", "C:/Windows/win.ini"]) {
      const r = await fetch(`${base}/file-content?path=${encodeURIComponent(p)}&token=${TOKEN}`);
      expect([400, 403]).toContain(r.status);
    }
  });

  it("rejects files outside the graph allowlist", async () => {
    const r = await fetch(`${base}/file-content?path=secret.txt&token=${TOKEN}`);
    expect(r.status).toBe(403);
  });

  it("enforces the 1 MB size cap", async () => {
    const r = await fetch(`${base}/file-content?path=big.ts&token=${TOKEN}`);
    expect(r.status).toBe(413);
  });
});

describe("safeRelPath", () => {
  it("rejects bad paths", () => {
    expect(safeRelPath("../x")).toBeNull();
    expect(safeRelPath("a/../../x")).toBeNull();
    expect(safeRelPath("/abs")).toBeNull();
    expect(safeRelPath("C:\\x")).toBeNull();
    expect(safeRelPath("a\0b")).toBeNull();
    expect(safeRelPath("src/app.ts")).toBe("src/app.ts");
  });
});
