import { describe, expect, it } from "vitest";
import { registry } from "../registry.js";

describe("TS extractor", () => {
  const src = `
import { helper } from "./helper.js";
import fs from "node:fs";

export function greet(name: string): string {
  const msg = "hello " + name;
  helper(msg);
  return msg;
}

const internal = (x: number) => x * 2;

export class Greeter {
  prefix = "hi";
  greet(name: string): string {
    return this.prefix + name;
  }
  shout(name: string): string {
    return greet(name).toUpperCase();
  }
}

export default Greeter;
`;

  it("extracts functions, classes, imports, exports, calls", async () => {
    const s = await registry.analyzeFile("src/greeter.ts", src);
    expect(s.functions.map((f) => f.name)).toEqual(["greet", "internal"]);
    expect(s.functions[0].exported).toBe(true);
    expect(s.functions[0].params).toEqual(["name"]);
    expect(s.classes.map((c) => c.name)).toEqual(["Greeter"]);
    expect(s.classes[0].methods.sort()).toEqual(["greet", "shout"]);
    expect(s.classes[0].properties).toEqual(["prefix"]);
    expect(s.imports.map((i) => i.source)).toEqual(["./helper.js", "node:fs"]);
    expect(s.exports.some((e) => e.name === "greet")).toBe(true);
    expect(s.callGraph.some((c) => c.caller === "greet" && c.callee === "helper")).toBe(true);
    expect(s.callGraph.some((c) => c.caller === "shout" && c.callee === "greet")).toBe(true);
  });

  it("is deterministic", async () => {
    const a = await registry.analyzeFile("src/greeter.ts", src);
    const b = await registry.analyzeFile("src/greeter.ts", src);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe("Python extractor", () => {
  const src = `
import os
from .utils import sanitize, fmt
from app.models import User

def make_user(name, email):
    clean = sanitize(name)
    return User(clean, email)

class UserRepo:
    table = "users"

    def add(self, user):
        self.items.append(user)

    def _private(self):
        pass

def _hidden():
    pass
`;

  it("extracts imports, functions, classes", async () => {
    const s = await registry.analyzeFile("app/factory.py", src);
    expect(s.imports.map((i) => i.source).sort()).toEqual([".utils", "app.models", "os"]);
    const fromUtils = s.imports.find((i) => i.source === ".utils");
    expect(fromUtils?.specifiers.sort()).toEqual(["fmt", "sanitize"]);
    expect(s.functions.map((f) => f.name)).toEqual(["make_user", "_hidden"]);
    expect(s.functions[0].exported).toBe(true);
    expect(s.functions[1].exported).toBe(false);
    expect(s.classes[0].name).toBe("UserRepo");
    expect(s.classes[0].methods.sort()).toEqual(["_private", "add"]);
    expect(s.exports.map((e) => e.name)).toEqual(["UserRepo", "make_user"]);
    expect(s.callGraph.some((c) => c.caller === "make_user" && c.callee === "sanitize")).toBe(true);
  });
});

describe("non-code parsers", () => {
  it("markdown sections", async () => {
    const s = await registry.analyzeFile("README.md", "# Title\n\ntext\n\n## Usage\n");
    expect(s.sections).toEqual(["Title", "Usage"]);
  });

  it("dockerfile stages", async () => {
    const s = await registry.analyzeFile(
      "Dockerfile",
      "FROM node:22 AS build\nRUN x\nFROM node:22\n",
    );
    expect(s.services).toEqual(["build", "node:22"]);
  });

  it("sql tables", async () => {
    const s = await registry.analyzeFile(
      "migrations/001.sql",
      "CREATE TABLE users (id int);\nCREATE INDEX idx ON users(id);\nALTER TABLE posts ADD col int;",
    );
    expect(s.definitions).toEqual(["users", "idx", "posts"]);
  });

  it("workflow jobs", async () => {
    const s = await registry.analyzeFile(
      ".github/workflows/ci.yml",
      "name: CI\non: push\njobs:\n  test:\n    runs-on: ubuntu\n  deploy:\n    runs-on: ubuntu\n",
    );
    expect(s.steps).toEqual(["test", "deploy"]);
  });
});
