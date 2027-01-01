import { createMiniMax } from "../../minimax/src/index.js";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  createProviderSupportDriftReport,
  createProviderSupportMatrix,
  renderProviderSupportMatrix,
  type ProviderSupportDriftExpectedMatrix,
  type ProviderSupportMatrixEntry
} from "../src/index.js";
import { createAnthropic } from "../../anthropic/src/index.js";
import { createAzureOpenAI } from "../../azure-openai/src/index.js";
import { createBedrock } from "../../bedrock/src/index.js";
import { createDeepSeek } from "../../deepseek/src/index.js";
import { createZAI } from "../../zai/src/index.js";
import { createGemini } from "../../gemini/src/index.js";
import { createKimi } from "../../kimi/src/index.js";
import { createMeta } from "../../meta/src/index.js";
import { createOllama } from "../../ollama/src/index.js";
import { createOpenAI } from "../../openai/src/index.js";
import { createOpenRouter } from "../../openrouter/src/index.js";
import { createQwen } from "../../qwen/src/index.js";
import { createVertex } from "../../vertex/src/index.js";
import { createXAI } from "../../xai/src/index.js";

const README_PATH = path.resolve(import.meta.dirname, "../../../docs/reference/PROVIDERS.md");
const MATRIX_START = "<!-- provider-matrix:start -->";
const MATRIX_END = "<!-- provider-matrix:end -->";

const normalizeMarkdownTable = (table: string) =>
  table
    .trim()
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");

const extractReadmeProviderMatrix = async () => {
  const readme = await readFile(README_PATH, "utf8");
  const start = readme.indexOf(MATRIX_START);
  const end = readme.indexOf(MATRIX_END);
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("Provider compatibility matrix markers are missing or out of order in docs/reference/PROVIDERS.md.");
  }

  return normalizeMarkdownTable(readme.slice(start + MATRIX_START.length, end));
};

const fetchMock = vi.fn();
const openai = createOpenAI({ apiKey: "test", fetch: fetchMock as typeof fetch });
const xai = createXAI({ apiKey: "test", fetch: fetchMock as typeof fetch });
const meta = createMeta({ apiKey: "test", fetch: fetchMock as typeof fetch });
const azure = createAzureOpenAI({
  apiKey: "test",
  endpoint: "https://example.openai.azure.com",
  fetch: fetchMock as typeof fetch
});
const anthropic = createAnthropic({ apiKey: "test", fetch: fetchMock as typeof fetch });
const gemini = createGemini({ apiKey: "test", fetch: fetchMock as typeof fetch });
const vertex = createVertex({ apiKey: "test", projectId: "test", location: "us-central1", fetch: fetchMock as typeof fetch });
const minimax = createMiniMax({ apiKey: "test", fetch: fetchMock as typeof fetch });
const openrouter = createOpenRouter({ apiKey: "test", fetch: fetchMock as typeof fetch });
const qwen = createQwen({ apiKey: "test", fetch: fetchMock as typeof fetch });
const kimi = createKimi({ apiKey: "test", fetch: fetchMock as typeof fetch });
const deepseek = createDeepSeek({ apiKey: "test", fetch: fetchMock as typeof fetch });
const zai = createZAI({ apiKey: "test", fetch: fetchMock as typeof fetch });
const bedrockConverse = createBedrock({ region: "us-east-1" });
const bedrockOpenAI = createBedrock({
  runtime: "openai",
  baseURL: "https://bedrock-mantle.us-east-1.amazonaws.com/openai/v1",
  apiKey: "test",
  fetch: fetchMock as typeof fetch
});
const ollama = createOllama({ fetch: fetchMock as typeof fetch });

const durableModels: Record<string, string> = {
  Gemini: "gemini-3.7-flash",
  DeepSeek: "deepseek-v4-flash",
  Qwen: "qwen3.7-plus"
};
const textModels: Record<string, string> = {
  OpenAI: "gpt-5.6-luna",
  Gemini: "gemini-3.7-flash",
  DeepSeek: "deepseek-v4-flash",
  Qwen: "qwen3.7-plus"
};
const textResult = (name: string) =>
  `[2026-12-20 ${durableModels[name] ? "text and durable passes" : "text pass"}](#provider-evidence-by-adapter) · ${textModels[name]}`;

