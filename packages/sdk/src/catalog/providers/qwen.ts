import { defineModelCatalogFragment } from "../fragment.js";

export const qwenCatalogFragment = defineModelCatalogFragment({
  provider: "qwen",
  revision: "2026-12-31",
  verifiedAt: "2026-12-31",
  pricingEffectiveAt: "2026-11-04",
  sources: [
    "https://docs.qwencloud.com/models/qwen-audio-4-live",
    "https://docs.qwencloud.com/models/qwen-audio-4-asr-streaming",
    "https://docs.qwencloud.com/models/qwen-audio-4-asr",
    "https://docs.qwencloud.com/models/qwen-audio-4-tts",
    "https://www.alibabacloud.com/help/en/model-studio/newly-released-models",
    "https://docs.qwencloud.com/developer-guides/getting-started/latest-model",
    "https://docs.qwencloud.com/developer-guides/text-generation/cot-summary",
    "https://docs.qwencloud.com/developer-guides/run-and-scale/explicit-cache-qwen4",
    "https://docs.qwencloud.com/changelog/models",
    "https://docs.qwencloud.com/api-reference/audio-generation",
    "https://docs.qwencloud.com/developer-guides/speech/realtime-streaming",
    "https://docs.qwencloud.com/api-reference/decision-model-api",
    "https://docs.qwencloud.com/developer-guides/getting-started/model-selection",
    "https://docs.qwencloud.com/developer-guides/embeddings/embedding",
    "https://docs.qwencloud.com/api-reference/real-time-multimodal/client-events",
    "https://docs.qwencloud.com/api-reference/world-model/happyoyster-auth-setup",
    "https://www.alibabacloud.com/help/en/model-studio/qwen3-5-livetranslate-flash-realtime",
    "https://docs.qwencloud.com/api-reference/chat/openai-chat",
    "https://docs.qwencloud.com/api-reference/chat/openai-responses",
    "https://www.alibabacloud.com/help/en/model-studio/models",
    "https://www.alibabacloud.com/help/en/model-studio/qwen-audio-3-1-realtime-flash",
    "https://www.qwencloud.com/models/qwen3.8-omni-flash",
    "https://www.qwencloud.com/models/qwen3.8-flash",
    "https://docs.qwencloud.com/developer-guides/getting-started/text-generation-models",
    "https://docs.qwencloud.com/api-reference/image-generation/qwen-image-editing",
    "https://www.alibabacloud.com/help/en/model-studio/qwen-image-generation-and-editing-api-reference",
    "https://www.alibabacloud.com/help/en/model-studio/qwen-image-2-1-turbo",
    "https://www.qwencloud.com/models/qwen-image-2.1-pro",
    "https://docs.qwencloud.com/developer-guides/getting-started/video-models",
    "https://docs.qwencloud.com/api-reference/video-generation/pixverse-text-to-video/create-task",
    "https://docs.qwencloud.com/api-reference/video-generation/pixverse-image-to-video/create-task",
    "https://docs.qwencloud.com/api-reference/video-generation/pixverse-image-to-video-first-last/create-task",
    "https://docs.qwencloud.com/api-reference/video-generation/pixverse-reference-to-video/create-task"
  ],
  entries: [
    { provider: "qwen", modelId: "qwen-audio-4-live" },
    { provider: "qwen", modelId: "qwen-audio-4-asr-streaming" },
    { provider: "qwen", modelId: "qwen-audio-4-asr" },
    { provider: "qwen", modelId: "qwen-audio-4-tts" },
    { provider: "qwen", modelId: "qwen4-35b-a3b", recommendedFor: ["chat", "tools", "reasoning", "vision"] },
    { provider: "qwen", modelId: "qwen-audio-3.1-understanding" },
    {
      provider: "qwen", modelId: "qwen4-max", maxOutputTokens: 262144,
      recommendedFor: ["chat", "tools", "reasoning", "vision"],
      evidence: { maxOutputTokens: { source: "https://docs.qwencloud.com/api-reference/chat/openai-chat", sourceType: "primary", verifiedAt: "2026-11-16", conditions: ["Thinking mode: reasoning and final answer combined. Non-thinking output is limited to 131072 tokens."] } }
    },
    {
      provider: "qwen", modelId: "qwen4-max-preview", maxOutputTokens: 393216,
      recommendedFor: ["chat", "tools", "reasoning", "vision"],
      lifecycle: { retiredAt: "2026-11-25", source: "https://docs.qwencloud.com/developer-guides/getting-started/latest-model" },
      evidence: { maxOutputTokens: { source: "https://docs.qwencloud.com/developer-guides/getting-started/latest-model", sourceType: "primary", verifiedAt: "2026-11-16", conditions: ["Token Plan only; combined reasoning and final answer budget."] } }
    },
    { provider: "qwen", modelId: "qwen-audio-3.1-tts-flash" },
    { provider: "qwen", modelId: "qwen-audio-3.1-tts-plus" },
    { provider: "qwen", modelId: "qwen-audio-3.1-tts-next" },
    // Discovery is not a claim that every account, transport or feature is live-certified.
    { provider: "qwen", modelId: "decision-model-preview" },
    { provider: "qwen", modelId: "qwen3.8-omni-flash-realtime" },
    { provider: "qwen", modelId: "qwen-audio-3.1-realtime-plus" },
    // Text and audio token rates differ, and Singapore differs from Beijing, so this entry stores no single per-1k price.
    // Context type is combined because the published max input and max output sum to the context window.
    {
      provider: "qwen",
      modelId: "qwen-audio-3.1-realtime-flash",
      contextWindowTokens: 262144,
      contextWindowType: "combined",
      maxInputTokens: 245760,
      maxOutputTokens: 16384,
      evidence: {
        contextWindowTokens: { source: "https://www.alibabacloud.com/help/en/model-studio/qwen-audio-3-1-realtime-flash", sourceType: "primary", verifiedAt: "2026-10-28" },
        contextWindowType: { source: "https://www.alibabacloud.com/help/en/model-studio/qwen-audio-3-1-realtime-flash", sourceType: "primary", verifiedAt: "2026-10-28" },
        maxInputTokens: { source: "https://www.alibabacloud.com/help/en/model-studio/qwen-audio-3-1-realtime-flash", sourceType: "primary", verifiedAt: "2026-10-28" },
        maxOutputTokens: { source: "https://www.alibabacloud.com/help/en/model-studio/qwen-audio-3-1-realtime-flash", sourceType: "primary", verifiedAt: "2026-10-28" }
      }
    },
    { provider: "qwen", modelId: "qwen-audio-3.0-realtime-plus" },
    { provider: "qwen", modelId: "qwen-audio-3.0-realtime-flash" },
    { provider: "qwen", modelId: "qwen-audio-3.0-tts-plus" },
    { provider: "qwen", modelId: "qwen-audio-3.0-tts-flash" },
    { provider: "qwen", modelId: "qwen-audio-3.0-asr-flash" },
    { provider: "qwen", modelId: "qwen-audio-3.0-asr-flash-streaming" },
    { provider: "qwen", modelId: "qwen-audio-3.0-asr-flash-filetrans" },
    { provider: "qwen", modelId: "qwen-audio-3.1-asr-flash-streaming" },
    { provider: "qwen", modelId: "qwen-audio-3.1-asr-flash-filetrans" },
    { provider: "qwen", modelId: "qwen-image-2.1-pro", recommendedFor: ["vision"] },
    { provider: "qwen", modelId: "qwen-image-2.1-turbo", recommendedFor: ["vision"] },
    { provider: "qwen", modelId: "qwen-image-3.5", recommendedFor: ["vision"] },
    { provider: "qwen", modelId: "qwen-image-3.0-pro" },
    { provider: "qwen", modelId: "qwen-image-3.0" },
    { provider: "qwen", modelId: "qwen3.8-27b" },
    { provider: "qwen", modelId: "qwen3.7-flash" },
    { provider: "qwen", modelId: "qwen3.7-flash-2026-07-15" },
    { provider: "qwen", modelId: "qwen3.8-max-2026-09-02" },
    { provider: "qwen", modelId: "qwen3.7-text-embedding" },
    { provider: "qwen", modelId: "text-embedding-v4" },
    { provider: "qwen", modelId: "text-embedding-v3" },
    { provider: "qwen", modelId: "tongyi-embedding-vision-flash" },
    { provider: "qwen", modelId: "qwen-flash-character" },
    { provider: "qwen", modelId: "qwen-plus-character" },
    { provider: "qwen", modelId: "qwen-plus-character-ja" },
    { provider: "qwen", modelId: "qwen-mt-plus" },
    { provider: "qwen", modelId: "qwen-mt-turbo" },
    { provider: "qwen", modelId: "qwen-mt-flash" },
    { provider: "qwen", modelId: "qwen-mt-lite" },
    { provider: "qwen", modelId: "qwen-mt-image-2.0" },
    { provider: "qwen", modelId: "wan3.0-video" },
    { provider: "qwen", modelId: "wan3.0-video-prime" },
    { provider: "qwen", modelId: "happyhorse-1.1-t2v" },
    { provider: "qwen", modelId: "happyhorse-1.1-i2v" },
    { provider: "qwen", modelId: "happyhorse-1.1-r2v" },
    { provider: "qwen", modelId: "happyhorse-1.0-video-edit" },
    { provider: "qwen", modelId: "happyoyster-1.0-adventure" },
    { provider: "qwen", modelId: "happyoyster-1.0-directing" },
    { provider: "qwen", modelId: "happyoyster-1.0-acting" },
    { provider: "qwen", modelId: "vidu/viduq3-mix_reference2video" },
    { provider: "qwen", modelId: "vidu/viduq3-ad_reference2video" },
    { provider: "qwen", modelId: "vidu/viduq3-drama_reference2video" },
    { provider: "qwen", modelId: "vidu/viduq2-pro-fast_img2video" },
    { provider: "qwen", modelId: "vidu/vidu-image_reference2image" },
    // PixVerse V6 is Singapore (ap-southeast-1) only. Prices are resolution/duration/audio rates, not token prices.
    { provider: "qwen", modelId: "pixverse/pixverse-v6-t2v" },
    { provider: "qwen", modelId: "pixverse/pixverse-v6-it2v" },
    { provider: "qwen", modelId: "pixverse/pixverse-v6-kf2v" },
    { provider: "qwen", modelId: "pixverse/pixverse-v6-r2v" },

    { provider: "qwen", modelId: "qwen3.8-livetranslate-flash-realtime", recommendedFor: ["vision", "speed"] },
    {
      provider: "qwen",
      modelId: "qwen3.8-omni-flash",
      inputCostPer1kTokens: 0.00015,
      outputCostPer1kTokens: 0.00047,
      cachedInputCostPer1kTokens: 0.000016,
      recommendedFor: ["chat", "reasoning", "vision", "tools", "speed"]
    },
    { provider: "qwen", modelId: "deepseek-v4.1-flash" },
    { provider: "qwen", modelId: "deepseek-v4-pro" },
    { provider: "qwen", modelId: "deepseek-v4-flash" },
    { provider: "qwen", modelId: "deepseek-v4-pro-0813" },
    { provider: "qwen", modelId: "deepseek-v4-flash-0731" },
    { provider: "qwen", modelId: "glm-5.2" },
    { provider: "qwen", modelId: "glm-5.3" },
    { provider: "qwen", modelId: "ZHIPU/GLM-5.3" },
    { provider: "qwen", modelId: "kimi-k3" },
    { provider: "qwen", modelId: "MiniMax-M2.5" },

    {
      "provider": "qwen",
      "modelId": "qwen3.8-max-0902",
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen3.8-2.4t-a95b"
    },
    {
      "provider": "qwen",
      "modelId": "qwen3.8-max",
      "recommendedFor": [
        "chat",
        "tools",
        "reasoning",
        "vision"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen3.8-flash",
      "inputCostPer1kTokens": 0.00016,
      "outputCostPer1kTokens": 0.00047,
      "cachedInputCostPer1kTokens": 1.6e-05,
      "recommendedFor": [
        "chat",
        "speed",
        "tools",
        "reasoning",
        "vision"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen3.8-max-preview",
      "recommendedFor": [
        "chat",
        "tools",
        "reasoning",
        "vision"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen3.7-max",
      "costPer1kTokens": 0.0016,
      "recommendedFor": [
        "chat",
        "tools",
        "reasoning"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen3.7-plus",
      "costPer1kTokens": 0.0008,
      "recommendedFor": [
        "chat",
        "tools",
        "reasoning",
        "vision"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen3.6-flash",
      "costPer1kTokens": 0.0002,
      "recommendedFor": [
        "chat",
        "speed",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen3.5-omni-plus",
      "recommendedFor": [
        "chat",
        "vision",
        "speed",
        "tools"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen3.5-omni-plus-realtime",
      "recommendedFor": [
        "vision",
        "speed"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen3.5-ocr",
      "recommendedFor": [
        "vision",
        "speed"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "tongyi-embedding-vision-plus",
      "recommendedFor": [
        "vision"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen3-vl-embedding",
      "recommendedFor": [
        "vision"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen3-rerank"
    },
    {
      "provider": "qwen",
      "modelId": "qwen3-asr-flash",
      "recommendedFor": [
        "speed"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen3-tts-flash",
      "recommendedFor": [
        "speed"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen-image-2.0-pro",
      "recommendedFor": [
        "vision"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "wan2.7-t2v",
      "recommendedFor": [
        "vision"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen-plus",
      "costPer1kTokens": 0.0008,
      "recommendedFor": [
        "chat",
        "tools",
        "reasoning"
      ]
    }
  ]
});
