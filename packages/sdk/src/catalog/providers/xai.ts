import type { ModelCatalogEntry, ModelCatalogRecommendation } from "@zhivex-ai/core";

import { defineModelCatalogFragment } from "../fragment.js";

const modelsSource = "https://docs.x.ai/docs/models";
const grok5Guide = "https://docs.grok.com/developers/grok-5-beta";
const verifiedAt = "2027-01-01";

const modelEvidence = (source: string, verifiedAt: string) => {
  const datum = { source, sourceType: "primary" as const, verifiedAt };
  return {
    contextWindowTokens: datum,
    contextWindowType: datum,
    inputCostPer1kTokens: datum,
    outputCostPer1kTokens: datum,
    longContextPricing: datum
  };
};

const priceEvidence = modelEvidence(modelsSource, "2026-10-14");

/** Docs publish USD per 1M tokens. Catalog rates are USD per 1k tokens. */
const per1k = (perMillion: number) => perMillion / 1000;

const textModel = (entry: {
  modelId: string;
  perMillion: { input: number; cachedInput: number; output: number };
  contextWindowTokens: number;
  recommendedFor?: ModelCatalogRecommendation[];
  longContextStartsAt?: number;
  evidence?: ModelCatalogEntry["evidence"];
}): ModelCatalogEntry => {
  const { modelId, perMillion, contextWindowTokens, recommendedFor } = entry;
  return {
    provider: "xai",
    modelId,
    modelType: "text",
    contextWindowTokens,
    contextWindowType: "combined",
    inputCostPer1kTokens: per1k(perMillion.input),
    cachedInputCostPer1kTokens: per1k(perMillion.cachedInput),
    outputCostPer1kTokens: per1k(perMillion.output),
    costPer1kTokens: per1k(perMillion.input),
    // Keep an exclusive threshold for older core releases. The higher rate
    // applies to every token as soon as the prompt reaches the tier.
    longContextPricing: {
      inputTokenThreshold: (entry.longContextStartsAt ?? 200_000) - 1,
      inputMultiplier: 2,
      outputMultiplier: 2
    },
    ...(recommendedFor ? { recommendedFor } : {}),
    evidence: entry.evidence ?? priceEvidence
  };
};

const agentic: ModelCatalogRecommendation[] = ["chat", "reasoning", "tools", "vision"];

const imageQualityRetirement = "https://docs.x.ai/developers/migration/imagine-image-quality-nov-2";

export const xaiCatalogFragment = defineModelCatalogFragment({
  provider: "xai",
  revision: verifiedAt,
  verifiedAt,
  pricingEffectiveAt: "2026-12-31",
  sources: [
    modelsSource,
    grok5Guide,
    "https://docs.grok.com/developers/pricing",
    "https://docs.x.ai/developers/grok-4-7",
    "https://docs.x.ai/developers/pricing",
    "https://docs.x.ai/developers/model-capabilities/text/reasoning",
    "https://docs.x.ai/developers/model-capabilities/images/generation",
    "https://docs.x.ai/developers/release-notes",
    "https://docs.x.ai/developers/migration/imagine-image-quality-nov-2"
  ],
  entries: [
    // Promotional beta rates. The 128k output default is configurable, not a hard limit.
    textModel({
      modelId: "grok-5-beta",
      perMillion: { input: 1, cachedInput: 0.1, output: 3 },
      contextWindowTokens: 576_000,
      longContextStartsAt: 256_000,
      // Restricted to selected teams, so omit general recommendations.
      evidence: modelEvidence(grok5Guide, verifiedAt)
    }),
    textModel({ modelId: "grok-4.7", perMillion: { input: 2, cachedInput: 0.5, output: 6 }, contextWindowTokens: 500_000, recommendedFor: agentic }),
    textModel({ modelId: "grok-4.6", perMillion: { input: 2, cachedInput: 0.5, output: 6 }, contextWindowTokens: 500_000, recommendedFor: agentic }),
    textModel({ modelId: "grok-4.5", perMillion: { input: 2, cachedInput: 0.3, output: 6 }, contextWindowTokens: 500_000, recommendedFor: agentic }),
    textModel({ modelId: "grok-4.3", perMillion: { input: 1.25, cachedInput: 0.2, output: 2.5 }, contextWindowTokens: 1_000_000, recommendedFor: agentic }),
    textModel({ modelId: "grok-4.20-0309-reasoning", perMillion: { input: 1.25, cachedInput: 0.2, output: 2.5 }, contextWindowTokens: 1_000_000, recommendedFor: agentic }),
    textModel({
      modelId: "grok-4.20-0309-non-reasoning",
      perMillion: { input: 1.25, cachedInput: 0.2, output: 2.5 },
      contextWindowTokens: 1_000_000,
      recommendedFor: ["chat", "tools", "vision"]
    }),
    {
      provider: "xai", modelId: "grok-build-0.1", modelType: "text", contextWindowTokens: 256_000, contextWindowType: "combined",
      evidence: { contextWindowTokens: priceEvidence.contextWindowTokens, contextWindowType: priceEvidence.contextWindowType },
      inputCostPer1kTokens: 0.001, cachedInputCostPer1kTokens: 0.0002, outputCostPer1kTokens: 0.002,
      lifecycle: { retiredAt: "2026-11-19", source: "https://docs.x.ai/developers/release-notes" }
    },
    textModel({ modelId: "grok-4.20-multi-agent-0309", perMillion: { input: 1.25, cachedInput: 0.2, output: 2.5 }, contextWindowTokens: 1_000_000, recommendedFor: agentic }),
    {
      provider: "xai",
      modelId: "grok-imagine-image-2.0",
      modelType: "image",
      recommendedFor: ["vision"]
    },
    {
      provider: "xai",
      modelId: "grok-imagine-image-quality",
      modelType: "image",
      lifecycle: {
        deprecatedAt: "2026-09-02",
        retiredAt: "2026-11-02",
        source: imageQualityRetirement
      }
    }
  ]
});
