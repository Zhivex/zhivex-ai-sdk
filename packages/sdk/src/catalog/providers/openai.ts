import { defineModelCatalogFragment } from "../fragment.js";

export const openaiCatalogFragment = defineModelCatalogFragment({
  provider: "openai",
  revision: "2026-12-18",
  verifiedAt: "2026-12-18",
  pricingEffectiveAt: "2026-12-12",
  sources: [
    "https://developers.openai.com/api/docs/models/gpt-4o-mini",
    "https://developers.openai.com/api/docs/deprecations",
    "https://developers.openai.com/api/docs/guides/conversation-state",
    "https://developers.openai.com/api/docs/models/gpt-6-sol",
    "https://developers.openai.com/api/docs/models/gpt-6-luna",
    "https://developers.openai.com/api/docs/models/gpt-6-astra",
    "https://developers.openai.com/api/docs/models/gpt-6-cyber",
    "https://developers.openai.com/api/docs/guides/daybreak",
    "https://developers.openai.com/api/docs/models/gpt-6.1-sol",
    "https://developers.openai.com/api/docs/models/gpt-6.1-terra",
    "https://developers.openai.com/api/docs/models/gpt-6.3-astra",
    "https://developers.openai.com/api/docs/models/gpt-6.2-astra",
    "https://developers.openai.com/api/docs/models/gpt-6.2-sol",
    "https://developers.openai.com/api/docs/models/gpt-5.6-sol",
    "https://developers.openai.com/api/docs/pricing",
    "https://openai.com/index/introducing-gpt-6-1-terra",
    "https://developers.openai.com/api/docs/models/gpt-image-2.5-flare",
    "https://developers.openai.com/api/docs/models/gpt-image-2.5-sunburst",
    "https://developers.openai.com/api/docs/models/gpt-image-2.6-flare",
    "https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst",
    "https://developers.openai.com/api/docs/guides/image-generation",
    "https://developers.openai.com/api/docs/guides/image-prompting",
    "catalog-release:2026-08-16",
    "https://developers.openai.com/api/docs/guides/live",
    "https://developers.openai.com/api/docs/models/gpt-live-1.2"],
  entries: [
    {
      provider: "openai",
      modelId: "gpt-6.3-astra",
      modelType: "text",
      contextWindowTokens: 1_050_000,
      contextWindowType: "combined",
      maxInputTokens: 922_000,
      maxOutputTokens: 128_000,
      evidence: {
        contextWindowTokens: { source: "https://developers.openai.com/api/docs/models/gpt-6.3-astra", sourceType: "primary", verifiedAt: "2026-12-12" },
        contextWindowType: { source: "https://developers.openai.com/api/docs/models/gpt-6.3-astra", sourceType: "primary", verifiedAt: "2026-12-12" },
        maxInputTokens: { source: "https://developers.openai.com/api/docs/models/gpt-6.3-astra", sourceType: "primary", verifiedAt: "2026-12-12" },
        maxOutputTokens: { source: "https://developers.openai.com/api/docs/models/gpt-6.3-astra", sourceType: "primary", verifiedAt: "2026-12-12" },
        inputCostPer1kTokens: { source: "https://developers.openai.com/api/docs/pricing", sourceType: "primary", verifiedAt: "2026-12-12" },
        outputCostPer1kTokens: { source: "https://developers.openai.com/api/docs/pricing", sourceType: "primary", verifiedAt: "2026-12-12" }
      },
      inputCostPer1kTokens: 0.008,
      cachedInputCostPer1kTokens: 0.0004,
      cacheWriteCostPer1kTokens: 0.01,
      outputCostPer1kTokens: 0.04,
      longContextPricing: {
        inputTokenThreshold: 272_000,
        inputMultiplier: 2,
        outputMultiplier: 1.5
      },
      recommendedFor: ["chat", "reasoning", "tools", "vision"]
    },
    {
      provider: "openai",
      modelId: "gpt-6.2-astra",
      modelType: "text",
      contextWindowTokens: 1_050_000,
      contextWindowType: "combined",
      maxInputTokens: 922_000,
      maxOutputTokens: 128_000,
      evidence: {
        contextWindowTokens: { source: "https://developers.openai.com/api/docs/models/gpt-6.2-astra", sourceType: "primary", verifiedAt: "2026-11-17" },
        contextWindowType: { source: "https://developers.openai.com/api/docs/models/gpt-6.2-astra", sourceType: "primary", verifiedAt: "2026-11-17" },
        maxInputTokens: { source: "https://developers.openai.com/api/docs/models/gpt-6.2-astra", sourceType: "primary", verifiedAt: "2026-11-17" },
        maxOutputTokens: { source: "https://developers.openai.com/api/docs/models/gpt-6.2-astra", sourceType: "primary", verifiedAt: "2026-11-17" },
        inputCostPer1kTokens: { source: "https://developers.openai.com/api/docs/pricing", sourceType: "primary", verifiedAt: "2026-11-17" },
        outputCostPer1kTokens: { source: "https://developers.openai.com/api/docs/pricing", sourceType: "primary", verifiedAt: "2026-11-17" }
      },
      inputCostPer1kTokens: 0.008,
      cachedInputCostPer1kTokens: 0.0004,
      cacheWriteCostPer1kTokens: 0.01,
      outputCostPer1kTokens: 0.04,
      longContextPricing: {
        inputTokenThreshold: 272_000,
        inputMultiplier: 2,
        outputMultiplier: 1.5
      },
      recommendedFor: ["chat", "reasoning", "tools", "vision"]
    },
    {
      provider: "openai",
      modelId: "gpt-6.2-sol",
      modelType: "text",
      contextWindowTokens: 1_050_000,
      contextWindowType: "combined",
      maxInputTokens: 922_000,
      maxOutputTokens: 128_000,
      evidence: {
        contextWindowTokens: { source: "https://developers.openai.com/api/docs/models/gpt-6.2-sol", sourceType: "primary", verifiedAt: "2026-11-17" },
        contextWindowType: { source: "https://developers.openai.com/api/docs/models/gpt-6.2-sol", sourceType: "primary", verifiedAt: "2026-11-17" },
        maxInputTokens: { source: "https://developers.openai.com/api/docs/models/gpt-6.2-sol", sourceType: "primary", verifiedAt: "2026-11-17" },
        maxOutputTokens: { source: "https://developers.openai.com/api/docs/models/gpt-6.2-sol", sourceType: "primary", verifiedAt: "2026-11-17" },
        inputCostPer1kTokens: { source: "https://developers.openai.com/api/docs/pricing", sourceType: "primary", verifiedAt: "2026-11-17" },
        outputCostPer1kTokens: { source: "https://developers.openai.com/api/docs/pricing", sourceType: "primary", verifiedAt: "2026-11-17" }
      },
      inputCostPer1kTokens: 0.002,
      cachedInputCostPer1kTokens: 0.0001,
      cacheWriteCostPer1kTokens: 0.0025,
      outputCostPer1kTokens: 0.01,
      longContextPricing: {
        inputTokenThreshold: 272_000,
        inputMultiplier: 2,
        outputMultiplier: 1.5
      },
      recommendedFor: ["chat", "reasoning", "tools", "vision"]
    },
    {
      "provider": "openai",
      "modelId": "gpt-6.1-terra",
      "modelType": "text",
      "contextWindowTokens": 1050000,
      "contextWindowType": "combined",
      "maxInputTokens": 922000,
      "maxOutputTokens": 128000,
      "evidence": {
        "contextWindowTokens": { "source": "https://developers.openai.com/api/docs/models/gpt-6.1-terra", "sourceType": "primary", "verifiedAt": "2026-10-26" },
        "contextWindowType": { "source": "https://developers.openai.com/api/docs/models/gpt-6.1-terra", "sourceType": "primary", "verifiedAt": "2026-10-26" },
        "maxInputTokens": { "source": "https://developers.openai.com/api/docs/models/gpt-6.1-terra", "sourceType": "primary", "verifiedAt": "2026-10-26" },
        "maxOutputTokens": { "source": "https://developers.openai.com/api/docs/models/gpt-6.1-terra", "sourceType": "primary", "verifiedAt": "2026-10-26" },
        "inputCostPer1kTokens": { "source": "https://developers.openai.com/api/docs/pricing", "sourceType": "primary", "verifiedAt": "2026-10-26" },
        "outputCostPer1kTokens": { "source": "https://developers.openai.com/api/docs/pricing", "sourceType": "primary", "verifiedAt": "2026-10-26" }
      },
      "inputCostPer1kTokens": 0.001,
      "cachedInputCostPer1kTokens": 0.00005,
      "cacheWriteCostPer1kTokens": 0.00125,
      "outputCostPer1kTokens": 0.005,
      "longContextPricing": {
        "inputTokenThreshold": 272000,
        "inputMultiplier": 2,
        "outputMultiplier": 1.5
      },
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "openai",
      "modelId": "gpt-6.1-sol",
      "modelType": "text",
      "contextWindowTokens": 1050000,
      "contextWindowType": "combined",
      "maxInputTokens": 922000,
      "maxOutputTokens": 128000,
      "evidence": {
        "contextWindowTokens": { "source": "https://developers.openai.com/api/docs/models/gpt-6.1-sol", "sourceType": "primary", "verifiedAt": "2026-10-13" },
        "contextWindowType": { "source": "https://developers.openai.com/api/docs/models/gpt-6.1-sol", "sourceType": "primary", "verifiedAt": "2026-10-13" },
        "maxInputTokens": { "source": "https://developers.openai.com/api/docs/models/gpt-6.1-sol", "sourceType": "primary", "verifiedAt": "2026-10-13" },
        "maxOutputTokens": { "source": "https://developers.openai.com/api/docs/models/gpt-6.1-sol", "sourceType": "primary", "verifiedAt": "2026-10-13" }
      },
      "inputCostPer1kTokens": 0.002,
      "cachedInputCostPer1kTokens": 0.0001,
      "cacheWriteCostPer1kTokens": 0.0025,
      "outputCostPer1kTokens": 0.01,
      "longContextPricing": {
        "inputTokenThreshold": 272000,
        "inputMultiplier": 2,
        "outputMultiplier": 1.5
      },
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "openai",
      "modelId": "gpt-6-sol",
      "modelType": "text",
      "inputCostPer1kTokens": 0.002,
      "cachedInputCostPer1kTokens": 0.0002,
      "cacheWriteCostPer1kTokens": 0.0025,
      "outputCostPer1kTokens": 0.01,
      "longContextPricing": {
        "inputTokenThreshold": 272000,
        "inputMultiplier": 2,
        "outputMultiplier": 1.5
      },
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "openai",
      "modelId": "gpt-6-luna",
      "modelType": "text",
      "inputCostPer1kTokens": 0.0001,
      "cachedInputCostPer1kTokens": 1e-05,
      "cacheWriteCostPer1kTokens": 0.000125,
      "outputCostPer1kTokens": 0.0005,
      "longContextPricing": {
        "inputTokenThreshold": 272000,
        "inputMultiplier": 2,
        "outputMultiplier": 1.5
      },
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "openai",
      "modelId": "gpt-6-cyber",
      "modelType": "text",
      "contextWindowTokens": 1050000,
      "contextWindowType": "combined",
      "maxInputTokens": 922000,
      "maxOutputTokens": 128000,
      "evidence": {
        "contextWindowTokens": { "source": "https://developers.openai.com/api/docs/models/gpt-6-cyber", "sourceType": "primary", "verifiedAt": "2026-11-07" },
        "contextWindowType": { "source": "https://developers.openai.com/api/docs/models/gpt-6-cyber", "sourceType": "primary", "verifiedAt": "2026-11-07" },
        "maxInputTokens": { "source": "https://developers.openai.com/api/docs/models/gpt-6-cyber", "sourceType": "primary", "verifiedAt": "2026-11-07" },
        "maxOutputTokens": { "source": "https://developers.openai.com/api/docs/models/gpt-6-cyber", "sourceType": "primary", "verifiedAt": "2026-11-07" },
        "inputCostPer1kTokens": { "source": "https://developers.openai.com/api/docs/pricing", "sourceType": "primary", "verifiedAt": "2026-11-07" },
        "outputCostPer1kTokens": { "source": "https://developers.openai.com/api/docs/pricing", "sourceType": "primary", "verifiedAt": "2026-11-07" }
      },
      "inputCostPer1kTokens": 0.02,
      "cachedInputCostPer1kTokens": 0.002,
      "cacheWriteCostPer1kTokens": 0.025,
      "outputCostPer1kTokens": 0.1,
      "pricingTerms": {
        "source": "https://developers.openai.com/api/docs/pricing",
        "verifiedAt": "2026-11-07",
        "notes": "Short-context prices. cacheWriteCostPer1kTokens is the 30-minute write tier at $25 per 1M tokens. 12-hour writes are $50 per 1M tokens. Long-context prices are unpublished. Daybreak Red plus separate model approval is required."
      },
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "openai",
      "modelId": "gpt-live-1",
      "modelType": "realtime"
    },
    {
      "provider": "openai",
      "modelId": "gpt-live-1.1",
      "modelType": "realtime"
    },
    {
      "provider": "openai",
      "modelId": "gpt-live-1.2",
      "modelType": "realtime"
    },
    {
      "provider": "openai",
      "modelId": "gpt-6-astra",
      "modelType": "text",
      "inputCostPer1kTokens": 0.01,
      "cachedInputCostPer1kTokens": 0.001,
      "cacheWriteCostPer1kTokens": 0.0125,
      "outputCostPer1kTokens": 0.05,
      "longContextPricing": {
        "inputTokenThreshold": 272000,
        "inputMultiplier": 2,
        "outputMultiplier": 1.5
      },
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "openai",
      "modelId": "gpt-5.6-sol",
      "modelType": "text",
      pricingTerms: { source: "https://developers.openai.com/api/docs/models/gpt-5.6-sol", verifiedAt: "2026-12-03", notes: "Standard rates. Cache write rate is the 30-minute tier ($12.50 per million for 12 hours)." },
      "aliases": [
        "gpt-5.6"
      ],
      "inputCostPer1kTokens": 0.005,
      "cachedInputCostPer1kTokens": 0.0005,
      "cacheWriteCostPer1kTokens": 0.00625,
      "outputCostPer1kTokens": 0.03,
      "costPer1kTokens": 0.005,
      "longContextPricing": {
        "inputTokenThreshold": 272000,
        "inputMultiplier": 2,
        "outputMultiplier": 1.5
      },
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "openai",
      "modelId": "gpt-5.6-terra",
      "modelType": "text",
      "inputCostPer1kTokens": 0.002,
      "cachedInputCostPer1kTokens": 0.0002,
      "cacheWriteCostPer1kTokens": 0.0025,
      "outputCostPer1kTokens": 0.012,
      "costPer1kTokens": 0.002,
      "longContextPricing": {
        "inputTokenThreshold": 272000,
        "inputMultiplier": 2,
        "outputMultiplier": 1.5
      },
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "openai",
      "modelId": "gpt-5.6-luna",
      "modelType": "text",
      "inputCostPer1kTokens": 0.0002,
      "cachedInputCostPer1kTokens": 2e-05,
      "cacheWriteCostPer1kTokens": 0.00025,
      "outputCostPer1kTokens": 0.0012,
      "costPer1kTokens": 0.0002,
      "longContextPricing": {
        "inputTokenThreshold": 272000,
        "inputMultiplier": 2,
        "outputMultiplier": 1.5
      },
      "recommendedFor": [
        "chat",
        "reasoning",
        "speed",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "openai",
      "modelId": "gpt-5.5",
      "modelType": "text",
      "costPer1kTokens": 0.005,
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "openai",
      "modelId": "gpt-5.4",
      "modelType": "text",
      "costPer1kTokens": 0.0025,
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "openai",
      "modelId": "gpt-5.4-mini",
      "modelType": "text",
      "costPer1kTokens": 0.00075,
      "recommendedFor": [
        "chat",
        "tools",
        "speed",
        "vision"
      ]
    },
    {
      "provider": "openai",
      "modelId": "gpt-4o-mini",
      "modelType": "text",

      "contextWindowTokens": 128000,
      "contextWindowType": "combined",
      "maxOutputTokens": 16384,
      "inputCostPer1kTokens": 0.00015,
      "outputCostPer1kTokens": 0.0006,
      "compaction": {"status": "candidate"},
      "evidence": {"contextWindowTokens": {"source": "https://developers.openai.com/api/docs/models/gpt-4o-mini", "sourceType": "primary", "verifiedAt": "2026-09-24"}, "contextWindowType": {"source": "https://developers.openai.com/api/docs/guides/conversation-state", "sourceType": "primary", "verifiedAt": "2026-09-24"}, "maxOutputTokens": {"source": "https://developers.openai.com/api/docs/models/gpt-4o-mini", "sourceType": "primary", "verifiedAt": "2026-09-24"}, "inputCostPer1kTokens": {"source": "https://developers.openai.com/api/docs/models/gpt-4o-mini", "sourceType": "primary", "verifiedAt": "2026-09-24"}, "outputCostPer1kTokens": {"source": "https://developers.openai.com/api/docs/models/gpt-4o-mini", "sourceType": "primary", "verifiedAt": "2026-09-24"}},
      "costPer1kTokens": 0.0006,
      "lifecycle": {
        "deprecatedAt": "2026-10-14",
        "retiredAt": "2027-01-14",
        "source": "https://developers.openai.com/api/docs/deprecations"
      }
    },
    {
      "provider": "openai",
      "modelId": "gpt-image-2.6-flare",
      "modelType": "image",
      "pricingTerms": {
        "source": "https://developers.openai.com/api/docs/pricing",
        "verifiedAt": "2026-11-07",
        "notes": "Text input $5/MTok and cached text $1.25/MTok. Image input $8/MTok, cached image input $2/MTok, and image output $30/MTok. Those rates are not stored as one text-token price."
      },
      "recommendedFor": [
        "vision"
      ]
    },
    {
      "provider": "openai",
      "modelId": "gpt-image-2.6-sunburst",
      "modelType": "image",
      "pricingTerms": {
        "source": "https://developers.openai.com/api/docs/pricing",
        "verifiedAt": "2026-11-07",
        "notes": "Text input $5/MTok and cached text $1.25/MTok. Image input $8/MTok, cached image input $2/MTok, and image output $30/MTok. Those rates are not stored as one text-token price."
      },
      "recommendedFor": [
        "vision"
      ]
    },
    {
      "provider": "openai",
      "modelId": "gpt-image-2.5-flare",
      "modelType": "image",
      "aliases": [
        "gpt-image-2.5-flare-2026-09-08"
      ],
      "recommendedFor": [
        "vision"
      ]
    },
    {
      "provider": "openai",
      "modelId": "gpt-image-2.5-sunburst",
      "modelType": "image",
      "aliases": [
        "gpt-image-2.5-sunburst-2026-09-08"
      ],
      "recommendedFor": [
        "vision"
      ]
    },
    {
      "provider": "openai",
      "modelId": "gpt-image-2",
      "modelType": "image",
      "recommendedFor": [
        "vision"
      ]
    },
    {
      "provider": "openai",
      "modelId": "gpt-realtime-2.1",
      "modelType": "realtime",
      "recommendedFor": [
        "chat",
        "tools",
        "speed",
        "vision"
      ]
    },
    {
      "provider": "openai",
      "modelId": "gpt-realtime-2.1-mini",
      "modelType": "realtime",
      "recommendedFor": [
        "chat",
        "tools",
        "speed",
        "vision"
      ]
    }
  ]
});
