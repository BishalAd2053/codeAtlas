import { useEffect, useState } from "react";
import { Highlight, themes } from "prism-react-renderer";
import { useAtlas } from "../store";

function languageOf(path: string): string {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  const map: Record<string, string> = {
    ts: "typescript", tsx: "tsx", js: "javascript", jsx: "jsx", py: "python", java: "java",
    go: "go", json: "json", yaml: "yaml", yml: "yaml", md: "markdown", sql: "sql", sh: "bash",
    css: "css", html: "markup", toml: "toml",
  };
  return map[ext] ?? "clike";
}

export function CodeViewer() {
  const path = useAtlas((s) => s.codeViewerPath);
  const full = useAtlas((s) => s.codeViewerFull);
  const setFull = useAtlas((s) => s.setCodeViewerFull);
  const openCode = useAtlas((s) => s.openCode);
  const token = useAtlas((s) => s.token);
  const selectedNodeId = useAtlas((s) => s.selectedNodeId);
  const graph = useAtlas((s) => s.graph);
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!path) return;
    setCode(null);
    setError(null);
    fetch(`/file-content?path=${encodeURIComponent(path)}&token=${encodeURIComponent(token)}`)
      .then(async (r) => {
        if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `HTTP ${r.status}`);
        return r.text();
      })
      .then(setCode)
      .catch((e) => setError(String(e.message ?? e)));
  }, [path, token]);

  if (!path) return null;
  const selected = selectedNodeId ? graph?.nodes.find((n) => n.id === selectedNodeId) : null;
  const highlightRange = selected?.filePath === path ? selected?.lineRange : undefined;

  return (
    <div
      className="absolute left-0 right-0 bottom-0 z-40 border-t flex flex-col transition-all"
      style={{
        background: "var(--ca-panel)",
        borderColor: "var(--ca-accent)",
        height: full ? "100%" : "45%",
      }}
    >
      <div className="flex items-center justify-between px-4 py-2 border-b" style={{ borderColor: "var(--ca-border)" }}>
        <span className="text-sm font-mono" style={{ color: "var(--ca-accent)" }}>{path}</span>
        <div className="flex gap-3 text-sm">
          <button onClick={() => setFull(!full)} style={{ color: "var(--ca-muted)" }}>
            {full ? "⤓ shrink" : "⤢ fullscreen"}
          </button>
          <button onClick={() => openCode(null)} style={{ color: "var(--ca-muted)" }}>✕</button>
        </div>
      </div>
      <div className="flex-1 overflow-auto text-xs">
        {error && <div className="p-4" style={{ color: "#f7768e" }}>Failed to load: {error}</div>}
        {code !== null && (
          <Highlight theme={themes.nightOwl} code={code} language={languageOf(path)}>
            {({ tokens, getLineProps, getTokenProps }) => (
              <pre className="p-4" style={{ background: "transparent", margin: 0 }}>
                {tokens.map((line, i) => {
                  const inRange = highlightRange && i + 1 >= highlightRange[0] && i + 1 <= highlightRange[1];
                  return (
                    <div
                      key={i}
                      {...getLineProps({ line })}
                      style={{ background: inRange ? "rgba(212,165,116,0.12)" : undefined }}
                    >
                      <span className="inline-block w-10 select-none text-right pr-3" style={{ color: "var(--ca-muted)" }}>
                        {i + 1}
                      </span>
                      {line.map((tok, k) => <span key={k} {...getTokenProps({ token: tok })} />)}
                    </div>
                  );
                })}
              </pre>
            )}
          </Highlight>
        )}
      </div>
    </div>
  );
}
