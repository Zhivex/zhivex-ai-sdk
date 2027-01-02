import { defineModelCatalogFragment } from "../fragment.js";

const decemberSource = {
  source: "https://platform.minimax.io/docs/guides/text-generation",
  sourceType: "primary", verifiedAt: "2026-12-16"
} as const;

export const minimaxCatalogFragment = defineModelCatalogFragment({
  provider: "minimax",
  revision: "2026-12-16",
  verifiedAt: "2026-12-16",
  pricingEffectiveAt: "2026-12-16",
  sources: ["https://platform.minimax.io/docs/pricing/overview", "https://platform.minimax.io/docs/guides/text-generation"],
  entries: [
    { provider: "minimax", modelId: "MiniMax-M4", modelType: "text", contextWindowTokens: 1_000_000, contextWindowType: "combined",
      evidence: { contextWindowTokens: decemberSource, contextWindowType: decemberSource },
      inputCostPer1kTokens: 0.0008, cachedInputCostPer1kTokens: 0.00005, outputCostPer1kTokens: 0.0031,
      pricingTerms: { source: "https://platform.minimax.io/docs/pricing/overview", verifiedAt: "2026-12-16" },
      recommendedFor: ["chat", "tools", "reasoning", "vision"] },
    { provider: "minimax", modelId: "MiniMax-M4-Highspeed", modelType: "text", contextWindowTokens: 1_000_000, contextWindowType: "combined",
      evidence: { contextWindowTokens: decemberSource, contextWindowType: decemberSource },
      inputCostPer1kTokens: 0.0016, cachedInputCostPer1kTokens: 0.0001, outputCostPer1kTokens: 0.0062,
      pricingTerms: { source: "https://platform.minimax.io/docs/pricing/overview", verifiedAt: "2026-12-16" },
      recommendedFor: ["chat", "tools", "reasoning", "vision", "speed"] }
  ]
});
