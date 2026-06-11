// PluginRegistry: route a file to the right extractor/parser.
import type { FileStructure } from "../types.js";
import { grammarForPath, languageForPath } from "../languages/index.js";
import { extractTsJs } from "./extractors/ts-js.js";
import { extractPython } from "./extractors/python.js";
import { extractJava } from "./extractors/java.js";
import { extractGo } from "./extractors/go.js";
import { emptyStructure } from "./extractors/helpers.js";
import {
  parseDockerfile,
  parseEnv,
  parseGraphql,
  parseJson,
  parseMarkdown,
  parseProto,
  parseShell,
  parseSql,
  parseTerraform,
  parseToml,
  parseYaml,
} from "./parsers/non-code.js";

export class PluginRegistry {
  /** Analyze one file; never throws — failures return an empty structure. */
  async analyzeFile(relPath: string, content: string): Promise<FileStructure> {
    const path = relPath.replace(/\\/g, "/");
    const language = languageForPath(path);
    try {
      switch (language) {
        case "typescript":
        case "tsx":
        case "javascript": {
          const wasm = grammarForPath(path);
          if (wasm) return await extractTsJs(path, content, language, wasm);
          break;
        }
        case "python":
          return await extractPython(path, content);
        case "java":
          return await extractJava(path, content);
        case "go":
          return await extractGo(path, content);
        case "dockerfile":
          return parseDockerfile(path, content);
        case "markdown":
          return parseMarkdown(path, content);
        case "yaml":
          return parseYaml(path, content);
        case "json":
          return parseJson(path, content);
        case "toml":
        case "gradle":
          return parseToml(path, content);
        case "sql":
          return parseSql(path, content);
        case "proto":
          return parseProto(path, content);
        case "graphql":
        case "prisma":
          return parseGraphql(path, content);
        case "ini":
          return parseEnv(path, content);
        case "shell":
          return parseShell(path, content);
        case "terraform":
          return parseTerraform(path, content);
      }
    } catch (err) {
      process.stderr.write(
        `Warning: failed to parse ${path} (${language}): ${err instanceof Error ? err.message : String(err)}\n`,
      );
    }
    return emptyStructure(path, language, content);
  }
}

export const registry = new PluginRegistry();
