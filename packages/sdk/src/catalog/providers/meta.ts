import { defineModelCatalogFragment } from "../fragment.js";

const decemberSource = {
  source: "https://dev.meta.ai/docs/muse-ember",
  sourceType: "primary", verifiedAt: "2026-12-16"
} as const;

export const metaCatalogFragment = defineModelCatalogFragment({
  provider: "meta",
  revision: "2026-12-16",
  verifiedAt: "2026-12-16",
  pricingEffectiveAt: "2026-11-04",
  sources: [
    "https://dev.meta.ai/help/policies-and-privacy/contributor-tier",
    "https://dev.meta.ai/docs/muse-ember",
    "https://dev.meta.ai/docs/muse-video",
    "https://dev.meta.ai/docs/muse-image",
    "https://dev.meta.ai/docs/models",
    "https://dev.meta.ai/docs/pricing-rate-limits",
    "https://dev.meta.ai/resources/blog/build-with-muse-wonder",
    "https://research.meta.ai/blog/introducing-muse-spark-1-3",
    "catalog-release:2026-08-16"],
  entries: [
    { provider: "meta", modelId: "muse-ember-1.1", modelType: "text", contextWindowTokens: 1_048_576, contextWindowType: "combined",
      maxOutputTokens: 524_288,
      evidence: { contextWindowTokens: decemberSource, contextWindowType: decemberSource, maxOutputTokens: decemberSource },
      inputCostPer1kTokens: 0.00007, cachedInputCostPer1kTokens: 0.000002, outputCostPer1kTokens: 0.00035,
      pricingTerms: { source: "https://dev.meta.ai/docs/pricing-rate-limits", verifiedAt: "2026-12-16" },
      recommendedFor: ["chat", "tools", "reasoning", "vision"] },
    { provider: "meta", modelId: "muse-ember-1.0", modelType: "text", contextWindowTokens: 1_048_576, contextWindowType: "combined",
      maxOutputTokens: 524_288,
      evidence: { contextWindowTokens: decemberSource, contextWindowType: decemberSource, maxOutputTokens: decemberSource },
      inputCostPer1kTokens: 0.0001, cachedInputCostPer1kTokens: 0.000004, outputCostPer1kTokens: 0.0005,
      pricingTerms: { source: "https://dev.meta.ai/docs/pricing-rate-limits", verifiedAt: "2026-12-16" },
      longContextPricing: { inputTokenThreshold: 200_000, inputMultiplier: 3, outputMultiplier: 3 },
      recommendedFor: ["chat", "tools", "reasoning", "vision"] },
    { provider: "meta", modelId: "muse-image-2.0", modelType: "image" },
    { provider: "meta", modelId: "muse-video-2.0", modelType: "video" },
    {
      "provider": "meta",
      "modelId": "muse-wonder-1.0",
      "modelType": "text",
      "inputCostPer1kTokens": 0.004,
      "cachedInputCostPer1kTokens": 0.0002,
      "outputCostPer1kTokens": 0.02,
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "meta",
      "modelId": "muse-spark-1.3",
      "modelType": "text",
      "inputCostPer1kTokens": 0.00125,
      "cachedInputCostPer1kTokens": 0.00015,
      "outputCostPer1kTokens": 0.00425,
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "meta",
      "modelId": "muse-spark-1.3-contributor",
      "modelType": "text",
      "inputCostPer1kTokens": 0.0001,
      "cachedInputCostPer1kTokens": 2e-06,
      "outputCostPer1kTokens": 0.0002,
      lifecycle: { retiredAt: "2026-12-16", source: "https://dev.meta.ai/help/policies-and-privacy/contributor-tier" }
    },
    {
      "provider": "meta",
      "modelId": "muse-spark-1.2",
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
      "provider": "meta",
      "modelId": "muse-spark-1.2-contributor",
      "modelType": "text",
      "inputCostPer1kTokens": 0.0001,
      "cachedInputCostPer1kTokens": 2e-06,
      "outputCostPer1kTokens": 0.0002,
      lifecycle: { retiredAt: "2026-12-16", source: "https://dev.meta.ai/help/policies-and-privacy/contributor-tier" }
    },
    {
      "provider": "meta",
      "modelId": "muse-spark-1.1",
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
    }
  ]
});
