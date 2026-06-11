import type { Node } from "web-tree-sitter";
import type { FileStructure } from "../../types.js";

export function emptyStructure(path: string, language: string, content: string): FileStructure {
  const lines = content.split("\n");
  return {
    path: path.replace(/\\/g, "/"),
    language,
    functions: [],
    classes: [],
    exports: [],
    imports: [],
    callGraph: [],
    metrics: {
      totalLines: lines.length,
      nonEmptyLines: lines.filter((l) => l.trim().length > 0).length,
    },
  };
}

export function walk(node: Node, visit: (n: Node) => void): void {
  visit(node);
  for (let i = 0; i < node.namedChildCount; i++) {
    const child = node.namedChild(i);
    if (child) walk(child, visit);
  }
}

export function line(n: Node): number {
  return n.startPosition.row + 1;
}

export function endLine(n: Node): number {
  return n.endPosition.row + 1;
}

export function fieldText(n: Node, field: string): string {
  return n.childForFieldName(field)?.text ?? "";
}

/** Find the nearest enclosing function/method name for call-graph attribution. */
export function enclosingName(n: Node, kinds: string[], nameField = "name"): string {
  let cur: Node | null = n.parent;
  while (cur) {
    if (kinds.includes(cur.type)) {
      const nm = cur.childForFieldName(nameField)?.text;
      if (nm) return nm;
    }
    cur = cur.parent;
  }
  return "<module>";
}
