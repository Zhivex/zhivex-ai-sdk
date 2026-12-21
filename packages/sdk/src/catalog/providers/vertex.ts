import { defineModelCatalogFragment } from "../fragment.js";

const heliumSource = {
  source: "https://docs.cloud.google.com/gemini/platform/models/guides/gemini-helium",
  sourceType: "primary", verifiedAt: "2026-12-20"
} as const;

export const vertexCatalogFragment = defineModelCatalogFragment({
  provider: "vertex",
  revision: "2026-12-21",
  verifiedAt: "2026-12-21",
  pricingEffectiveAt: "2026-12-18",
  sources: [
    "https://platform.claude.com/docs/en/models/opus-5-6/overview",
    "https://platform.claude.com/docs/en/models/sonnet-5-6/overview",
    heliumSource.source,
    "https://docs.cloud.google.com/gemini/platform/models/model-versions",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/guides/gemini-4-neon",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/guides/gemini-4-hydrogen",
    "https://cloud.google.com/model-garden/pricing",
    "https://platform.claude.com/docs/en/models/fable-5-2/whats-new-fable-5-2",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/partner-models/claude/sonnet-5-5",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/3-5-transcribe",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/vto/virtual-try-on-001",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/reference/models/multimodal-embeddings-api",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deprecations/partner-models",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/video/generate-videos-from-text",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/maas/use-open-models",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/maas/zaiorg/glm-52",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/maas/google/gemma-4-26b-a4b-it",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/maas/openai/gpt-oss-120b",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/partner-models/llama/llama4-maverick",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/partner-models/llama/llama4-scout",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/partner-models/grok",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deprecations/open-models",
    "https://docs.mistral.ai/inference/deployment/cloud-deployments/vertex",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/reference/models/interactions-api",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/partner-models/claude/use-claude",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/4-argon",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/3-8-flash",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/3-7-flash",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/guides/gemini-3-7-flash",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/release-notes",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/model-versions",
    "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/maas/deepseek/deepseek-v41-flash"
  ],
  entries: [
    { provider: "vertex", modelId: "gemini-4-carbon", recommendedFor: ["chat", "tools", "reasoning", "vision"] },
    { provider: "vertex", modelId: "gemini-nano-banana-3" },
    {
      provider: "vertex", modelId: "gemini-helium",
      inputCostPer1kTokens: 0.0015, cachedInputCostPer1kTokens: 0.000075, outputCostPer1kTokens: 0.0075,
      contextWindowTokens: 1_048_576, contextWindowType: "combined", maxOutputTokens: 1_048_576,
      pricingTerms: {
        source: "https://cloud.google.com/model-garden/pricing",
        verifiedAt: "2026-12-20", notes: "Standard global rates. In us, $1.65 input, $0.0825 cached input and $8.25 output per million tokens."
      },
      evidence: {
        contextWindowTokens: heliumSource, contextWindowType: heliumSource,
        maxOutputTokens: { ...heliumSource, conditions: ["Each segment defaults to 65,536 tokens. Input, reasoning and output share the context window."] }
      },
      recommendedFor: ["chat", "reasoning", "speed", "vision", "tools"]
    },
    {
      provider: "vertex", modelId: "gemini-4-neon",
      inputCostPer1kTokens: 0.003, cachedInputCostPer1kTokens: 0.00015, outputCostPer1kTokens: 0.015,
      contextWindowTokens: 1048576, contextWindowType: "combined", maxOutputTokens: 1048576,
      pricingTerms: { source: "https://cloud.google.com/model-garden/pricing", verifiedAt: "2026-11-18", notes: "Standard global endpoint rates. Non-global: $3.30 input, $0.165 cached input, $16.50 output per million tokens." },
      evidence: {
        contextWindowTokens: { source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/guides/gemini-4-neon", sourceType: "primary", verifiedAt: "2026-11-18" },
        contextWindowType: { source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/guides/gemini-4-neon", sourceType: "primary", verifiedAt: "2026-11-18" },
        maxOutputTokens: { source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/guides/gemini-4-neon", sourceType: "primary", verifiedAt: "2026-11-18", conditions: ["Default and per-segment limit is 65,536 tokens. Long decodes share the 1,048,576-token limit with input."] }
      },
      recommendedFor: ["chat", "reasoning", "speed", "vision", "tools"]
    },
    {
      provider: "vertex", modelId: "gemini-4-hydrogen",
      inputCostPer1kTokens: 0.0015, cachedInputCostPer1kTokens: 0.000075,
      outputCostPer1kTokens: 0.0075,
      contextWindowTokens: 1048576, contextWindowType: "combined", maxOutputTokens: 65536,
      pricingTerms: { source: "https://cloud.google.com/model-garden/pricing", verifiedAt: "2026-11-12", notes: "Standard global endpoint rates. Non-global: $1.65 input, $0.0825 cached input, $8.25 output per million tokens. Future cache-write charges from January 12, 2027 are not applied." },
      evidence: {
        contextWindowTokens: { source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/guides/gemini-4-hydrogen", sourceType: "primary", verifiedAt: "2026-11-12" },
        contextWindowType: { source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/guides/gemini-4-hydrogen", sourceType: "primary", verifiedAt: "2026-11-12" },
        maxOutputTokens: { source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/guides/gemini-4-hydrogen", sourceType: "primary", verifiedAt: "2026-11-12", conditions: ["Single foreground segment; longer output requires background execution or client-side continuation within the shared context window."] }
      },
      recommendedFor: ["chat", "reasoning", "speed", "vision", "tools"]
    },
    {
      "provider": "vertex",
      "modelId": "claude-fable-5-2",
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "vertex",
      "modelId": "claude-mythos-5-2",
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },

    { provider: "vertex", modelId: "gemini-3.5-transcribe-live-preview" },
    { provider: "vertex", modelId: "gemini-3.5-transcribe-preview" },
    { provider: "vertex", modelId: "virtual-try-on-001" },
    { provider: "vertex", modelId: "multimodalembedding@001", lifecycle: { retiredAt: "2027-04-01", source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/model-versions" } },
    ...["jamba-1.5-mini", "jamba-1.5-large"].map((modelId) => ({ provider: "vertex", modelId: `ai21/${modelId}`, lifecycle: { deprecatedAt: "2025-08-27", retiredAt: "2026-02-27", source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deprecations/partner-models" } })),
    { provider: "vertex", modelId: "gemini-omni-flash-preview" },
    { provider: "vertex", modelId: "gemini-omni-1.1-flash-preview" },
    { provider: "vertex", modelId: "zai-org/glm-5.2-maas" },
    { provider: "vertex", modelId: "deepseek-ai/deepseek-v4.1-flash-maas" },
    { provider: "vertex", modelId: "google/gemma-4-26b-a4b-it-maas" },
    { provider: "vertex", modelId: "openai/gpt-oss-120b-maas" },
    { provider: "vertex", modelId: "meta/llama-4-maverick-17b-128e-instruct-maas" },
    { provider: "vertex", modelId: "meta/llama-4-scout-17b-16e-instruct-maas" },
    { provider: "vertex", modelId: "xai/grok-4.6" },
    { provider: "vertex", modelId: "xai/grok-4.3" },
    { provider: "vertex", modelId: "xai/grok-4.20-reasoning" },
    { provider: "vertex", modelId: "xai/grok-4.20-non-reasoning" },
    { provider: "vertex", modelId: "xai/grok-4.1-fast-reasoning", lifecycle: { retiredAt: "2026-08-20", source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/partner-models/grok/grok-4-1-fast" } },
    { provider: "vertex", modelId: "xai/grok-4.1-fast-non-reasoning", lifecycle: { retiredAt: "2026-08-20", source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/partner-models/grok/grok-4-1-fast" } },
    { provider: "vertex", modelId: "intfloat/multilingual-e5-small-maas", lifecycle: { deprecatedAt: "2026-07-21", retiredAt: "2026-10-21", source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deprecations/open-models" } },
    { provider: "vertex", modelId: "intfloat/multilingual-e5-large-instruct-maas", lifecycle: { deprecatedAt: "2026-07-21", retiredAt: "2026-10-21", source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deprecations/open-models" } },
    { provider: "vertex", modelId: "deepseek-ai/deepseek-ocr-maas", lifecycle: { deprecatedAt: "2026-07-21", retiredAt: "2026-10-21", source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deprecations/open-models" } },
    { provider: "vertex", modelId: "deepseek-ai/deepseek-r1-0528-maas", lifecycle: { deprecatedAt: "2026-07-21", retiredAt: "2026-10-21", source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deprecations/open-models" } },
    { provider: "vertex", modelId: "deepseek-ai/deepseek-v3.2-maas", lifecycle: { deprecatedAt: "2026-07-21", retiredAt: "2026-10-21", source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deprecations/open-models" } },
    { provider: "vertex", modelId: "deepseek-ai/deepseek-v3.1-maas", lifecycle: { deprecatedAt: "2026-07-21", retiredAt: "2026-10-21", source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deprecations/open-models" } },
    { provider: "vertex", modelId: "zai-org/glm-5-maas", lifecycle: { deprecatedAt: "2026-07-21", retiredAt: "2026-10-21", source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deprecations/open-models" } },
    { provider: "vertex", modelId: "zai-org/glm-4.7-maas", lifecycle: { deprecatedAt: "2026-07-21", retiredAt: "2026-10-21", source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deprecations/open-models" } },
    { provider: "vertex", modelId: "openai/gpt-oss-20b-maas", lifecycle: { deprecatedAt: "2026-07-21", retiredAt: "2026-10-21", source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deprecations/open-models" } },
    { provider: "vertex", modelId: "moonshotai/kimi-k2-thinking-maas", aliases: ["moonshot-ai/kimi-k2-thinking-maas"], lifecycle: { deprecatedAt: "2026-07-21", retiredAt: "2026-10-21", source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deprecations/open-models" } },
    { provider: "vertex", modelId: "meta/llama-3.3-70b-instruct-maas", lifecycle: { deprecatedAt: "2026-07-21", retiredAt: "2026-10-21", source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deprecations/open-models" } },
    { provider: "vertex", modelId: "minimaxai/minimax-m2-maas", lifecycle: { deprecatedAt: "2026-07-21", retiredAt: "2026-10-21", source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deprecations/open-models" } },
    { provider: "vertex", modelId: "qwen/qwen3-235b-a22b-instruct-2507-maas", lifecycle: { deprecatedAt: "2026-07-21", retiredAt: "2026-10-21", source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deprecations/open-models" } },
    { provider: "vertex", modelId: "qwen/qwen3-coder-480b-a35b-instruct-maas", lifecycle: { deprecatedAt: "2026-07-21", retiredAt: "2026-10-21", source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deprecations/open-models" } },
    { provider: "vertex", modelId: "qwen/qwen3-next-80b-a3b-instruct-maas", lifecycle: { deprecatedAt: "2026-07-21", retiredAt: "2026-10-21", source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deprecations/open-models" } },
    { provider: "vertex", modelId: "qwen/qwen3-next-80b-a3b-thinking-maas", lifecycle: { deprecatedAt: "2026-07-21", retiredAt: "2026-10-21", source: "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deprecations/open-models" } },
    { provider: "vertex", modelId: "mistralai/mistral-medium-3" },
    { provider: "vertex", modelId: "mistralai/mistral-small-2503" },
    { provider: "vertex", modelId: "mistralai/codestral-2" },
    { provider: "vertex", modelId: "mistralai/mistral-ocr-2505" },
    { provider: "vertex", modelId: "lyria-3-clip-preview" },
    { provider: "vertex", modelId: "lyria-3-pro-preview" },

    // Host-specific entries: do not inherit Anthropic API pricing or recommendations.
    { provider: "vertex", modelId: "claude-sonnet-4-6" },
    { provider: "vertex", modelId: "claude-opus-4-6" },
    { provider: "vertex", modelId: "claude-opus-5-6" },
    { provider: "vertex", modelId: "claude-sonnet-5-6" },
    { provider: "vertex", modelId: "claude-haiku-5-5" },
    { provider: "vertex", modelId: "claude-sonnet-5-5" },
    { provider: "vertex", modelId: "claude-sonnet-5" },
    { provider: "vertex", modelId: "claude-opus-5" },
    { provider: "vertex", modelId: "claude-fable-5-1" },
    {
      "provider": "vertex",
      "modelId": "gemini-4-argon",
      pricingTerms: { source: "https://cloud.google.com/model-garden/pricing", verifiedAt: "2026-12-03", notes: "Global endpoint standard rates since December 1; regional rates differ." },
      "inputCostPer1kTokens": 0.004,
      "cachedInputCostPer1kTokens": 0.0002,
      "outputCostPer1kTokens": 0.02,
      "recommendedFor": [
        "chat",
        "reasoning",
        "vision",
        "tools"
      ]
    },
    {
      "provider": "vertex",
      "modelId": "gemini-3.8-flash",
      "recommendedFor": [
        "chat",
        "reasoning",
        "speed",
        "vision",
        "tools"
      ]
    },
    {
      "provider": "vertex",
      "modelId": "gemini-3.7-flash",
      "inputCostPer1kTokens": 0.0015,
      "cachedInputCostPer1kTokens": 0.00015,
      "outputCostPer1kTokens": 0.0075,
      "lifecycle": {
        "retiredAt": "2027-01-28",
        "source": "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/model-versions"
      }
    },
    {
      "provider": "vertex",
      "modelId": "gemini-3.6-flash",
      "inputCostPer1kTokens": 0.0015,
      "cachedInputCostPer1kTokens": 0.00015,
      "outputCostPer1kTokens": 0.0075,
      "lifecycle": {
        "retiredAt": "2026-11-19",
        "source": "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/model-versions"
      }
    },
    {
      "provider": "vertex",
      "modelId": "gemini-3.5-flash-lite",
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
      "provider": "vertex",
      "modelId": "gemini-3.5-flash",
      "aliases": [
        "gemini-flash-latest"
      ],
      "inputCostPer1kTokens": 0.0015,
      "cachedInputCostPer1kTokens": 0.00015,
      "outputCostPer1kTokens": 0.009,
      "recommendedFor": [
        "chat",
        "reasoning",
        "speed",
        "vision",
        "tools"
      ]
    },
    {
      "provider": "vertex",
      "modelId": "gemini-3.5-live-translate-preview",
      "recommendedFor": [
        "speed"
      ]
    },
    {
      "provider": "vertex",
      "modelId": "gemini-3.1-pro-preview",
      "recommendedFor": [
        "chat",
        "reasoning",
        "vision",
        "tools"
      ]
    },
    {
      "provider": "vertex",
      "modelId": "gemini-3.1-flash-lite",
      "recommendedFor": [
        "chat",
        "speed",
        "vision",
        "tools"
      ]
    },
    {
      "provider": "vertex",
      "modelId": "gemini-3.1-flash-lite-image",
      "recommendedFor": [
        "vision",
        "speed"
      ]
    },
    {
      "provider": "vertex",
      "modelId": "gemini-nano-banana-2.1",
      "recommendedFor": [
        "vision",
        "speed"
      ]
    },
    {
      "provider": "vertex",
      "modelId": "gemini-3.1-flash-image",
      "recommendedFor": [
        "vision",
        "speed"
      ]
    },
    {
      "provider": "vertex",
      "modelId": "gemini-3-pro-image",
      "recommendedFor": [
        "vision",
        "reasoning"
      ]
    },
    {
      "provider": "vertex",
      "modelId": "gemini-2.5-flash-image",
      "lifecycle": {
        "retiredAt": "2027-03-15",
        "source": "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/model-versions"
      }
    },
    {
      "provider": "vertex",
      "modelId": "gemini-live-2.5-flash-native-audio",
      "lifecycle": {
        "retiredAt": "2027-03-31",
        "source": "https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/model-versions"
      }
    },
    {
      "provider": "vertex",
      "modelId": "gemini-3.1-flash-tts-preview",
      "recommendedFor": [
        "speed"
      ]
    },
    {
      "provider": "vertex",
      "modelId": "gemini-embedding-2",
      "recommendedFor": [
        "vision"
      ]
    },
    {
      "provider": "vertex",
      "modelId": "veo-3.1-generate-001",
      "recommendedFor": [
        "vision"
      ]
    },
    {
      "provider": "vertex",
      "modelId": "veo-3.1-fast-generate-001",
      "recommendedFor": [
        "vision",
        "speed"
      ]
    },
    {
      "provider": "vertex",
      "modelId": "veo-3.1-lite-generate-001",
      "recommendedFor": [
        "vision",
        "speed"
      ]
    },
    {
      "provider": "vertex",
      "modelId": "lyria-002"
    }
  ]
});