const matrixEntries: ProviderSupportMatrixEntry[] = [
  {
    provider: "OpenAI",
    model: openai("gpt-4o-mini"),
    summary: {
      reasoningSummary: "`effort`",
      hostedToolSummary: "model-dependent Responses hosted tools including image generation, remote MCP, shell/apply patch harness",
      liveCertified: textResult("OpenAI")
    }
  },
  {
    provider: "xAI",
    model: xai("grok-4.5"),
    summary: {
      reasoningSummary: "Grok 5 Beta `low` / `medium` / `high` / `max`, Grok 4.7 / 4.6 / 4.5 `low` / `medium` / `high` / `xhigh`",
      hostedToolSummary: "Responses Web Search, X Search, code execution, Collections search, Files API, prompt caching"
    }
  },
  {
    provider: "Meta",
    model: meta("muse-spark-1.2"),
    summary: {
      reasoningSummary: "`effort`",
      hostedToolSummary: "Responses web search, tool search, Files API, prompt caching",
      liveCertified: "not certified"
    }
  },
  {
    provider: "Azure OpenAI",
    model: azure("gpt-4o-mini"),
    summary: {
      reasoningSummary: "`effort`",
      hostedToolSummary: "model-dependent Responses hosted tools, remote MCP, shell/apply patch harness"
    }
  },
  {
    provider: "Anthropic",
    model: anthropic("claude-opus-5"),
    summary: {
      structuredOutputSummary: "native",
      reasoningSummary: "Opus 5 `low` / `medium` / `high` / `xhigh` / `max`",
      hostedToolSummary: "native MCP, web search, code execution"
    }
  },
  {
    provider: "Gemini",
    model: gemini("gemini-3.5-flash"),
    summary: {
      structuredOutputSummary: "native",
      reasoningSummary: "model-dependent",
      hostedToolSummary: "native",
      liveCertified: textResult("Gemini")
    }
  },
  {
    provider: "Vertex",
    model: vertex("gemini-3.5-flash"),
    summary: {
      structuredOutputSummary: "native",
      reasoningSummary: "model-dependent",
      hostedToolSummary: "native",
      liveCertified: "2026-09-19 local only (expired)"
    }
  },
  {
    provider: "MiniMax",
    model: minimax("MiniMax-M4"),
    summary: { structuredOutputSummary: "prompted", reasoningSummary: "low to max", hostedToolSummary: "no" }
  },
  {
    provider: "OpenRouter",
    model: openrouter("openai/gpt-4o-mini"),
    summary: {
      structuredOutputSummary: "native",
      reasoningSummary: "`effort` + `budgetTokens`",
      hostedToolSummary: "server tools"
    }
  },
  {
    provider: "Qwen",
    model: qwen("qwen-plus"),
    summary: {
      structuredOutputSummary: "model- and endpoint-dependent",
      reasoningSummary: "Responses effort / Chat budget",
      hostedToolSummary: "Responses hosted tools; Cloud files, batch, multimodal embeddings, rerank, ASR, TTS, image, video, realtime",
      agentTierLabel: "Tier B text Responses and Omni 3.8 realtime / Tier C LiveTranslate",
      liveCertified: textResult("Qwen")
    }
  },
  {
    provider: "Kimi",
    model: kimi("kimi-k3"),
    summary: {
      structuredOutputSummary: "native",
      reasoningSummary: "K3 `max`; K2.x model-dependent",
      hostedToolSummary: "Formula tools via Chat Completions"
    }
  },
  {
    provider: "DeepSeek",
    model: deepseek("deepseek-v4-flash"),
    summary: {
      structuredOutputSummary: "JSON object",
      reasoningSummary: "`none` / `high` / `max`",
      hostedToolSummary: "no",
      liveCertified: textResult("DeepSeek")
    }
  },
  {
    provider: "Z.ai",
    model: zai("glm-5.3"),
    summary: {
      structuredOutputSummary: "JSON object + schema prompt",
      reasoningSummary: "5.3/5.3 Flash `low` / `high` / `max`; 5.2 mapped",
      hostedToolSummary: "no"
    }
  },
  {
    provider: "Bedrock",
    model: bedrockConverse("anthropic.claude-3-5-sonnet"),
    summary: {
      hostedToolSummary: "Converse baseline or Mantle/OpenAI-compatible Responses hosted tools and remote MCP",
      reasoningSummary: "endpoint-dependent",
      agentTierLabel: "Tier B Converse / Tier A OpenAI-compatible",
      liveCertified: "not recorded",
      notes: "README row combines Bedrock Converse and Bedrock OpenAI-compatible runtime.",
      // README documents Bedrock's two runtime modes in one row.
      // Converse is Tier B while the OpenAI-compatible runtime is Tier A.
      structuredOutputSummary: "native"
    }
  },
  {
    provider: "Ollama",
    model: ollama("llama3.2"),
    summary: {
      structuredOutputSummary: "native",
      hostedToolSummary: "no",
      reasoningSummary: "model-dependent"
    }
  }
];

