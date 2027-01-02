import { defineModelCatalogFragment } from "../fragment.js";

export const ollamaCatalogFragment = defineModelCatalogFragment({
  provider: "ollama",
  revision: "2026-12-16",
  verifiedAt: "2026-12-16",
  pricingEffectiveAt: "2026-10-16",
  sources: [
    "https://ollama.com/library/deepseek-v4.1-flash",
    "https://ollama.com/library/qwen4",
    "https://ollama.com/library/qwen3.8",
    "https://ollama.com/library/muse-spark-open",
    "https://research.meta.ai/blog/muse-spark-open",
    "catalog-release:2026-08-16"],
  entries: [
    { provider: "ollama", modelId: "qwen4", modelType: "text", aliases: ["qwen4:35b-a3b"], recommendedFor: ["chat", "tools", "reasoning", "vision"] },
    { provider: "ollama", modelId: "deepseek-v4.1-flash:cloud", modelType: "text", aliases: ["deepseek-v4.1-flash:1214-cloud"], recommendedFor: ["chat", "tools", "reasoning", "vision"] },
    {
      "provider": "ollama",
      "modelId": "qwen3.8",
      "modelType": "text",
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "ollama",
      "modelId": "gemma4",
      "modelType": "text",
      "costPer1kTokens": 0,
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "ollama",
      "modelId": "qwen3.5",
      "modelType": "text",
      "costPer1kTokens": 0,
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "ollama",
      "modelId": "qwen3",
      "modelType": "text",
      "costPer1kTokens": 0,
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools"
      ]
    },
    {
      "provider": "ollama",
      "modelId": "gpt-oss",
      "modelType": "text",
      "costPer1kTokens": 0,
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools"
      ]
    },
    {
      "provider": "ollama",
      "modelId": "muse-glimmer:30b",
      "modelType": "text",
      "costPer1kTokens": 0,
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "ollama",
      "modelId": "muse-glimmer:30b-mlx",
      "modelType": "text",
      "costPer1kTokens": 0,
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "ollama",
      "modelId": "muse-spark-open",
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
      "provider": "ollama",
      "modelId": "embeddinggemma",
      "modelType": "embedding",
      "costPer1kTokens": 0
    },
    {
      "provider": "ollama",
      "modelId": "llama3.2",
      "modelType": "text",
      "costPer1kTokens": 0,
      "recommendedFor": [
        "chat",
        "speed"
      ]
    }
  ]
});
