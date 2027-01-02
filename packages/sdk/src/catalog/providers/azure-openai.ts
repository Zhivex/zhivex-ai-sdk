import { defineModelCatalogFragment } from "../fragment.js";

export const azureOpenaiCatalogFragment = defineModelCatalogFragment({
  provider: "azure-openai",
  revision: "2026-12-16",
  verifiedAt: "2026-12-16",
  pricingEffectiveAt: "2026-08-16",
  sources: [
    "https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/models-sold-directly-by-azure",
    "https://developers.openai.com/api/docs/deprecations",
    "https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirement-schedule",
    "catalog-release:2026-08-16"],
  entries: [
    { provider: "azure-openai", modelId: "gpt-6.2-astra", modelType: "text", recommendedFor: ["chat", "tools", "reasoning", "vision"] },
    {
      "provider": "azure-openai",
      "modelId": "gpt-6.1-terra",
      "modelType": "text",
      "contextWindowTokens": 1050000,
      "contextWindowType": "combined",
      "maxInputTokens": 922000,
      "maxOutputTokens": 128000,
      "evidence": {
        "contextWindowTokens": { "source": "https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/models-sold-directly-by-azure", "sourceType": "primary", "verifiedAt": "2026-10-26" },
        "contextWindowType": { "source": "https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/models-sold-directly-by-azure", "sourceType": "primary", "verifiedAt": "2026-10-26" },
        "maxInputTokens": { "source": "https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/models-sold-directly-by-azure", "sourceType": "primary", "verifiedAt": "2026-10-26" },
        "maxOutputTokens": { "source": "https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/models-sold-directly-by-azure", "sourceType": "primary", "verifiedAt": "2026-10-26" }
      },
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "azure-openai",
      "modelId": "gpt-6.1-sol",
      "modelType": "text",
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "azure-openai",
      "modelId": "gpt-6-sol",
      "modelType": "text",
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "azure-openai",
      "modelId": "gpt-6-luna",
      "modelType": "text",
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "azure-openai",
      "modelId": "gpt-6-astra",
      "modelType": "text",
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "azure-openai",
      "modelId": "gpt-5.4",
      "modelType": "text",
      "recommendedFor": ["chat", "reasoning", "tools", "vision"]
    },
    {
      "provider": "azure-openai",
      "modelId": "gpt-5.4-pro",
      "modelType": "text",
      "recommendedFor": ["chat", "reasoning", "tools", "vision"]
    },
    {
      "provider": "azure-openai",
      "modelId": "gpt-5.4-mini",
      "modelType": "text",
      "recommendedFor": ["chat", "reasoning", "tools", "vision"]
    },
    {
      "provider": "azure-openai",
      "modelId": "gpt-5.4-nano",
      "modelType": "text",
      "recommendedFor": ["chat", "reasoning", "speed", "tools", "vision"]
    },
    {
      "provider": "azure-openai",
      "modelId": "gpt-5",
      "modelType": "text",
      "recommendedFor": ["chat", "reasoning", "tools", "vision"]
    },
    {
      "provider": "azure-openai",
      "modelId": "gpt-5-mini",
      "modelType": "text",
      "recommendedFor": ["chat", "reasoning", "speed", "tools", "vision"]
    },
    {
      "provider": "azure-openai",
      "modelId": "gpt-5-nano",
      "modelType": "text",
      "recommendedFor": ["chat", "reasoning", "speed", "tools", "vision"]
    },
    {
      "provider": "azure-openai",
      "modelId": "text-embedding-3-small",
      "modelType": "embedding"
    },
    {
      "provider": "azure-openai",
      "modelId": "text-embedding-3-large",
      "modelType": "embedding"
    },
    {
      "provider": "azure-openai",
      "modelId": "gpt-4o-mini-tts",
      "modelType": "speech"
    },
    {
      "provider": "azure-openai",
      "modelId": "gpt-4o-mini-transcribe",
      "modelType": "transcription"
    },
    {
      "provider": "azure-openai",
      "modelId": "gpt-4o-mini",
      "modelType": "text",
      "costPer1kTokens": 0.0006,
      "lifecycle": {
        "deprecatedAt": "2026-10-14",
        "retiredAt": "2027-04-14",
        "source": "https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirement-schedule"
      }
    }
  ]
});
