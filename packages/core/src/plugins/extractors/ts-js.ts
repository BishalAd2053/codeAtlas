// TypeScript / TSX / JavaScript extractor: CST -> FileStructure.
import type { Node } from "web-tree-sitter";
import { parseWith } from "../tree-sitter-plugin.js";
import type { FileStructure } from "../../types.js";
import { emptyStructure, endLine, line, walk } from "./helpers.js";

function paramNames(params: Node | null): string[] {
  if (!params) return [];
  const out: string[] = [];
  for (let i = 0; i < params.namedChildCount; i++) {
    const p = params.namedChild(i);
    if (!p) continue;
    if (p.type === "identifier") out.push(p.text);
    else {
      const pat = p.childForFieldName("pattern") ?? p.childForFieldName("name");
      out.push(pat?.text ?? p.text.split(":")[0].trim());
    }
  }
  return out;
}

function isExported(n: Node): boolean {
  let cur: Node | null = n.parent;
  while (cur) {
    if (cur.type === "export_statement") return true;
    if (cur.type === "program") return false;
    cur = cur.parent;
  }
  return false;
}

const FN_KINDS = ["function_declaration", "method_definition", "generator_function_declaration"];

export async function extractTsJs(
  path: string,
  content: string,
  language: string,
  wasmFile: string,
): Promise<FileStructure> {
  const s = emptyStructure(path, language, content);
  const tree = await parseWith(wasmFile, content);
  const root = tree.rootNode;
  const exportedNames = new Set<string>();

  walk(root, (n) => {
    switch (n.type) {
      case "import_statement": {
        const src = n.childForFieldName("source")?.text.replace(/^['"]|['"]$/g, "") ?? "";
        const specifiers: string[] = [];
        walk(n, (c) => {
          if (c.type === "import_specifier" || c.type === "namespace_import")
            specifiers.push(c.childForFieldName("name")?.text ?? c.text.replace(/^\*\s+as\s+/, ""));
          else if (c.type === "identifier" && c.parent?.type === "import_clause")
            specifiers.push(c.text);
        });
        if (src) s.imports.push({ source: src, specifiers });
        break;
      }
      case "call_expression": {
        const fn = n.childForFieldName("function");
        if (!fn) break;
        // require("x") → import
        if (fn.text === "require") {
          const arg = n.childForFieldName("arguments")?.namedChild(0);
          if (arg && arg.type === "string")
            s.imports.push({ source: arg.text.replace(/^['"]|['"]$/g, ""), specifiers: [] });
          break;
        }
        const callee =
          fn.type === "identifier"
            ? fn.text
            : fn.type === "member_expression"
              ? (fn.childForFieldName("property")?.text ?? "")
              : "";
        if (callee) {
          const caller = (() => {
            let cur: Node | null = n.parent;
            while (cur) {
              if (FN_KINDS.includes(cur.type) || cur.type === "arrow_function" || cur.type === "function_expression") {
                const nm = cur.childForFieldName("name")?.text;
                if (nm) return nm;
                // arrow assigned to a variable
                if (cur.parent?.type === "variable_declarator")
                  return cur.parent.childForFieldName("name")?.text ?? "<anonymous>";
              }
              cur = cur.parent;
            }
            return "<module>";
          })();
          s.callGraph.push({ caller, callee, lineNumber: line(n) });
        }
        break;
      }
      case "function_declaration":
      case "generator_function_declaration": {
        const name = n.childForFieldName("name")?.text ?? "<anonymous>";
        const exported = isExported(n);
        if (exported) exportedNames.add(name);
        s.functions.push({
          name,
          startLine: line(n),
          endLine: endLine(n),
          params: paramNames(n.childForFieldName("parameters")),
          exported,
        });
        break;
      }
      case "lexical_declaration":
      case "variable_declaration": {
        // const foo = () => {} / function expression
        for (let i = 0; i < n.namedChildCount; i++) {
          const decl = n.namedChild(i);
          if (decl?.type !== "variable_declarator") continue;
          const value = decl.childForFieldName("value");
          const name = decl.childForFieldName("name")?.text;
          if (!name || !value) continue;
          if (value.type === "arrow_function" || value.type === "function_expression") {
            const exported = isExported(n);
            if (exported) exportedNames.add(name);
            s.functions.push({
              name,
              startLine: line(n),
              endLine: endLine(n),
              params: paramNames(value.childForFieldName("parameters")),
              exported,
            });
          }
        }
        break;
      }
      case "class_declaration":
      case "abstract_class_declaration": {
        const name = n.childForFieldName("name")?.text ?? "<anonymous>";
        const body = n.childForFieldName("body");
        const methods: string[] = [];
        const properties: string[] = [];
        if (body) {
          for (let i = 0; i < body.namedChildCount; i++) {
            const m = body.namedChild(i);
            if (!m) continue;
            if (m.type === "method_definition")
              methods.push(m.childForFieldName("name")?.text ?? "");
            else if (m.type === "public_field_definition" || m.type === "field_definition")
              properties.push(m.childForFieldName("name")?.text ?? "");
          }
        }
        const exported = isExported(n);
        if (exported) exportedNames.add(name);
        s.classes.push({
          name,
          startLine: line(n),
          endLine: endLine(n),
          methods: methods.filter(Boolean),
          properties: properties.filter(Boolean),
          exported,
        });
        break;
      }
      case "interface_declaration": {
        const name = n.childForFieldName("name")?.text ?? "<anonymous>";
        const exported = isExported(n);
        if (exported) exportedNames.add(name);
        s.classes.push({
          name,
          startLine: line(n),
          endLine: endLine(n),
          methods: [],
          properties: [],
          exported,
        });
        break;
      }
      case "export_statement": {
        // export { a, b }; export default x; export * from "y"
        const src = n.childForFieldName("source")?.text.replace(/^['"]|['"]$/g, "");
        if (src) s.imports.push({ source: src, specifiers: [] }); // re-export pulls the module in
        let sawDefault = false;
        for (let i = 0; i < n.childCount; i++) {
          if (n.child(i)?.type === "default") sawDefault = true;
        }
        walk(n, (c) => {
          if (c.type === "export_specifier") {
            const nm = c.childForFieldName("name")?.text ?? c.text;
            exportedNames.add(nm);
            s.exports.push({ name: nm, isDefault: false });
          }
        });
        if (sawDefault) {
          const decl = n.namedChild(n.namedChildCount - 1);
          const nm = decl?.childForFieldName?.("name")?.text ?? decl?.text?.slice(0, 40) ?? "default";
          s.exports.push({ name: nm, isDefault: true });
          exportedNames.add(nm);
        }
        break;
      }
    }
  });

  // exported declarations (export function foo / export class Bar / export const baz)
  for (const f of s.functions)
    if (f.exported && !s.exports.some((e) => e.name === f.name))
      s.exports.push({ name: f.name, isDefault: false });
  for (const c of s.classes)
    if (c.exported && !s.exports.some((e) => e.name === c.name))
      s.exports.push({ name: c.name, isDefault: false });

  // deterministic ordering
  s.functions.sort((a, b) => a.startLine - b.startLine || a.name.localeCompare(b.name));
  s.classes.sort((a, b) => a.startLine - b.startLine || a.name.localeCompare(b.name));
  s.imports.sort((a, b) => a.source.localeCompare(b.source));
  s.exports.sort((a, b) => a.name.localeCompare(b.name));
  s.callGraph.sort((a, b) => a.lineNumber - b.lineNumber || a.callee.localeCompare(b.callee));
  tree.delete();
  return s;
}
