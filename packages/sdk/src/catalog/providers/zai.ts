import { defineModelCatalogFragment } from "../fragment.js";

export const zaiCatalogFragment = defineModelCatalogFragment({
  provider: "zai",
  revision: "2026-12-03",
  verifiedAt: "2026-12-03",
  pricingEffectiveAt: "2026-12-03",
  sources: [
    "https://docs.z.ai/guides/llm/glm-5.4",
    "https://docs.z.ai/guides/vlm/glm-5.3-flash",
    "https://docs.z.ai/guides/overview/pricing"
  ],
  entries: [
    {
      provider: "zai", modelId: "glm-5.4", modelType: "text",
      contextWindowTokens: 1_048_576, contextWindowType: "combined", maxOutputTokens: 131_072,
      evidence: {
        contextWindowTokens: { source: "https://docs.z.ai/guides/llm/glm-5.4", sourceType: "primary", verifiedAt: "2026-12-03" },
        contextWindowType: { source: "https://docs.z.ai/guides/llm/glm-5.4", sourceType: "primary", verifiedAt: "2026-12-03" },
        maxOutputTokens: { source: "https://docs.z.ai/guides/llm/glm-5.4", sourceType: "primary", verifiedAt: "2026-12-03" },
      },
      inputCostPer1kTokens: 0.0014, cachedInputCostPer1kTokens: 0.00026, outputCostPer1kTokens: 0.0044,
      pricingTerms: { source: "https://docs.z.ai/guides/overview/pricing", verifiedAt: "2026-12-03" },
      recommendedFor: ["chat", "tools", "reasoning", "vision"]
    },
    {
      provider: "zai", modelId: "glm-5.3-flashx-legal", modelType: "text",
      inputCostPer1kTokens: 0.00037, cachedInputCostPer1kTokens: 0.000075, outputCostPer1kTokens: 0.00125,
      recommendedFor: ["chat", "tools", "reasoning", "vision", "speed"]
    },
    {
      provider: "zai", modelId: "glm-5.3-flashx", modelType: "text",
      inputCostPer1kTokens: 0.00037, cachedInputCostPer1kTokens: 0.000075, outputCostPer1kTokens: 0.00125,
      recommendedFor: ["chat", "tools", "reasoning", "vision", "speed"]
    },
    {
      "provider": "zai",
      "modelId": "glm-5.3-flash",
      "modelType": "text",
      "inputCostPer1kTokens": 0.00015,
      "cachedInputCostPer1kTokens": 0.00003,
      "outputCostPer1kTokens": 0.0005,
      "costPer1kTokens": 0.00015,
      "recommendedFor": [
        "chat",
        "tools",
        "reasoning",
        "vision",
        "speed"
      ]
    },
    {
      "provider": "zai",
      "modelId": "glm-5.3",
      "modelType": "text",
      "inputCostPer1kTokens": 0.0014,
      "cachedInputCostPer1kTokens": 0.00026,
      "outputCostPer1kTokens": 0.0044,
      "recommendedFor": [
        "chat",
        "tools",
        "reasoning"
      ]
    },
    {
      "provider": "zai",
      "modelId": "glm-5.2",
      "modelType": "text",
      "inputCostPer1kTokens": 0.0014,
      "cachedInputCostPer1kTokens": 0.00026,
      "outputCostPer1kTokens": 0.0044,
      "costPer1kTokens": 0.0014,
      "recommendedFor": [
        "chat",
        "tools",
        "reasoning"
      ]
    }
  ]
});
