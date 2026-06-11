// Go extractor: CST -> FileStructure.
import { parseWith } from "../tree-sitter-plugin.js";
import type { FileStructure } from "../../types.js";
import { emptyStructure, endLine, line, walk } from "./helpers.js";

export async function extractGo(path: string, content: string): Promise<FileStructure> {
  const s = emptyStructure(path, "go", content);
  const tree = await parseWith("tree-sitter-go.wasm", content);

  walk(tree.rootNode, (n) => {
    switch (n.type) {
      case "import_spec": {
        const src = n.childForFieldName("path")?.text.replace(/^"|"$/g, "") ?? "";
        if (src) s.imports.push({ source: src, specifiers: [] });
        break;
      }
      case "function_declaration":
      case "method_declaration": {
        const name = n.childForFieldName("name")?.text ?? "<anonymous>";
        const params: string[] = [];
        const p = n.childForFieldName("parameters");
        if (p)
          walk(p, (c) => {
            if (c.type === "parameter_declaration") {
              const id = c.childForFieldName("name")?.text;
              if (id) params.push(id);
            }
          });
        const exported = /^[A-Z]/.test(name);
        s.functions.push({ name, startLine: line(n), endLine: endLine(n), params, exported });
        if (exported) s.exports.push({ name, isDefault: false });
        break;
      }
      case "type_declaration": {
        walk(n, (c) => {
          if (c.type === "type_spec") {
            const name = c.childForFieldName("name")?.text ?? "";
            const t = c.childForFieldName("type");
            if (name && t && (t.type === "struct_type" || t.type === "interface_type")) {
              const properties: string[] = [];
              const methods: string[] = [];
              walk(t, (f) => {
                if (f.type === "field_declaration") {
                  const fn = f.childForFieldName("name")?.text;
                  if (fn) properties.push(fn);
                } else if (f.type === "method_elem" || f.type === "method_spec") {
                  const mn = f.childForFieldName("name")?.text;
                  if (mn) methods.push(mn);
                }
              });
              const exported = /^[A-Z]/.test(name);
              s.classes.push({
                name,
                startLine: line(c),
                endLine: endLine(c),
                methods,
                properties,
                exported,
              });
              if (exported) s.exports.push({ name, isDefault: false });
            }
          }
        });
        break;
      }
      case "call_expression": {
        const fn = n.childForFieldName("function");
        if (!fn) break;
        const callee =
          fn.type === "identifier"
            ? fn.text
            : fn.type === "selector_expression"
              ? (fn.childForFieldName("field")?.text ?? "")
              : "";
        if (callee) {
          let caller = "<module>";
          let cur = n.parent;
          while (cur) {
            if (cur.type === "function_declaration" || cur.type === "method_declaration") {
              caller = cur.childForFieldName("name")?.text ?? caller;
              break;
            }
            cur = cur.parent;
          }
          s.callGraph.push({ caller, callee, lineNumber: line(n) });
        }
        break;
      }
    }
  });

  s.functions.sort((a, b) => a.startLine - b.startLine);
  s.classes.sort((a, b) => a.startLine - b.startLine);
  s.imports.sort((a, b) => a.source.localeCompare(b.source));
  s.exports.sort((a, b) => a.name.localeCompare(b.name));
  s.callGraph.sort((a, b) => a.lineNumber - b.lineNumber || a.callee.localeCompare(b.callee));
  tree.delete();
  return s;
}