const expectedDrift: ProviderSupportDriftExpectedMatrix = {
  entries: [
    { provider: "openai", agentTier: "tier-a", approvalReady: true, remoteMcp: true },
    { provider: "xai", agentTier: "tier-b", hostedTools: true, codeExecution: true, webSearch: true },
    { provider: "meta", agentTier: "tier-b", hostedTools: true, webSearch: true },
    { provider: "azure-openai", agentTier: "tier-a", approvalReady: true, remoteMcp: true },
    { provider: "anthropic", agentTier: "tier-b", hostedTools: true, codeExecution: true, webSearch: true },
    { provider: "gemini", agentTier: "tier-b", structuredOutput: true, embeddings: true, webSearch: true },
    { provider: "vertex", agentTier: "tier-b", structuredOutput: true, embeddings: true, webSearch: true },
    { provider: "qwen", agentTier: "tier-b", portableToolLoop: true, webSearch: true },
    { provider: "deepseek", agentTier: "tier-b", portableToolLoop: true, webSearch: false },
    { provider: "zai", agentTier: "tier-b", portableToolLoop: true, toolChoice: false, webSearch: false },
    { provider: "minimax", agentTier: "tier-c", portableToolLoop: true, toolChoice: false, webSearch: false },
    { provider: "openrouter", agentTier: "tier-c", portableToolLoop: true, hostedTools: true },
    { provider: "kimi", agentTier: "tier-c", portableToolLoop: true, embeddings: false },
    { provider: "ollama", agentTier: "tier-c", toolChoice: false, embeddings: true },
    { provider: "bedrock", modelId: "anthropic.claude-3-5-sonnet", agentTier: "tier-b" },
    { provider: "bedrock", modelId: "openai.gpt-oss-120b-1:0", agentTier: "tier-a", remoteMcp: true }
  ]
};

