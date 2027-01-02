import { defineModelCatalogFragment } from "../fragment.js";

const ergoLimits = { source: "https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0-coding-tools.html", sourceType: "primary", verifiedAt: "2026-12-03" } as const;
const ergoEvidence = {
  contextWindowTokens: ergoLimits, contextWindowType: ergoLimits, maxOutputTokens: ergoLimits
};

export const bedrockCatalogFragment = defineModelCatalogFragment({
  provider: "bedrock",
  revision: "2026-12-21",
  verifiedAt: "2026-12-21",
  sources: [
    "https://platform.claude.com/docs/en/models/opus-5-6/overview",
    "https://platform.claude.com/docs/en/models/sonnet-5-6/overview",
    "https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-zai-glm-5-4.html",
    "https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0.html",
    "https://platform.claude.com/docs/en/models/fable-5-2/whats-new-fable-5-2",
    "https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-haiku-5-5.html",
    "https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-sonnet-5-5.html",
    "https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-haiku-4-5.html",
    "https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-lite.html"
  ],
  entries: [
    { provider: "bedrock", modelId: "global.anthropic.claude-opus-5-6", modelType: "text", recommendedFor: ["chat", "reasoning", "tools", "vision"] },
    { provider: "bedrock", modelId: "global.anthropic.claude-sonnet-5-6", modelType: "text", recommendedFor: ["chat", "reasoning", "tools", "vision"] },
    { provider: "bedrock", modelId: "global.zai.glm-5.4", modelType: "text", inputCostPer1kTokens: 0.0014, outputCostPer1kTokens: 0.0044, cachedInputCostPer1kTokens: 0.00026, cacheWriteCostPer1kTokens: 0.00175, recommendedFor: ["chat", "tools", "reasoning", "vision"] },
    { provider: "bedrock", modelId: "us.zai.glm-5.4", modelType: "text", inputCostPer1kTokens: 0.00154, outputCostPer1kTokens: 0.00484, cachedInputCostPer1kTokens: 0.000286, cacheWriteCostPer1kTokens: 0.001925, recommendedFor: ["chat", "tools", "reasoning", "vision"] },
    {
      provider: "bedrock", modelId: "global.amazon.ergo-1.0", modelType: "text",
      contextWindowTokens: 1_048_568, contextWindowType: "combined", maxOutputTokens: 131_072,
      evidence: ergoEvidence,
      inputCostPer1kTokens: 0.001, cachedInputCostPer1kTokens: 0.00003, cacheWriteCostPer1kTokens: 0.00125,
      outputCostPer1kTokens: 0.003, recommendedFor: ["chat", "tools"],
      pricingTerms: { source: "https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0.html", verifiedAt: "2026-12-03",
        notes: "Global cross-region Standard rates. Cache writes refer to the 30-minute TTL." }
    },
    {
      provider: "bedrock", modelId: "us.amazon.ergo-1.0", modelType: "text",
      contextWindowTokens: 1_048_568, contextWindowType: "combined", maxOutputTokens: 131_072,
      evidence: ergoEvidence,
      inputCostPer1kTokens: 0.0011, cachedInputCostPer1kTokens: 0.000033, cacheWriteCostPer1kTokens: 0.001375,
      outputCostPer1kTokens: 0.0033, recommendedFor: ["chat", "tools"],
      pricingTerms: { source: "https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0.html", verifiedAt: "2026-12-03",
        notes: "US cross-region Standard rates. Cache writes refer to the 30-minute TTL." }
    },
    {
      "provider": "bedrock",
      "modelId": "global.anthropic.claude-fable-5-2",
      "modelType": "text",
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "bedrock",
      "modelId": "us.anthropic.claude-fable-5-2",
      "modelType": "text",
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "bedrock",
      "modelId": "global.anthropic.claude-mythos-5-2",
      "modelType": "text",
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "bedrock",
      "modelId": "us.anthropic.claude-mythos-5-2",
      "modelType": "text",
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },

    {
      provider: "bedrock",
      modelId: "anthropic.claude-haiku-5-5",
      modelType: "text",
      recommendedFor: ["chat", "reasoning", "speed", "tools", "vision"]
    },
    {
      provider: "bedrock",
      modelId: "anthropic.claude-sonnet-5-5",
      modelType: "text",
      recommendedFor: ["chat", "reasoning", "tools", "vision"]
    },
    {
      provider: "bedrock",
      modelId: "us.anthropic.claude-haiku-4-5-20251001-v1:0",
      modelType: "text",
      recommendedFor: ["chat", "reasoning", "speed", "tools", "vision"]
    },
    {
      provider: "bedrock",
      modelId: "amazon.nova-2-lite-v1:0",
      modelType: "text",
      recommendedFor: ["chat", "reasoning", "speed", "tools", "vision"]
    }
  ]
});
