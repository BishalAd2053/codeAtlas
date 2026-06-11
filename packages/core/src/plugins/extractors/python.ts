// Python extractor: CST -> FileStructure.
import type { Node } from "web-tree-sitter";
import { parseWith } from "../tree-sitter-plugin.js";
import type { FileStructure } from "../../types.js";
import { emptyStructure, endLine, line, walk } from "./helpers.js";

export async function extractPython(path: string, content: string): Promise<FileStructure> {
  const s = emptyStructure(path, "python", content);
  const tree = await parseWith("tree-sitter-python.wasm", content);

  const topLevelNames: string[] = [];
  let dunderAll: string[] | null = null;

  walk(tree.rootNode, (n) => {
    switch (n.type) {
      case "import_statement": {
        // import a.b, c
        for (let i = 0; i < n.namedChildCount; i++) {
          const c = n.namedChild(i);
          if (!c) continue;
          if (c.type === "dotted_name") s.imports.push({ source: c.text, specifiers: [] });
          else if (c.type === "aliased_import") {
            const nm = c.childForFieldName("name")?.text ?? "";
            if (nm) s.imports.push({ source: nm, specifiers: [] });
          }
        }
        break;
      }
      case "import_from_statement": {
        const mod = n.childForFieldName("module_name")?.text ?? "";
        const specifiers: string[] = [];
        for (let i = 0; i < n.namedChildCount; i++) {
          const c = n.namedChild(i);
          if (c && c.type === "dotted_name" && c.text !== mod) specifiers.push(c.text);
          if (c && c.type === "aliased_import")
            specifiers.push(c.childForFieldName("name")?.text ?? "");
        }
        s.imports.push({ source: mod, specifiers: specifiers.filter(Boolean) });
        break;
      }
      case "function_definition": {
        const name = n.childForFieldName("name")?.text ?? "<anonymous>";
        const params: string[] = [];
        const p = n.childForFieldName("parameters");
        if (p)
          for (let i = 0; i < p.namedChildCount; i++) {
            const c = p.namedChild(i);
            if (!c) continue;
            if (c.type === "identifier") params.push(c.text);
            else params.push(c.childForFieldName("name")?.text ?? c.text.split(/[:=]/)[0].trim());
          }
        // methods belong to their class, not the module function list
        const inClass = (() => {
          let cur: Node | null = n.parent;
          while (cur) {
            if (cur.type === "class_definition") return true;
            if (cur.type === "function_definition") return false;
            cur = cur.parent;
          }
          return false;
        })();
        if (!inClass) {
          const exported = !name.startsWith("_");
          if (exported) topLevelNames.push(name);
          s.functions.push({ name, startLine: line(n), endLine: endLine(n), params, exported });
        }
        break;
      }
      case "class_definition": {
        const name = n.childForFieldName("name")?.text ?? "<anonymous>";
        const methods: string[] = [];
        const properties: string[] = [];
        const body = n.childForFieldName("body");
        if (body)
          walk(body, (c) => {
            if (c.type === "function_definition") {
              // direct methods only
              let cur: Node | null = c.parent;
              let depth = 0;
              while (cur && cur.id !== body.id) {
                if (cur.type === "class_definition" || cur.type === "function_definition") depth++;
                cur = cur.parent;
              }
              if (depth === 0) methods.push(c.childForFieldName("name")?.text ?? "");
            } else if (c.type === "assignment" && c.parent?.parent?.id === body.id) {
              const left = c.childForFieldName("left");
              if (left?.type === "identifier") properties.push(left.text);
            }
          });
        const exported = !name.startsWith("_");
        if (exported) topLevelNames.push(name);
        s.classes.push({
          name,
          startLine: line(n),
          endLine: endLine(n),
          methods: methods.filter(Boolean),
          properties,
          exported,
        });
        break;
      }
      case "call": {
        const fn = n.childForFieldName("function");
        if (!fn) break;
        const callee =
          fn.type === "identifier"
            ? fn.text
            : fn.type === "attribute"
              ? (fn.childForFieldName("attribute")?.text ?? "")
              : "";
        if (callee) {
          let caller = "<module>";
          let cur: Node | null = n.parent;
          while (cur) {
            if (cur.type === "function_definition") {
              caller = cur.childForFieldName("name")?.text ?? "<module>";
              break;
            }
            cur = cur.parent;
          }
          s.callGraph.push({ caller, callee, lineNumber: line(n) });
        }
        break;
      }
      case "assignment": {
        // __all__ = [...]
        const left = n.childForFieldName("left");
        if (left?.type === "identifier" && left.text === "__all__") {
          const right = n.childForFieldName("right");
          if (right?.type === "list") {
            dunderAll = [];
            for (let i = 0; i < right.namedChildCount; i++) {
              const el = right.namedChild(i);
              if (el?.type === "string") dunderAll.push(el.text.replace(/^['"]|['"]$/g, ""));
            }
          }
        }
        break;
      }
    }
  });

  const exportNames = dunderAll ?? topLevelNames;
  s.exports = [...new Set(exportNames)].sort().map((name) => ({ name, isDefault: false }));
  s.functions.sort((a, b) => a.startLine - b.startLine);
  s.classes.sort((a, b) => a.startLine - b.startLine);
  s.imports.sort((a, b) => a.source.localeCompare(b.source));
  s.callGraph.sort((a, b) => a.lineNumber - b.lineNumber || a.callee.localeCompare(b.callee));
  tree.delete();
  return s;
}
