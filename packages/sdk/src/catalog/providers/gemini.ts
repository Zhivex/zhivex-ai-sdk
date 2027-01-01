import { defineModelCatalogFragment } from "../fragment.js";

const heliumSource = {
  source: "https://aistudio.google.com/docs/models/gemini-helium",
  sourceType: "primary", verifiedAt: "2026-12-20"
} as const;

export const geminiCatalogFragment = defineModelCatalogFragment({
  provider: "gemini",
  revision: "2026-12-20",
  verifiedAt: "2026-12-20",
  pricingEffectiveAt: "2026-12-18",
  sources: [
    heliumSource.source,
    "https://aistudio.google.com/docs/pricing#gemini-helium",
    "https://aistudio.google.com/docs/changelog",
    "https://aistudio.google.com/docs/models/gemini-4-neon",
    "https://aistudio.google.com/docs/pricing#gemini-4-neon",
    "https://aistudio.google.com/docs/thinking",
    "https://aistudio.google.com/docs/pricing#gemini-4-hydrogen",
    "https://aistudio.google.com/docs/decisions-api",
    "https://aistudio.google.com/docs/models/gemini-4-carbon",
    "https://aistudio.google.com/docs/omni",
    "https://aistudio.google.com/docs/pricing",
    "https://ai.google.dev/gemini-api/docs/models",
    "https://ai.google.dev/gemini-api/docs/changelog",
    "https://ai.google.dev/gemini-api/docs/latest-model",
    "https://ai.google.dev/gemini-api/docs/pricing",
    "https://ai.google.dev/gemini-api/docs/deprecations"
  ],
  entries: [
    { provider: "gemini", modelId: "gemini-live-1", modelType: "realtime" },
    { provider: "gemini", modelId: "gemini-live-duplex-1", modelType: "realtime" },
    { provider: "gemini", modelId: "gemini-decision-2", modelType: "decision" },
    { provider: "gemini", modelId: "gemini-transcribe-1", modelType: "transcription" },
    { provider: "gemini", modelId: "gemini-transcribe-live-1", modelType: "realtime" },
    { provider: "gemini", modelId: "lyria-4", modelType: "music" },
    { provider: "gemini", modelId: "gemini-nano-banana-3", modelType: "image" },
    {
      provider: "gemini", modelId: "gemini-helium", modelType: "text",
      inputCostPer1kTokens: 0.0015, cachedInputCostPer1kTokens: 0.000075, outputCostPer1kTokens: 0.0075,
      contextWindowTokens: 1_048_576, contextWindowType: "combined", maxOutputTokens: 1_048_576,
      pricingTerms: {
        source: "https://aistudio.google.com/docs/pricing#gemini-helium",
        verifiedAt: "2026-12-20", notes: "Standard paid tier with implicit caching only."
      },
      evidence: {
        contextWindowTokens: heliumSource, contextWindowType: heliumSource,
        maxOutputTokens: { ...heliumSource, conditions: ["Each segment defaults to 65,536 tokens. Input, reasoning and output share the context window."] }
      },
      recommendedFor: ["chat", "reasoning", "speed", "vision", "tools"]
    },
    {
      provider: "gemini", modelId: "gemini-4-neon", modelType: "text",
      inputCostPer1kTokens: 0.003, cachedInputCostPer1kTokens: 0.00015, outputCostPer1kTokens: 0.015,
      contextWindowTokens: 1048576, contextWindowType: "combined", maxOutputTokens: 1048576,
      pricingTerms: { source: "https://aistudio.google.com/docs/pricing#gemini-4-neon", verifiedAt: "2026-11-18", notes: "Standard paid tier; implicit caching only." },
      evidence: {
        contextWindowTokens: { source: "https://aistudio.google.com/docs/models/gemini-4-neon", sourceType: "primary", verifiedAt: "2026-11-18" },
        contextWindowType: { source: "https://aistudio.google.com/docs/models/gemini-4-neon", sourceType: "primary", verifiedAt: "2026-11-18" },
        maxOutputTokens: { source: "https://aistudio.google.com/docs/models/gemini-4-neon", sourceType: "primary", verifiedAt: "2026-11-18", conditions: ["Default and per-segment limit is 65,536 tokens. Long decodes share the 1,048,576-token limit with input."] }
      },
      recommendedFor: ["chat", "reasoning", "speed", "vision", "tools"]
    },
    {
      provider: "gemini", modelId: "gemini-4-hydrogen", modelType: "text",
      inputCostPer1kTokens: 0.0015, cachedInputCostPer1kTokens: 0.000075,
      outputCostPer1kTokens: 0.0075,
      contextWindowTokens: 1048576, contextWindowType: "combined", maxOutputTokens: 65536,
      pricingTerms: { source: "https://aistudio.google.com/docs/pricing#gemini-4-hydrogen", verifiedAt: "2026-11-12", notes: "Standard paid tier; implicit caching only." },
      evidence: {
        contextWindowTokens: { source: "https://aistudio.google.com/docs/thinking", sourceType: "primary", verifiedAt: "2026-11-12" },
        contextWindowType: { source: "https://aistudio.google.com/docs/thinking", sourceType: "primary", verifiedAt: "2026-11-12" },
        maxOutputTokens: { source: "https://aistudio.google.com/docs/thinking", sourceType: "primary", verifiedAt: "2026-11-12", conditions: ["Single foreground segment; longer output requires background execution or client-side continuation within the shared context window."] }
      },
      recommendedFor: ["chat", "reasoning", "speed", "vision", "tools"]
    },
    {
      provider: "gemini", modelId: "gemini-decision-1", modelType: "decision",
      inputCostPer1kTokens: 0.0001, outputCostPer1kTokens: 0,
      contextWindowTokens: 262144, contextWindowType: "input",
      pricingTerms: { source: "https://aistudio.google.com/docs/pricing#gemini-decision", verifiedAt: "2026-11-11", notes: "Decisions endpoint only; shared input is billed once per request plus question tokens. No output tokens." },
      evidence: { contextWindowType: { source: "https://aistudio.google.com/docs/decisions-api", sourceType: "primary", verifiedAt: "2026-11-11" }, contextWindowTokens: { source: "https://aistudio.google.com/docs/decisions-api", sourceType: "primary", verifiedAt: "2026-11-11", conditions: ["Includes shared input and all questions; use decisionModel(), not languageModel()."] } }
    },
    { provider: "gemini", modelId: "gemini-omni-1.2-flash", modelType: "video", recommendedFor: ["vision", "speed"] },
    {
      provider: "gemini",
      modelId: "gemini-4-carbon",
      modelType: "text",
      pricingTerms: { source: "https://aistudio.google.com/docs/pricing#gemini-4-carbon", verifiedAt: "2026-12-03", notes: "Standard Gemini API paid tier since December 1." },
      inputCostPer1kTokens: 0.004,
      cachedInputCostPer1kTokens: 0.0002,
      outputCostPer1kTokens: 0.02,
      contextWindowTokens: 1048576,
      contextWindowType: "combined",
      maxOutputTokens: 65536,
      evidence: {
        contextWindowTokens: { source: "https://aistudio.google.com/docs/models/gemini-4-carbon", sourceType: "primary", verifiedAt: "2026-11-11" },
        contextWindowType: { source: "https://aistudio.google.com/docs/models/gemini-4-carbon", sourceType: "primary", verifiedAt: "2026-11-11" },
        maxOutputTokens: { source: "https://aistudio.google.com/docs/models/gemini-4-carbon", sourceType: "primary", verifiedAt: "2026-11-11", conditions: ["Default synchronous output; long decode requires background execution."] }
      },
      recommendedFor: ["chat", "reasoning", "vision", "tools"]
    },
    {
      provider: "gemini",
      modelId: "gemini-4-argon",
      modelType: "text",
      pricingTerms: { source: "https://aistudio.google.com/docs/pricing#gemini-4-argon", verifiedAt: "2026-12-03", notes: "Standard Gemini API paid tier since December 1. From December 15, the API ID routes to Gemini 4 Carbon at the same token rates." },
      lifecycle: { deprecatedAt: "2026-12-01", retiredAt: "2026-12-15", source: "https://aistudio.google.com/docs/deprecations#gemini-4-models" },
      inputCostPer1kTokens: 0.004,
      cachedInputCostPer1kTokens: 0.0002,
      outputCostPer1kTokens: 0.02,
      recommendedFor: ["chat", "reasoning", "vision", "tools"]
    },
    { provider: "gemini", modelId: "gemini-4-live", modelType: "realtime" },
    { provider: "gemini", modelId: "gemini-4-live-translate", modelType: "realtime" },
    { provider: "gemini", modelId: "gemini-3.8-live", modelType: "realtime" },
    { provider: "gemini", modelId: "gemini-3.8-live-extended-thinking", modelType: "realtime" },
    {
      "provider": "gemini",
      "modelId": "gemini-3.8-flash",
      "modelType": "text",
      inputCostPer1kTokens: 0.00075,
      cachedInputCostPer1kTokens: 0.000075,
      outputCostPer1kTokens: 0.00375,
      pricingTerms: { source: "https://aistudio.google.com/docs/pricing", verifiedAt: "2026-11-04", validThrough: "2026-12-31", notes: "From January 1, 2027: $1.50 input, $0.15 cached input, $7.50 output per million tokens. Future rates are not applied by this snapshot." },
      "recommendedFor": [
        "chat",
        "reasoning",
        "speed",
        "vision",
        "tools"
      ]
    },
    {
      "provider": "gemini",
      "modelId": "lyria-3.5",
      "modelType": "music"
    },
    {
      "provider": "gemini",
      "modelId": "gemini-nano-banana-2.1",
      "modelType": "image",
      "recommendedFor": [
        "vision",
        "speed"
      ]
    },
    {
      "provider": "gemini",
      "modelId": "gemini-3.8-flash-tts",
      "modelType": "speech",
      "recommendedFor": [
        "speed"
      ]
    },
    {
      "provider": "gemini",
      "modelId": "gemini-3.8-flash-lite-tts",
      "modelType": "speech",
      "recommendedFor": [
        "speed"
      ]
    },
    {
      "provider": "gemini",
      "modelId": "gemini-3.7-flash",
      "modelType": "text",
      "inputCostPer1kTokens": 0.0015,
      "cachedInputCostPer1kTokens": 0.00015,
      "outputCostPer1kTokens": 0.0075,
      "lifecycle": {
        "deprecatedAt": "2026-10-08",
        "source": "https://ai.google.dev/gemini-api/docs/changelog"
      }
    },
    {
      "provider": "gemini",
      "modelId": "gemini-3.6-flash",
      "modelType": "text",
      "inputCostPer1kTokens": 0.0015,
      "cachedInputCostPer1kTokens": 0.00015,
      "outputCostPer1kTokens": 0.0075,
      "recommendedFor": [
        "chat",
        "reasoning",
        "speed",
        "vision",
        "tools"
      ]
    },
    {
      "provider": "gemini",
      "modelId": "gemini-3.5-flash-lite",
      "modelType": "text",
      "inputCostPer1kTokens": 0.0003,
      "cachedInputCostPer1kTokens": 3e-05,
      "outputCostPer1kTokens": 0.0025,
      "recommendedFor": [
        "chat",
        "reasoning",
        "speed",
        "vision",
        "tools"
      ]
    },
    {
      "provider": "gemini",
      "modelId": "gemini-3.5-flash",
      "modelType": "text",
      "aliases": [
        "gemini-flash-latest"
      ],
      "inputCostPer1kTokens": 0.0015,
      "cachedInputCostPer1kTokens": 0.00015,
      "outputCostPer1kTokens": 0.009,
      "lifecycle": {
        "deprecatedAt": "2026-10-08",
        "source": "https://ai.google.dev/gemini-api/docs/changelog"
      }
    },
    {
      "provider": "gemini",
      "modelId": "gemini-3.1-pro-preview",
      "modelType": "text",
      "recommendedFor": [
        "chat",
        "reasoning",
        "vision",
        "tools"
      ]
    },
    {
      "provider": "gemini",
      "modelId": "gemini-3.1-pro-preview-customtools",
      "modelType": "text",
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools"
      ]
    },
    {
      "provider": "gemini",
      "modelId": "gemini-3-flash-preview",
      "modelType": "text",
      "recommendedFor": [
        "chat",
        "speed",
        "vision",
        "tools"
      ]
    },
    {
      "provider": "gemini",
      "modelId": "gemini-3.1-flash-lite",
      "modelType": "text",
      "lifecycle": {
        "retiredAt": "2027-05-07",
        "source": "https://ai.google.dev/gemini-api/docs/deprecations"
      }
    },
    {
      "provider": "gemini",
      "modelId": "gemini-3.1-flash-lite-image",
      "modelType": "image",
      "recommendedFor": [
        "vision",
        "speed"
      ]
    },
    {
      "provider": "gemini",
      "modelId": "gemini-3.1-flash-image",
      "modelType": "image",
      "lifecycle": {
        "deprecatedAt": "2026-10-06",
        "source": "https://ai.google.dev/gemini-api/docs/changelog"
      }
    },
    {
      "provider": "gemini",
      "modelId": "gemini-3-pro-image",
      "modelType": "image",
      "recommendedFor": [
        "vision",
        "reasoning"
      ]
    },
    {
      "provider": "gemini",
      "modelId": "gemini-2.5-flash-image",
      "modelType": "image",
      "lifecycle": {
        "retiredAt": "2027-03-15",
        "source": "https://ai.google.dev/gemini-api/docs/deprecations"
      }
    },
    {
      "provider": "gemini",
      "modelId": "gemini-3.1-flash-live-preview",
      "modelType": "realtime",
      "lifecycle": {
        "retiredAt": "2026-11-17",
        "source": "https://ai.google.dev/gemini-api/docs/deprecations"
      }
    },
    {
      "provider": "gemini",
      "modelId": "gemini-3.5-live-translate-preview",
      "modelType": "realtime",
      "recommendedFor": [
        "speed"
      ]
    },
    {
      "provider": "gemini",
      "modelId": "gemini-3.5-transcribe",
      "modelType": "transcription",
      "recommendedFor": [
        "speed"
      ]
    },
    {
      "provider": "gemini",
      "modelId": "gemini-3.5-transcribe-live",
      "modelType": "realtime",
      "recommendedFor": [
        "speed"
      ]
    },
    {
      "provider": "gemini",
      "modelId": "gemini-3.1-flash-tts-preview",
      "modelType": "speech",
      "lifecycle": {
        "retiredAt": "2026-12-18",
        "source": "https://ai.google.dev/gemini-api/docs/deprecations"
      }
    },
    {
      "provider": "gemini",
      "modelId": "gemini-embedding-2",
      "modelType": "embedding",
      "recommendedFor": [
        "vision"
      ]
    },
    {
      "provider": "gemini",
      "modelId": "gemini-robotics-er-1.6-preview",
      "modelType": "text",
      "lifecycle": {
        "retiredAt": "2026-08-31",
        "source": "https://ai.google.dev/gemini-api/docs/deprecations"
      }
    },
    {
      "provider": "gemini",
      "modelId": "veo-3.1-generate-preview",
      "modelType": "video",
      "lifecycle": {
        "retiredAt": "2026-10-22",
        "source": "https://ai.google.dev/gemini-api/docs/deprecations"
      }
    },
    {
      "provider": "gemini",
      "modelId": "veo-3.1-fast-generate-preview",
      "modelType": "video",
      "lifecycle": {
        "retiredAt": "2026-10-22",
        "source": "https://ai.google.dev/gemini-api/docs/deprecations"
      }
    },
    {
      "provider": "gemini",
      "modelId": "veo-3.1-lite-generate-preview",
      "modelType": "video",
      "lifecycle": {
        "retiredAt": "2026-10-22",
        "source": "https://ai.google.dev/gemini-api/docs/deprecations"
      }
    },
    {
      "provider": "gemini",
      "modelId": "gemini-omni-1.1-flash",
      "modelType": "video",
      lifecycle: { deprecatedAt: "2026-12-10", source: "https://aistudio.google.com/docs/changelog" }
    },
    {
      "provider": "gemini",
      "modelId": "gemini-omni-flash-preview",
      "modelType": "video",
      "lifecycle": {
        "deprecatedAt": "2026-09-30",
        "retiredAt": "2026-10-22",
        "source": "https://ai.google.dev/gemini-api/docs/deprecations"
      }
    },
    {
      "provider": "gemini",
      "modelId": "lyria-3-clip-preview",
      "modelType": "music"
    },
    {
      "provider": "gemini",
      "modelId": "lyria-3-pro-preview",
      "modelType": "music"
    },
    {
      "provider": "gemini",
      "modelId": "lyria-realtime-exp",
      "modelType": "music",
      lifecycle: { retiredAt: "2026-12-15", source: "https://aistudio.google.com/docs/deprecations" }
    }
  ]
});