describe("provider parity documentation", () => {
  it("keeps the dated evidence separate from tier, package imports and standalone text", async () => {
    const docs = await readFile(README_PATH, "utf8");
    const snapshot = docs.split("## Provider evidence by adapter\n")[1]!.split("\n## ")[0]!;
    const rows = snapshot.split("\n").filter(line => line.startsWith("| ")).slice(2)
      .map(line => line.split("|").slice(1, -1).map(cell => cell.trim()));
    expect(rows.map(row => row[0])).toEqual(matrixEntries.map(entry => entry.provider));
    const agents = await readFile(path.resolve(import.meta.dirname, "../../../docs/maintainers/AGENT_LIVE_CERTIFICATION.md"), "utf8");
    const smoke = await readFile(path.resolve(import.meta.dirname, "../../../docs/maintainers/PROVIDER_SMOKE.md"), "utf8");
    for (const [name, version, offline, imported, text, source, installed] of rows) {
      expect([offline, imported]).toEqual(name === "MiniMax" ? ["Adapter tests", "No route row"] : ["Passed", "Passed"]);
      const textModel = textModels[name];
      expect(text).toBe(textModel ? `Passed · \`${textModel}\`` : "Not run");
      if (textModel) expect(smoke).toContain(`| ${name} | ${version} | \`${textModel}\` |`);
      const model = durableModels[name];
      expect([source, installed]).toEqual(model ? ["Passed", "Passed"] : ["Not run", "Not run"]);
      if (model) expect(agents).toContain(`| ${name} | ${version} | \`${model}\` |`);
    }
    for (const record of [snapshot, smoke]) {
      expect(record).toContain("/actions/runs/50630382965");
      expect(record).toContain("/commit/c86a77ede8dc28c573eae8ae5a24e72b697d79ae");
      expect(record).toContain("2026-12-27");
      expect(record).toContain("13:20:38.795");
    }
    for (const record of [snapshot, agents]) {
      expect(record).toContain("/actions/runs/50627067619");
      expect(record).toContain("/commit/41cba712b4d7807276faa1cbb3e15761c2d64bc5");
      expect(record).toContain("2026-12-27");
      expect(record).toContain("12:48:26.305");
    }
  });

  it("keeps the provider compatibility matrix aligned with runtime provider metadata", async () => {
    const rendered = [
      [
        "| OpenAI | yes | yes | yes | native | yes | no | no | no | no | `effort` | yes | model-dependent Responses hosted tools including image generation, remote MCP, shell/apply patch harness | Tier A | " + textResult("OpenAI") + " |",
        "| OpenAI | yes | yes | yes | native | yes | yes | yes | yes | yes | model-dependent; GPT-5.6 `max` / `pro` / context | yes | model-dependent Responses hosted tools including image generation, remote MCP, shell/apply patch harness | Tier A | " + textResult("OpenAI") + " |"
      ],
      [
        "| Azure OpenAI | yes | yes | yes | native | yes | no | no | no | no | `effort` | yes | model-dependent Responses hosted tools, remote MCP, shell/apply patch harness | Tier A | not recorded |",
        "| Azure OpenAI | yes | yes | yes | native | yes | yes | yes | yes | yes | `effort` | yes | model-dependent Responses hosted tools, remote MCP, shell/apply patch harness | Tier A | not recorded |"
      ],
      [
        "| Gemini | yes | yes | yes | native | yes | yes | no | no | no | model-dependent | yes | native | Tier B | " + textResult("Gemini") + " |",
        "| Gemini | yes | yes | yes | native | yes | yes | yes | yes | yes | model-dependent | yes | native | Tier B | " + textResult("Gemini") + " |"
      ],
      [
        "| Vertex | yes | yes | yes | native | yes | yes | no | no | no | model-dependent | yes | native | Tier B | 2026-09-19 local only (expired) |",
        "| Vertex | yes | yes | yes | native | yes | yes | yes | yes | no | model-dependent | yes | native | Tier B | 2026-09-19 local only (expired) |"
      ],
      [
        "| Qwen | yes | yes | yes | model- and endpoint-dependent | yes | no | no | no | no | Responses effort / Chat budget | yes | Responses hosted tools; Cloud files, batch, multimodal embeddings, rerank, ASR, TTS, image, video, realtime | Tier B text Responses and Omni 3.8 realtime / Tier C LiveTranslate | " + textResult("Qwen") + " |",
        "| Qwen | yes | yes | yes | model- and endpoint-dependent | yes | model-dependent | yes | yes | no | Responses effort / Chat budget | yes | Responses hosted tools; Cloud files, batch, multimodal embeddings, rerank, ASR, TTS, image, video, realtime | Tier B text Responses and Omni 3.8 realtime / Tier C LiveTranslate | " + textResult("Qwen") + " |"
      ],
      [
        "| Kimi | yes | yes | yes | native | no | no | no | no | no | K3 `max`; K2.x model-dependent | no | Formula tools via Chat Completions | Tier C | not recorded |",
        "| Kimi | yes | yes | yes | native | no | no | no | no | no | K3 `max`; K2.x model-dependent | Formula tool | Formula tools via Chat Completions | Tier C | not recorded |"
      ],
      [
        "| Bedrock | yes | yes | yes | native | no | no | no | no | no | endpoint-dependent | no | Converse baseline or Mantle/OpenAI-compatible Responses hosted tools and remote MCP | Tier B Converse / Tier A OpenAI-compatible | not recorded |",
        "| Bedrock | yes | yes | endpoint-dependent | native | no | no | no | no | no | endpoint-dependent | endpoint-dependent | Converse baseline or Mantle/OpenAI-compatible Responses hosted tools and remote MCP | Tier B Converse / Tier A OpenAI-compatible | not recorded |"
      ]
    ].reduce(
      (table, [from, to]) => table.replace(from, to),
      renderProviderSupportMatrix(createProviderSupportMatrix(matrixEntries))
    );

    expect(normalizeMarkdownTable(rendered)).toBe(await extractReadmeProviderMatrix());
  });

  it("keeps high-value provider tier and capability expectations drift-free", () => {
    const matrix = createProviderSupportMatrix([
      openai("gpt-4o-mini"),
      xai("grok-4.5"),
      meta("muse-spark-1.2"),
      azure("gpt-4o-mini"),
      anthropic("claude-opus-5"),
      gemini("gemini-3.5-flash"),
      vertex("gemini-3.5-flash"),
      qwen("qwen-plus"),
      deepseek("deepseek-v4-flash"),
      zai("glm-5.3"),
      minimax("MiniMax-M4"),
      openrouter("openai/gpt-4o-mini"),
      kimi("kimi-k3"),
      ollama("llama3.2"),
      bedrockConverse("anthropic.claude-3-5-sonnet"),
      bedrockOpenAI("openai.gpt-oss-120b-1:0")
    ]);

    expect(createProviderSupportDriftReport(matrix, expectedDrift)).toEqual({
      ok: true,
      missing: [],
      unexpected: [],
      changed: []
    });
  });
});
