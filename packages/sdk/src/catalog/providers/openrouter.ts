import { defineModelCatalogFragment } from "../fragment.js";

const decemberSource = {
  source: "https://openrouter.ai/api/v1/models",
  sourceType: "primary", verifiedAt: "2026-12-16"
} as const;

const claude56Source = { ...decemberSource, verifiedAt: "2026-12-21" } as const;
const claude56Limits = {
  contextWindowTokens: 1_000_000,
  contextWindowType: "combined",
  maxOutputTokens: 128_000,
  evidence: {
    contextWindowTokens: claude56Source, contextWindowType: claude56Source, maxOutputTokens: claude56Source,
    inputCostPer1kTokens: claude56Source, outputCostPer1kTokens: claude56Source
  }
} as const;

export const openrouterCatalogFragment = defineModelCatalogFragment({
  provider: "openrouter",
  revision: "2026-12-21",
  verifiedAt: "2026-12-21",
  pricingEffectiveAt: "2026-12-21",
  sources: [
    "https://openrouter.ai/openai/gpt-6.1-terra",
    "https://openrouter.ai/api/v1/models",
    "https://openrouter.ai/meta/muse-spark-open",
    "https://research.meta.ai/blog/muse-spark-open",
    "https://dev.meta.ai/docs/muse-spark-open",
    "catalog-release:2026-08-16"
  ],
  entries: [
    {
      provider: "openrouter",
      modelId: "anthropic/claude-opus-5.6",
      modelType: "text",
      ...claude56Limits,
      inputCostPer1kTokens: 0.004,
      cachedInputCostPer1kTokens: 0.0002,
      cacheWriteCostPer1kTokens: 0.005,
      outputCostPer1kTokens: 0.02,
      recommendedFor: ["chat", "reasoning", "tools", "vision"]
    },
    {
      provider: "openrouter",
      modelId: "anthropic/claude-sonnet-5.6",
      modelType: "text",
      ...claude56Limits,
      inputCostPer1kTokens: 0.002,
      cachedInputCostPer1kTokens: 0.0001,
      cacheWriteCostPer1kTokens: 0.0025,
      outputCostPer1kTokens: 0.01,
      recommendedFor: ["chat", "reasoning", "tools", "vision"]
    },
    { provider: "openrouter", modelId: "openai/gpt-6.3-astra", modelType: "text",
      contextWindowTokens: 1050000, contextWindowType: "combined",
      evidence: { contextWindowTokens: decemberSource, contextWindowType: decemberSource, maxOutputTokens: decemberSource },
      maxOutputTokens: 128000,
      inputCostPer1kTokens: 0.008, outputCostPer1kTokens: 0.04,
      pricingTerms: { source: "https://openrouter.ai/api/v1/models", verifiedAt: "2026-12-16", notes: "Default endpoint snapshot. Provider selection may change the price." },
      longContextPricing: { inputTokenThreshold: 272_000, inputMultiplier: 2, outputMultiplier: 1.5 }, recommendedFor: ["chat", "tools", "reasoning", "vision"] },
    { provider: "openrouter", modelId: "minimax/minimax-m4", modelType: "text",
      contextWindowTokens: 1000000, contextWindowType: "combined",
      evidence: { contextWindowTokens: decemberSource, contextWindowType: decemberSource, maxOutputTokens: decemberSource },
      maxOutputTokens: 524288,
      inputCostPer1kTokens: 0.0008, outputCostPer1kTokens: 0.0031,
      pricingTerms: { source: "https://openrouter.ai/api/v1/models", verifiedAt: "2026-12-16", notes: "Default endpoint snapshot. Provider selection may change the price." }, recommendedFor: ["chat", "tools", "reasoning", "vision"] },
    { provider: "openrouter", modelId: "deepseek/deepseek-v4.1-flash-1214", modelType: "text",
      contextWindowTokens: 1048576, contextWindowType: "combined",
      evidence: { contextWindowTokens: decemberSource, contextWindowType: decemberSource, maxOutputTokens: decemberSource },
      maxOutputTokens: 131072,
      inputCostPer1kTokens: 0.000035, outputCostPer1kTokens: 0.00022,
      pricingTerms: { source: "https://openrouter.ai/api/v1/models", verifiedAt: "2026-12-16", notes: "Default endpoint snapshot. Provider selection may change the price." }, recommendedFor: ["chat", "tools", "reasoning", "vision"] },
    { provider: "openrouter", modelId: "meta/muse-ember-1.1", modelType: "text",
      contextWindowTokens: 1048576, contextWindowType: "combined",
      evidence: { contextWindowTokens: decemberSource, contextWindowType: decemberSource, maxOutputTokens: decemberSource },
      maxOutputTokens: 943718,
      inputCostPer1kTokens: 0.00007, outputCostPer1kTokens: 0.00035,
      pricingTerms: { source: "https://openrouter.ai/api/v1/models", verifiedAt: "2026-12-16", notes: "Default endpoint snapshot. Provider selection may change the price." }, recommendedFor: ["chat", "tools", "reasoning", "vision"] },
    { provider: "openrouter", modelId: "qwen/qwen4-35b-a3b", modelType: "text",
      contextWindowTokens: 1048576, contextWindowType: "combined",
      evidence: { contextWindowTokens: decemberSource, contextWindowType: decemberSource, maxOutputTokens: decemberSource },
      maxOutputTokens: 65536,
      inputCostPer1kTokens: 0.000024, outputCostPer1kTokens: 0.000144,
      pricingTerms: { source: "https://openrouter.ai/api/v1/models", verifiedAt: "2026-12-16", notes: "Default endpoint snapshot. Provider selection may change the price." }, recommendedFor: ["chat", "tools", "reasoning", "vision"] },
    { provider: "openrouter", modelId: "qwen/qwen3.8-flash-next", modelType: "text",
      contextWindowTokens: 262144, contextWindowType: "combined",
      evidence: { contextWindowTokens: decemberSource, contextWindowType: decemberSource, maxOutputTokens: decemberSource },
      maxOutputTokens: 32768,
      inputCostPer1kTokens: 0.00015, outputCostPer1kTokens: 0.0005,
      pricingTerms: { source: "https://openrouter.ai/api/v1/models", verifiedAt: "2026-12-16", notes: "Default endpoint snapshot. Provider selection may change the price." }, recommendedFor: ["chat", "tools", "reasoning", "vision"] },
    { provider: "openrouter", modelId: "google/gemini-nano-banana-3", modelType: "image" },
    { provider: "openrouter", modelId: "google/lyria-4", modelType: "music" },
    {
      provider: "openrouter", modelId: "z-ai/glm-5.4", modelType: "text",
      contextWindowTokens: 1_048_576, contextWindowType: "combined",
      evidence: {
        contextWindowTokens: { source: "https://openrouter.ai/api/v1/models/z-ai/glm-5.4/endpoints", sourceType: "primary", verifiedAt: "2026-12-03" },
        contextWindowType: { source: "https://openrouter.ai/api/v1/models/z-ai/glm-5.4/endpoints", sourceType: "primary", verifiedAt: "2026-12-03" },
      },
      inputCostPer1kTokens: 0.0014, cachedInputCostPer1kTokens: 0.00026, outputCostPer1kTokens: 0.0044,
      pricingTerms: {
        source: "https://openrouter.ai/api/v1/models/z-ai/glm-5.4/endpoints", verifiedAt: "2026-12-03",
        notes: "Z.ai endpoint rates; other OpenRouter routes can differ."
      },
      recommendedFor: ["chat", "reasoning", "tools", "vision"]
    },
    {
      provider: "openrouter", modelId: "stepfun/step-5", modelType: "text",
      contextWindowTokens: 1_000_000, contextWindowType: "combined", maxOutputTokens: 64_000,
      evidence: {
        contextWindowTokens: { source: "https://openrouter.ai/api/v1/models/stepfun/step-5/endpoints", sourceType: "primary", verifiedAt: "2026-12-03" },
        contextWindowType: { source: "https://openrouter.ai/api/v1/models/stepfun/step-5/endpoints", sourceType: "primary", verifiedAt: "2026-12-03" },
        maxOutputTokens: { source: "https://openrouter.ai/api/v1/models/stepfun/step-5/endpoints", sourceType: "primary", verifiedAt: "2026-12-03" },
      },
      inputCostPer1kTokens: 0.001, cachedInputCostPer1kTokens: 0.0001, outputCostPer1kTokens: 0.0027,
      pricingTerms: { source: "https://openrouter.ai/api/v1/models/stepfun/step-5/endpoints", verifiedAt: "2026-12-03" },
      recommendedFor: ["chat", "reasoning", "tools", "vision"]
    },
    {
      provider: "openrouter", modelId: "openai/gpt-6.2-sol", modelType: "text",
      contextWindowTokens: 1_050_000, contextWindowType: "combined", maxOutputTokens: 128_000,
      evidence: {
        contextWindowTokens: { source: "https://openrouter.ai/api/v1/models/openai/gpt-6.2-sol/endpoints", sourceType: "primary", verifiedAt: "2026-12-03" },
        contextWindowType: { source: "https://openrouter.ai/api/v1/models/openai/gpt-6.2-sol/endpoints", sourceType: "primary", verifiedAt: "2026-12-03" },
        maxOutputTokens: { source: "https://openrouter.ai/api/v1/models/openai/gpt-6.2-sol/endpoints", sourceType: "primary", verifiedAt: "2026-12-03" },
      },
      inputCostPer1kTokens: 0.002, cachedInputCostPer1kTokens: 0.0001, cacheWriteCostPer1kTokens: 0.0025,
      outputCostPer1kTokens: 0.01,
      longContextPricing: { inputTokenThreshold: 272_000, inputMultiplier: 2, outputMultiplier: 1.5 },
      pricingTerms: {
        source: "https://openrouter.ai/api/v1/models/openai/gpt-6.2-sol/endpoints", verifiedAt: "2026-12-03",
        notes: "Standard route rates; service-tier routing can cost more."
      },
      recommendedFor: ["chat", "reasoning", "tools", "vision"]
    },
    {
      "provider": "openrouter",
      "modelId": "openai/gpt-6.1-terra",
      "modelType": "text",
      "maxOutputTokens": 128000,
      "evidence": {
        "maxOutputTokens": { "source": "https://openrouter.ai/openai/gpt-6.1-terra", "sourceType": "primary", "verifiedAt": "2026-10-26" },
        "inputCostPer1kTokens": { "source": "https://openrouter.ai/openai/gpt-6.1-terra", "sourceType": "primary", "verifiedAt": "2026-10-26" },
        "outputCostPer1kTokens": { "source": "https://openrouter.ai/openai/gpt-6.1-terra", "sourceType": "primary", "verifiedAt": "2026-10-26" }
      },
      "inputCostPer1kTokens": 0.001,
      "cachedInputCostPer1kTokens": 0.00005,
      "cacheWriteCostPer1kTokens": 0.00125,
      "outputCostPer1kTokens": 0.005,
      "recommendedFor": ["chat", "reasoning", "tools", "vision"]
    },
    {
      "provider": "openrouter",
      "modelId": "openai/gpt-6.1-sol",
      "modelType": "text",
      "inputCostPer1kTokens": 0.002,
      "cachedInputCostPer1kTokens": 0.0001,
      "cacheWriteCostPer1kTokens": 0.0025,
      "outputCostPer1kTokens": 0.01,
      "longContextPricing": {
        "inputTokenThreshold": 272000,
        "inputMultiplier": 2,
        "outputMultiplier": 1.5
      },
      "recommendedFor": ["chat", "reasoning", "tools", "vision"]
    },
    {
      "provider": "openrouter",
      "modelId": "anthropic/claude-sonnet-5.5",
      "modelType": "text",
      "inputCostPer1kTokens": 0.002,
      "cachedInputCostPer1kTokens": 0.0001,
      "cacheWriteCostPer1kTokens": 0.0025,
      "outputCostPer1kTokens": 0.01,
      "recommendedFor": ["chat", "reasoning", "tools", "vision"]
    },
    {
      "provider": "openrouter",
      "modelId": "anthropic/claude-haiku-5.5",
      "modelType": "text",
      "inputCostPer1kTokens": 0.0001,
      "cachedInputCostPer1kTokens": 0.00001,
      "cacheWriteCostPer1kTokens": 0.000125,
      "outputCostPer1kTokens": 0.0005,
      "longContextPricing": {
        "inputTokenThreshold": 100000,
        "inputMultiplier": 5,
        "outputMultiplier": 5
      },
      "recommendedFor": ["chat", "reasoning", "speed", "tools", "vision"]
    },
    {
      "provider": "openrouter",
      "modelId": "x-ai/grok-4.7",
      "modelType": "text",
      "inputCostPer1kTokens": 0.002,
      "cachedInputCostPer1kTokens": 0.0005,
      "outputCostPer1kTokens": 0.006,
      "longContextPricing": {
        "inputTokenThreshold": 200000,
        "inputMultiplier": 2,
        "outputMultiplier": 2
      },
      "recommendedFor": ["chat", "reasoning", "tools", "vision"]
    },
    {
      "provider": "openrouter",
      "modelId": "meta/muse-wonder",
      "modelType": "text",
      "inputCostPer1kTokens": 0.004,
      "cachedInputCostPer1kTokens": 0.0002,
      "outputCostPer1kTokens": 0.02,
      "recommendedFor": ["chat", "reasoning", "tools", "vision"]
    },
    {
      "provider": "openrouter",
      "modelId": "google/gemini-3.8-flash",
      "modelType": "text",
      "inputCostPer1kTokens": 0.00075,
      "cachedInputCostPer1kTokens": 0.000075,
      "outputCostPer1kTokens": 0.00375,
      "recommendedFor": ["chat", "reasoning", "speed", "tools", "vision"]
    },
    {
      "provider": "openrouter",
      "modelId": "google/gemini-nano-banana-2.1",
      "modelType": "image",
      "recommendedFor": ["vision"]
    },
    {
      "provider": "openrouter",
      "modelId": "meta/muse-spark-1.2",
      "modelType": "text",
      "inputCostPer1kTokens": 0.00125,
      "cachedInputCostPer1kTokens": 0.00015,
      "outputCostPer1kTokens": 0.00425,
      "costPer1kTokens": 0.00125,
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "openrouter",
      "modelId": "meta/muse-spark-open",
      "modelType": "text",
      "inputCostPer1kTokens": 0.00125,
      "cachedInputCostPer1kTokens": 0.00015,
      "outputCostPer1kTokens": 0.00425,
      "costPer1kTokens": 0.00125,
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "openrouter",
      "modelId": "meta/muse-glimmer-30b",
      "modelType": "text",
      "inputCostPer1kTokens": 0.00035,
      "cachedInputCostPer1kTokens": 0.00004,
      "outputCostPer1kTokens": 0.0015,
      "costPer1kTokens": 0.00035,
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "openrouter",
      "modelId": "openai/gpt-4o-mini",
      "modelType": "text",
      "costPer1kTokens": 0.0007
    }
  ]
});
