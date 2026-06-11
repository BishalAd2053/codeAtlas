// Generate fixtures/sample-app/.codeatlas/knowledge-graph.json with the mock LLM (dev helper).
import { runAnalyze } from "../packages/pipeline/src/orchestrator.js";
import { MockLLM } from "../packages/pipeline/src/llm/mock-client.js";

const root = new URL("../fixtures/sample-app", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
await runAnalyze({ root, full: true, yes: true, llm: new MockLLM() });
