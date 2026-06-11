// Lightweight non-code parsers (regex/line based, deterministic): dockerfile, yaml,
// json, toml, sql, markdown, env, shell. Populate FileStructure extras.
import type { FileStructure } from "../../types.js";
import { emptyStructure } from "../extractors/helpers.js";

export function parseMarkdown(path: string, content: string): FileStructure {
  const s = emptyStructure(path, "markdown", content);
  s.sections = content
    .split("\n")
    .filter((l) => /^#{1,6}\s+/.test(l))
    .map((l) => l.replace(/^#{1,6}\s+/, "").trim());
  return s;
}

export function parseDockerfile(path: string, content: string): FileStructure {
  const s = emptyStructure(path, "dockerfile", content);
  const services: string[] = [];
  for (const l of content.split("\n")) {
    const m = /^FROM\s+(\S+)(?:\s+AS\s+(\S+))?/i.exec(l.trim());
    if (m) services.push(m[2] ?? m[1]);
  }
  s.services = services;
  return s;
}

export function parseYaml(path: string, content: string): FileStructure {
  const s = emptyStructure(path, "yaml", content);
  // top-level keys (no leading whitespace, `key:`)
  const topKeys = content
    .split("\n")
    .map((l) => /^([A-Za-z0-9_."'-]+):/.exec(l))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => m[1].replace(/^['"]|['"]$/g, ""));
  s.sections = [...new Set(topKeys)];
  const p = path.replace(/\\/g, "/").toLowerCase();
  if (p.includes("docker-compose")) {
    // service names = keys indented exactly 2 under `services:`
    const lines = content.split("\n");
    const services: string[] = [];
    let inServices = false;
    for (const l of lines) {
      if (/^services:\s*$/.test(l)) {
        inServices = true;
        continue;
      }
      if (inServices) {
        if (/^\S/.test(l) && l.trim()) inServices = false;
        else {
          const m = /^  ([A-Za-z0-9_-]+):\s*$/.exec(l);
          if (m) services.push(m[1]);
        }
      }
    }
    s.services = services;
  }
  if (p.includes(".github/workflows")) {
    // job names = keys indented exactly 2 under `jobs:`
    const lines = content.split("\n");
    const steps: string[] = [];
    let inJobs = false;
    for (const l of lines) {
      if (/^jobs:\s*$/.test(l)) {
        inJobs = true;
        continue;
      }
      if (inJobs) {
        if (/^\S/.test(l) && l.trim()) inJobs = false;
        else {
          const m = /^  ([A-Za-z0-9_-]+):\s*$/.exec(l);
          if (m) steps.push(m[1]);
        }
      }
    }
    s.steps = steps;
  }
  return s;
}

export function parseJson(path: string, content: string): FileStructure {
  const s = emptyStructure(path, "json", content);
  try {
    const obj = JSON.parse(content);
    if (obj && typeof obj === "object" && !Array.isArray(obj)) s.sections = Object.keys(obj);
  } catch {
    s.sections = [];
  }
  return s;
}

export function parseToml(path: string, content: string): FileStructure {
  const s = emptyStructure(path, "toml", content);
  s.sections = content
    .split("\n")
    .map((l) => /^\[([^\]]+)\]/.exec(l.trim()))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => m[1]);
  return s;
}

export function parseSql(path: string, content: string): FileStructure {
  const s = emptyStructure(path, "sql", content);
  const defs: string[] = [];
  const re = /CREATE\s+(?:TABLE|VIEW|INDEX|MATERIALIZED\s+VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"']?([A-Za-z0-9_.]+)[`"']?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content))) defs.push(m[1]);
  const alter = /ALTER\s+TABLE\s+[`"']?([A-Za-z0-9_.]+)[`"']?/gi;
  while ((m = alter.exec(content))) if (!defs.includes(m[1])) defs.push(m[1]);
  s.definitions = defs;
  return s;
}

export function parseProto(path: string, content: string): FileStructure {
  const s = emptyStructure(path, "proto", content);
  const defs: string[] = [];
  const re = /^\s*(?:message|service|enum)\s+([A-Za-z0-9_]+)/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content))) defs.push(m[1]);
  s.definitions = defs;
  return s;
}

export function parseGraphql(path: string, content: string): FileStructure {
  const s = emptyStructure(path, "graphql", content);
  const defs: string[] = [];
  const re = /^\s*(?:type|interface|enum|input|union|scalar)\s+([A-Za-z0-9_]+)/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content))) defs.push(m[1]);
  s.definitions = defs;
  return s;
}

export function parseEnv(path: string, content: string): FileStructure {
  const s = emptyStructure(path, "env", content);
  s.sections = content
    .split("\n")
    .map((l) => /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(l.trim()))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => m[1]);
  return s;
}

export function parseShell(path: string, content: string): FileStructure {
  const s = emptyStructure(path, "shell", content);
  const fns: string[] = [];
  const re = /^(?:function\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\(\)\s*\{/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content))) fns.push(m[1]);
  s.sections = fns;
  return s;
}

export function parseTerraform(path: string, content: string): FileStructure {
  const s = emptyStructure(path, "terraform", content);
  const resources: string[] = [];
  const re = /^\s*(?:resource|module|data)\s+"([^"]+)"(?:\s+"([^"]+)")?/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content))) resources.push(m[2] ? `${m[1]}.${m[2]}` : m[1]);
  s.resources = resources;
  return s;
}
