// commander-based CLI entry (spec §2).
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { join, resolve } from "node:path";
import { Command } from "commander";
import { LLMClient } from "./llm/client.js";
import { runAnalyze } from "./orchestrator.js";
import { runUpdate } from "./update.js";

async function loadConfig(root: string): Promise<{ outputLanguage?: string; model?: string; maxConcurrency?: number }> {
  const p = join(root, ".codeatlas", "config.json");
  if (!existsSync(p)) return {};
  try {
    return JSON.parse(await readFile(p, "utf8"));
  } catch {
    return {};
  }
}

function makeLLM(config: { model?: string; maxConcurrency?: number }, maxConcurrency?: number): LLMClient {
  return new LLMClient({
    model: config.model,
    maxConcurrency: maxConcurrency ?? config.maxConcurrency,
  });
}

async function ttyConfirm(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${question} [y/N] `);
  rl.close();
  return /^y(es)?$/i.test(answer.trim());
}

export async function main(argv: string[] = process.argv): Promise<void> {
  const program = new Command();
  program.name("codeatlas").description("Codebase → interactive knowledge graph").version("1.0.0");

  program
    .command("analyze")
    .argument("[path]", "project root", ".")
    .option("--full", "force full analysis")
    .option("--yes", "skip confirmation gates")
    .option("--language <lang>", "output language for summaries/descriptions")
    .option("--max-concurrency <n>", "LLM concurrency pool size", (v) => parseInt(v, 10))
    .action(async (path: string, o: { full?: boolean; yes?: boolean; language?: string; maxConcurrency?: number }) => {
      const root = resolve(path);
      const config = await loadConfig(root);
      await runAnalyze({
        root,
        full: o.full,
        yes: o.yes,
        language: o.language,
        llm: makeLLM(config, o.maxConcurrency),
        confirm: process.stdin.isTTY ? ttyConfirm : undefined,
      });
    });

  program
    .command("update")
    .argument("[path]", "project root", ".")
    .option("--yes", "skip confirmation gates")
    .action(async (path: string, o: { yes?: boolean }) => {
      const root = resolve(path);
      const config = await loadConfig(root);
      await runUpdate({ root, yes: o.yes, llm: makeLLM(config) });
    });

  program
    .command("dashboard")
    .argument("[path]", "project root", ".")
    .option("--port <n>", "port", (v) => parseInt(v, 10), 5173)
    .action(async (path: string, o: { port: number }) => {
      const { runDashboard } = await import("./dashboard-server.js");
      await runDashboard(resolve(path), o.port);
    });

  program
    .command("chat")
    .argument("<question>", "question about the codebase")
    .option("--path <path>", "project root", ".")
    .action(async (question: string, o: { path: string }) => {
      const root = resolve(o.path);
      const config = await loadConfig(root);
      const { runChat } = await import("./consumers/chat.js");
      await runChat(root, question, makeLLM(config));
    });

  program
    .command("diff")
    .argument("[path]", "project root", ".")
    .option("--base <branch>", "base branch for comparison")
    .action(async (path: string, o: { base?: string }) => {
      const { runDiff } = await import("./consumers/diff.js");
      await runDiff(resolve(path), o.base);
    });

  program
    .command("explain")
    .argument("<target>", "file path or file:function")
    .option("--path <path>", "project root", ".")
    .action(async (target: string, o: { path: string }) => {
      const root = resolve(o.path);
      const config = await loadConfig(root);
      const { runExplain } = await import("./consumers/explain.js");
      await runExplain(root, target, makeLLM(config));
    });

  program
    .command("onboard")
    .argument("[path]", "project root", ".")
    .action(async (path: string) => {
      const root = resolve(path);
      const config = await loadConfig(root);
      const { runOnboard } = await import("./consumers/onboard.js");
      await runOnboard(root, makeLLM(config));
    });

  await program.parseAsync(argv);
}
