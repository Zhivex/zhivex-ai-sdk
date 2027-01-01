import { defineModelCatalogFragment } from "../fragment.js";

const claude56Limits = (source: string) => {
  const datum = { source, sourceType: "primary", verifiedAt: "2026-12-21" } as const;
  return {
    contextWindowTokens: 1_000_000,
    contextWindowType: "combined" as const,
    maxOutputTokens: 128_000,
    evidence: {
      contextWindowTokens: datum, contextWindowType: datum, maxOutputTokens: datum,
      inputCostPer1kTokens: datum, outputCostPer1kTokens: datum
    }
  };
};

export const anthropicCatalogFragment = defineModelCatalogFragment({
  provider: "anthropic",
  revision: "2026-12-21",
  verifiedAt: "2026-12-21",
  pricingEffectiveAt: "2026-12-21",
  sources: [
    "https://platform.claude.com/docs/en/models/opus-5-6/overview",
    "https://platform.claude.com/docs/en/models/sonnet-5-6/overview",
    "https://platform.claude.com/docs/en/models/fable-5-2/whats-new-fable-5-2",
    "https://platform.claude.com/docs/en/about-claude/pricing",
    "https://platform.claude.com/docs/en/models/haiku-5-5/overview",
    "https://platform.claude.com/docs/en/models/sonnet-5-5/overview",
    "https://platform.claude.com/docs/en/models/opus-5-5/overview",
    "https://platform.claude.com/docs/en/models/fable-5-1/overview",
    "catalog-release:2026-08-16"
  ],
  entries: [
    {
      provider: "anthropic",
      modelId: "claude-opus-5-6",
      modelType: "text",
      ...claude56Limits("https://platform.claude.com/docs/en/models/opus-5-6/overview"),
      inputCostPer1kTokens: 0.004,
      cachedInputCostPer1kTokens: 0.0002,
      cacheWriteCostPer1kTokens: 0.005,
      outputCostPer1kTokens: 0.02,
      recommendedFor: ["chat", "reasoning", "tools", "vision"]
    },
    {
      provider: "anthropic",
      modelId: "claude-sonnet-5-6",
      modelType: "text",
      ...claude56Limits("https://platform.claude.com/docs/en/models/sonnet-5-6/overview"),
      inputCostPer1kTokens: 0.002,
      cachedInputCostPer1kTokens: 0.0001,
      cacheWriteCostPer1kTokens: 0.0025,
      outputCostPer1kTokens: 0.01,
      recommendedFor: ["chat", "reasoning", "tools", "vision"]
    },
    {
      "provider": "anthropic",
      "modelId": "claude-fable-5-2",
      "modelType": "text",
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ],
      "inputCostPer1kTokens": 0.008,
      "cachedInputCostPer1kTokens": 0.0002,
      "cacheWriteCostPer1kTokens": 0.01,
      "outputCostPer1kTokens": 0.04,
      "contextWindowTokens": 1000000,
      "contextWindowType": "combined",
      "maxOutputTokens": 128000,
      "evidence": {
        "contextWindowType": {
          "source": "https://platform.claude.com/docs/en/build-with-claude/context-windows",
          "sourceType": "primary",
          "verifiedAt": "2026-11-11"
        },
        "contextWindowTokens": {
          "source": "https://platform.claude.com/docs/en/models/fable-5-2/whats-new-fable-5-2",
          "sourceType": "primary",
          "verifiedAt": "2026-11-11"
        },
        "maxOutputTokens": {
          "source": "https://platform.claude.com/docs/en/models/fable-5-2/whats-new-fable-5-2",
          "sourceType": "primary",
          "verifiedAt": "2026-11-11"
        },
        "inputCostPer1kTokens": {
          "source": "https://platform.claude.com/docs/en/models/fable-5-2/whats-new-fable-5-2",
          "sourceType": "primary",
          "verifiedAt": "2026-11-11"
        },
        "outputCostPer1kTokens": {
          "source": "https://platform.claude.com/docs/en/models/fable-5-2/whats-new-fable-5-2",
          "sourceType": "primary",
          "verifiedAt": "2026-11-11"
        }
      },
      "pricingTerms": {
        "source": "https://platform.claude.com/docs/en/models/fable-5-2/whats-new-fable-5-2",
        "verifiedAt": "2026-11-11",
        "notes": "Standard pricing; fast mode is $16 input/$80 output per million tokens. Mythos requires verified access."
      }
    },
    {
      "provider": "anthropic",
      "modelId": "claude-mythos-5-2",
      "modelType": "text",
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ],
      "inputCostPer1kTokens": 0.008,
      "cachedInputCostPer1kTokens": 0.0002,
      "cacheWriteCostPer1kTokens": 0.01,
      "outputCostPer1kTokens": 0.04,
      "contextWindowTokens": 1000000,
      "contextWindowType": "combined",
      "maxOutputTokens": 128000,
      "evidence": {
        "contextWindowType": {
          "source": "https://platform.claude.com/docs/en/build-with-claude/context-windows",
          "sourceType": "primary",
          "verifiedAt": "2026-11-11"
        },
        "contextWindowTokens": {
          "source": "https://platform.claude.com/docs/en/models/fable-5-2/whats-new-fable-5-2",
          "sourceType": "primary",
          "verifiedAt": "2026-11-11"
        },
        "maxOutputTokens": {
          "source": "https://platform.claude.com/docs/en/models/fable-5-2/whats-new-fable-5-2",
          "sourceType": "primary",
          "verifiedAt": "2026-11-11"
        },
        "inputCostPer1kTokens": {
          "source": "https://platform.claude.com/docs/en/models/fable-5-2/whats-new-fable-5-2",
          "sourceType": "primary",
          "verifiedAt": "2026-11-11"
        },
        "outputCostPer1kTokens": {
          "source": "https://platform.claude.com/docs/en/models/fable-5-2/whats-new-fable-5-2",
          "sourceType": "primary",
          "verifiedAt": "2026-11-11"
        }
      },
      "pricingTerms": {
        "source": "https://platform.claude.com/docs/en/models/fable-5-2/whats-new-fable-5-2",
        "verifiedAt": "2026-11-11",
        "notes": "Standard pricing; fast mode is $16 input/$80 output per million tokens. Mythos requires verified access."
      }
    },

    {
      provider: "anthropic",
      modelId: "claude-haiku-5-5",
      modelType: "text",
      inputCostPer1kTokens: 0.0001,
      cachedInputCostPer1kTokens: 0.00001,
      cacheWriteCostPer1kTokens: 0.000125,
      outputCostPer1kTokens: 0.0005,
      longContextPricing: {
        inputTokenThreshold: 100000,
        inputMultiplier: 5,
        outputMultiplier: 5
      },
      recommendedFor: ["chat", "reasoning", "speed", "tools", "vision"]
    },
    {
      provider: "anthropic",
      modelId: "claude-sonnet-5-5",
      modelType: "text",
      inputCostPer1kTokens: 0.002,
      cachedInputCostPer1kTokens: 0.0001,
      cacheWriteCostPer1kTokens: 0.0025,
      outputCostPer1kTokens: 0.01,
      recommendedFor: ["chat", "reasoning", "tools", "vision", "speed"]
    },
    {
      "provider": "anthropic",
      "modelId": "claude-opus-5-5",
      "modelType": "text",
      "inputCostPer1kTokens": 0.004,
      "cachedInputCostPer1kTokens": 0.0002,
      "cacheWriteCostPer1kTokens": 0.005,
      "outputCostPer1kTokens": 0.02,
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "anthropic",
      "modelId": "claude-fable-5-1",
      "modelType": "text",
      "inputCostPer1kTokens": 0.01,
      "cachedInputCostPer1kTokens": 0.00025,
      "cacheWriteCostPer1kTokens": 0.0125,
      "outputCostPer1kTokens": 0.05,
      "recommendedFor": [
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "anthropic",
      "modelId": "claude-mythos-5-1",
      "modelType": "text",
      "inputCostPer1kTokens": 0.01,
      "cachedInputCostPer1kTokens": 0.00025,
      "cacheWriteCostPer1kTokens": 0.0125,
      "outputCostPer1kTokens": 0.05
    },
    {
      "provider": "anthropic",
      "modelId": "claude-sonnet-5",
      "modelType": "text",
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "anthropic",
      "modelId": "claude-fable-5",
      "modelType": "text",
      "aliases": [
        "claude-mythos-class"
      ],
      "costPer1kTokens": 0.01,
      "recommendedFor": [
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "anthropic",
      "modelId": "claude-mythos-5",
      "modelType": "text",
      "costPer1kTokens": 0.01,
      "recommendedFor": [
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "anthropic",
      "modelId": "claude-opus-5",
      "modelType": "text",
      "inputCostPer1kTokens": 0.005,
      "cachedInputCostPer1kTokens": 0.0005,
      "cacheWriteCostPer1kTokens": 0.00625,
      "outputCostPer1kTokens": 0.025,
      "costPer1kTokens": 0.005,
      "recommendedFor": [
        "chat",
        "reasoning",
        "speed",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "anthropic",
      "modelId": "claude-opus-4-8",
      "modelType": "text",
      "aliases": [
        "claude-opus-4-7"
      ],
      "costPer1kTokens": 0.005,
      "recommendedFor": [
        "reasoning",
        "tools"
      ]
    },
    {
      "provider": "anthropic",
      "modelId": "claude-haiku-4-5-20251001",
      "modelType": "text",
      "aliases": [
        "claude-haiku-4-5"
      ],
      "costPer1kTokens": 0.001,
      "recommendedFor": [
        "chat",
        "reasoning",
        "speed",
        "vision"
      ]
    }
  ]
});
