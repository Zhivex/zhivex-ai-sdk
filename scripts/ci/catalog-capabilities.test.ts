import { describe, expect, it } from "vitest";
import type { LanguageModel, ModelCapabilities, ModelCatalogEntry, ModelCatalogRecommendation } from "../../packages/core/src/index.js";
import { defaultModelCatalog } from "../../packages/sdk/src/catalog.js";
import { createAnthropic } from "../../packages/anthropic/src/index.js";
import { createAzureOpenAI } from "../../packages/azure-openai/src/index.js";
import { createBedrock } from "../../packages/bedrock/src/index.js";
import { createDeepSeek } from "../../packages/deepseek/src/index.js";
import { createGemini } from "../../packages/gemini/src/index.js";
import { createKimi } from "../../packages/kimi/src/index.js";
import { createMeta } from "../../packages/meta/src/index.js";
import { createMiniMax } from "../../packages/minimax/src/index.js";
import { createOllama } from "../../packages/ollama/src/index.js";
import { createOpenAI } from "../../packages/openai/src/index.js";
import { createOpenRouter } from "../../packages/openrouter/src/index.js";
import { createQwen } from "../../packages/qwen/src/index.js";
import { createVertex } from "../../packages/vertex/src/index.js";
import { createXAI } from "../../packages/xai/src/index.js";
import { createZAI } from "../../packages/zai/src/index.js";
import { maintenanceProviders } from "./provider-registry";

const fetch = (async () => { throw new Error("The catalog capability check must not call the network."); }) as unknown as typeof globalThis.fetch;
const options = { apiKey: "test", fetch };

type Factory = (modelId: string) => Pick<LanguageModel, "capabilities">;
const adapters: Record<string, Factory> = {
  anthropic: createAnthropic(options),
  "azure-openai": createAzureOpenAI({ ...options, endpoint: "https://example.openai.azure.com" }),
  bedrock: createBedrock({ region: "us-east-1" }),
  deepseek: createDeepSeek(options),
  gemini: createGemini(options),
  kimi: createKimi(options),
  meta: createMeta(options),
  minimax: createMiniMax(options),
  ollama: createOllama({ fetch }),
  openai: createOpenAI(options),
  openrouter: createOpenRouter(options),
  qwen: createQwen(options),
  vertex: createVertex({ projectId: "catalog-check", accessToken: "test", location: "global", fetch }),
  xai: createXAI(options),
  zai: createZAI(options)
};

// `null` marks recommendations with no matching capability flag. Building the language model is enough.
const requiredCapability: Record<ModelCatalogRecommendation, "tools" | "reasoning" | "vision" | null> = {
  chat: null,
  speed: null,
  compaction: null,
  tools: "tools",
  reasoning: "reasoning",
  vision: "vision"
};

const findMismatches = (entries: readonly ModelCatalogEntry[], factories: Record<string, Factory>): string[] =>
  entries.filter(entry => entry.modelType === "text").flatMap(entry => {
    const id = `${entry.provider}/${entry.modelId}`;
    let capabilities: ModelCapabilities;
    try {
      capabilities = factories[entry.provider]!(entry.modelId).capabilities;
    } catch (error) {
      return [`${id}: adapter rejected a text model (${error instanceof Error ? error.message : String(error)})`];
    }
    return (entry.recommendedFor ?? []).flatMap(recommendation => {
      const capability = requiredCapability[recommendation];
      return capability && capabilities[capability] !== true
        ? [`${id}: recommended for "${recommendation}" but the adapter does not declare ${capability}`]
        : [];
    });
  });

describe("catalog and adapter capability coherence", () => {
  const entries = defaultModelCatalog.list();

  it("covers every registered provider", () => {
    expect(Object.keys(adapters).sort()).toEqual(maintenanceProviders.map(provider => provider.id).sort());
  });

  it("classifies every default catalog entry", () => {
    expect(entries.filter(entry => entry.modelType === undefined).map(entry => `${entry.provider}/${entry.modelId}`)).toEqual([]);
  });

  it.each(Object.keys(adapters))("%s adapters support the recommendations of their text models", provider => {
    const scoped = entries.filter(entry => entry.provider === provider);
    expect(scoped.some(entry => entry.modelType === "text")).toBe(true);
    expect(findMismatches(scoped, adapters)).toEqual([]);
  });

  it("reports unsupported recommendations on text models only", () => {
    const capabilities = { tools: false, reasoning: false, vision: true } as ModelCapabilities;
    const factories: Record<string, Factory> = {
      fixture: modelId => {
        if (modelId === "missing") throw new Error("unknown model");
        return { capabilities };
      }
    };
    expect(findMismatches([
      { provider: "fixture", modelId: "chat", modelType: "text", recommendedFor: ["chat", "speed", "vision", "tools", "reasoning"] },
      { provider: "fixture", modelId: "missing", modelType: "text" },
      { provider: "fixture", modelId: "missing", modelType: "image", recommendedFor: ["tools"] }
    ], factories)).toEqual([
      'fixture/chat: recommended for "tools" but the adapter does not declare tools',
      'fixture/chat: recommended for "reasoning" but the adapter does not declare reasoning',
      "fixture/missing: adapter rejected a text model (unknown model)"
    ]);
  });
});
