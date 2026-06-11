// Java extractor: CST -> FileStructure.
import { parseWith } from "../tree-sitter-plugin.js";
import type { FileStructure } from "../../types.js";
import { emptyStructure, endLine, line, walk } from "./helpers.js";

export async function extractJava(path: string, content: string): Promise<FileStructure> {
  const s = emptyStructure(path, "java", content);
  const tree = await parseWith("tree-sitter-java.wasm", content);

  walk(tree.rootNode, (n) => {
    switch (n.type) {
      case "import_declaration": {
        const name = n.namedChild(0)?.text ?? "";
        if (name) s.imports.push({ source: name, specifiers: [] });
        break;
      }
      case "class_declaration":
      case "interface_declaration":
      case "enum_declaration":
      case "record_declaration": {
        const name = n.childForFieldName("name")?.text ?? "<anonymous>";
        const body = n.childForFieldName("body");
        const methods: string[] = [];
        const properties: string[] = [];
        if (body)
          for (let i = 0; i < body.namedChildCount; i++) {
            const m = body.namedChild(i);
            if (!m) continue;
            if (m.type === "method_declaration" || m.type === "constructor_declaration")
              methods.push(m.childForFieldName("name")?.text ?? "");
            else if (m.type === "field_declaration") {
              walk(m, (c) => {
                if (c.type === "variable_declarator")
                  properties.push(c.childForFieldName("name")?.text ?? "");
              });
            }
          }
        const exported = /\bpublic\b/.test(n.text.slice(0, 200));
        s.classes.push({
          name,
          startLine: line(n),
          endLine: endLine(n),
          methods: methods.filter(Boolean),
          properties: properties.filter(Boolean),
          exported,
        });
        if (exported) s.exports.push({ name, isDefault: false });
        break;
      }
      case "method_invocation": {
        const callee = n.childForFieldName("name")?.text ?? "";
        if (callee) {
          let caller = "<module>";
          let cur = n.parent;
          while (cur) {
            if (cur.type === "method_declaration" || cur.type === "constructor_declaration") {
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

  s.classes.sort((a, b) => a.startLine - b.startLine);
  s.imports.sort((a, b) => a.source.localeCompare(b.source));
  s.exports.sort((a, b) => a.name.localeCompare(b.name));
  s.callGraph.sort((a, b) => a.lineNumber - b.lineNumber || a.callee.localeCompare(b.callee));
  tree.delete();
  return s;
}
