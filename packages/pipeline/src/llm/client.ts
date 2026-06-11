// Anthropic API wrapper: retries, JSON parsing, concurrency pool, cost tracking (spec §7).
import Anthropic from "@anthropic-ai/sdk";
import type { ZodType } from "zod";

export interface LLMConfig {
  model?: string;
  strongModel?: string;
  maxConcurrency?: number;
  apiKey?: string;
}

export const DEFAULT_MODEL = "claude-haiku-4-5-20251001";
export const DEFAULT_STRONG_MODEL = "claude-sonnet-4-6";

export class LLMValidationError extends Error {
  constructor(
    message: string,
    public readonly raw: string,
  ) {
    super(message);
    this.name = "LLMValidationError";
  }
}

export interface CostTracker {
  byPhase: Record<string, { inputTokens: number; outputTokens: number; calls: number }>;
}

export function newCostTracker(): CostTracker {
  return { byPhase: {} };
}

/** Approx pricing per Mtok (input/output) for the cost summary. */
const PRICES: Record<string, [number, number]> = {
  "claude-haiku-4-5-20251001": [1, 5],
  "claude-sonnet-4-6": [3, 15],
};

export function costSummary(tracker: CostTracker, model: string): string {
  const lines: string[] = ["", "Cost summary:"];
  let totalIn = 0;
  let totalOut = 0;
  for (const [phase, t] of Object.entries(tracker.byPhase)) {
    lines.push(`  ${phase}: ${t.calls} calls, ${t.inputTokens} in / ${t.outputTokens} out tokens`);
    totalIn += t.inputTokens;
    totalOut += t.outputTokens;
  }
  const [pin, pout] = PRICES[model] ?? [3, 15];
  const usd = (totalIn / 1e6) * pin + (totalOut / 1e6) * pout;
  lines.push(`  total: ${totalIn} in / ${totalOut} out tokens (~$${usd.toFixed(4)} at ${model} rates)`);
  return lines.join("\n");
}

/** Strip markdown fences and leading prose around a JSON payload. */
export function extractJSON(text: string): string {
  let t = text.trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(t);
  if (fence) t = fence[1].trim();
  // tolerate prose before the first { or [
  const firstBrace = Math.min(
    ...[t.indexOf("{"), t.indexOf("[")].filter((i) => i >= 0),
  );
  if (Number.isFinite(firstBrace) && firstBrace > 0) t = t.slice(firstBrace);
  return t;
}

/** Rough token estimate (chars/4). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export interface LLMCallOptions {
  phase: string;
  strong?: boolean;
  maxTokens?: number;
}

export class LLMClient {
  private client: Anthropic;
  readonly model: string;
  readonly strongModel: string;
  readonly maxConcurrency: number;
  readonly cost: CostTracker = newCostTracker();
  private active = 0;
  private queue: (() => void)[] = [];

  constructor(config: LLMConfig = {}) {
    const apiKey = config.apiKey ?? process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      throw new Error(
        "ANTHROPIC_API_KEY is not set. Export it or add it to .codeatlas/config.json.",
      );
    }
    this.client = new Anthropic({ apiKey, maxRetries: 0 });
    this.model = config.model ?? DEFAULT_MODEL;
    this.strongModel = config.strongModel ?? config.model ?? DEFAULT_STRONG_MODEL;
    this.maxConcurrency = config.maxConcurrency ?? 5;
  }

  private async acquire(): Promise<void> {
    if (this.active < this.maxConcurrency) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve) => this.queue.push(resolve));
    this.active++;
  }

  private release(): void {
    this.active--;
    const next = this.queue.shift();
    if (next) next();
  }

  /** Raw completion with concurrency pool + exponential backoff on 429/5xx. */
  async complete(prompt: string, opts: LLMCallOptions): Promise<string> {
    await this.acquire();
    try {
      const model = opts.strong ? this.strongModel : this.model;
      let lastErr: unknown;
      for (let attempt = 0; attempt <= 3; attempt++) {
        try {
          const resp = await this.client.messages.create(
            {
              model,
              max_tokens: opts.maxTokens ?? 16000,
              messages: [{ role: "user", content: prompt }],
            },
            { timeout: 300_000 },
          );
          const t = this.cost.byPhase[opts.phase] ?? { inputTokens: 0, outputTokens: 0, calls: 0 };
          t.inputTokens += resp.usage.input_tokens;
          t.outputTokens += resp.usage.output_tokens;
          t.calls += 1;
          this.cost.byPhase[opts.phase] = t;
          const block = resp.content.find((c) => c.type === "text");
          return block && block.type === "text" ? block.text : "";
        } catch (err: unknown) {
          lastErr = err;
          const status = (err as { status?: number }).status;
          if (attempt < 3 && (status === 429 || (status !== undefined && status >= 500))) {
            const delay = 1000 * 2 ** attempt;
            await new Promise((r) => setTimeout(r, delay));
            continue;
          }
          throw err;
        }
      }
      throw lastErr;
    } finally {
      this.release();
    }
  }

  /**
   * Send prompt, parse + zod-validate JSON. One retry with error feedback;
   * second failure throws LLMValidationError (orchestrator skips + warns).
   */
  async callForJSON<T>(prompt: string, schema: ZodType<T>, opts: LLMCallOptions): Promise<T> {
    let raw = await this.complete(prompt, opts);
    for (let attempt = 0; ; attempt++) {
      let parsed: unknown;
      let errMsg: string;
      try {
        parsed = JSON.parse(extractJSON(raw));
        const result = schema.safeParse(parsed);
        if (result.success) return result.data;
        errMsg = result.error.issues
          .slice(0, 10)
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; ");
      } catch (err) {
        errMsg = `JSON parse error: ${err instanceof Error ? err.message : String(err)}`;
      }
      if (attempt >= 1) throw new LLMValidationError(errMsg, raw);
      raw = await this.complete(
        `${prompt}\n\nYour previous response failed validation: ${errMsg}. Respond with ONLY corrected JSON.`,
        opts,
      );
    }
  }
}

/** Interface the orchestrator depends on, so tests can inject a mock. */
export interface LLMLike {
  callForJSON<T>(prompt: string, schema: ZodType<T>, opts: LLMCallOptions): Promise<T>;
  readonly model: string;
  readonly cost: CostTracker;
  readonly maxConcurrency: number;
}
