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
    { provider: "qwen", modelId: "qwen-audio-4-live", modelType: "realtime" },
    { provider: "qwen", modelId: "qwen-audio-4-asr-streaming", modelType: "transcription" },
    { provider: "qwen", modelId: "qwen-audio-4-asr", modelType: "transcription" },
    { provider: "qwen", modelId: "qwen-audio-4-tts", modelType: "speech" },
    { provider: "qwen", modelId: "qwen4-35b-a3b", modelType: "text", recommendedFor: ["chat", "tools", "reasoning", "vision"] },
    { provider: "qwen", modelId: "qwen-audio-3.1-understanding", modelType: "text" },
    {
      provider: "qwen", modelId: "qwen4-max", modelType: "text", maxOutputTokens: 262144,
      recommendedFor: ["chat", "tools", "reasoning", "vision"],
      evidence: { maxOutputTokens: { source: "https://docs.qwencloud.com/api-reference/chat/openai-chat", sourceType: "primary", verifiedAt: "2026-11-16", conditions: ["Thinking mode: reasoning and final answer combined. Non-thinking output is limited to 131072 tokens."] } }
    },
    {
      provider: "qwen", modelId: "qwen4-max-preview", modelType: "text", maxOutputTokens: 393216,
      recommendedFor: ["chat", "tools", "reasoning", "vision"],
      lifecycle: { retiredAt: "2026-11-25", source: "https://docs.qwencloud.com/developer-guides/getting-started/latest-model" },
      evidence: { maxOutputTokens: { source: "https://docs.qwencloud.com/developer-guides/getting-started/latest-model", sourceType: "primary", verifiedAt: "2026-11-16", conditions: ["Token Plan only; combined reasoning and final answer budget."] } }
    },
    { provider: "qwen", modelId: "qwen-audio-3.1-tts-flash", modelType: "speech" },
    { provider: "qwen", modelId: "qwen-audio-3.1-tts-plus", modelType: "speech" },
    { provider: "qwen", modelId: "qwen-audio-3.1-tts-next", modelType: "speech" },
    // Discovery is not a claim that every account, transport or feature is live-certified.
    { provider: "qwen", modelId: "decision-model-preview", modelType: "decision" },
    { provider: "qwen", modelId: "qwen3.8-omni-flash-realtime", modelType: "realtime" },
    { provider: "qwen", modelId: "qwen-audio-3.1-realtime-plus", modelType: "realtime" },
    // Text and audio token rates differ, and Singapore differs from Beijing, so this entry stores no single per-1k price.
    // Context type is combined because the published max input and max output sum to the context window.
    {
      provider: "qwen",
      modelId: "qwen-audio-3.1-realtime-flash",
      modelType: "realtime",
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
    { provider: "qwen", modelId: "qwen-audio-3.0-realtime-plus", modelType: "realtime" },
    { provider: "qwen", modelId: "qwen-audio-3.0-realtime-flash", modelType: "realtime" },
    { provider: "qwen", modelId: "qwen-audio-3.0-tts-plus", modelType: "speech" },
    { provider: "qwen", modelId: "qwen-audio-3.0-tts-flash", modelType: "speech" },
    { provider: "qwen", modelId: "qwen-audio-3.0-asr-flash", modelType: "transcription" },
    { provider: "qwen", modelId: "qwen-audio-3.0-asr-flash-streaming", modelType: "transcription" },
    { provider: "qwen", modelId: "qwen-audio-3.0-asr-flash-filetrans", modelType: "transcription" },
    { provider: "qwen", modelId: "qwen-audio-3.1-asr-flash-streaming", modelType: "transcription" },
    { provider: "qwen", modelId: "qwen-audio-3.1-asr-flash-filetrans", modelType: "transcription" },
    { provider: "qwen", modelId: "qwen-image-2.1-pro", modelType: "image", recommendedFor: ["vision"] },
    { provider: "qwen", modelId: "qwen-image-2.1-turbo", modelType: "image", recommendedFor: ["vision"] },
    { provider: "qwen", modelId: "qwen-image-3.5", modelType: "image", recommendedFor: ["vision"] },
    { provider: "qwen", modelId: "qwen-image-3.0-pro", modelType: "image" },
    { provider: "qwen", modelId: "qwen-image-3.0", modelType: "image" },
    { provider: "qwen", modelId: "qwen3.8-27b", modelType: "text" },
    { provider: "qwen", modelId: "qwen3.7-flash", modelType: "text" },
    { provider: "qwen", modelId: "qwen3.7-flash-2026-07-15", modelType: "text" },
    { provider: "qwen", modelId: "qwen3.8-max-2026-09-02", modelType: "text" },
    { provider: "qwen", modelId: "qwen3.7-text-embedding", modelType: "embedding" },
    { provider: "qwen", modelId: "text-embedding-v4", modelType: "embedding" },
    { provider: "qwen", modelId: "text-embedding-v3", modelType: "embedding" },
    { provider: "qwen", modelId: "tongyi-embedding-vision-flash", modelType: "embedding" },
    { provider: "qwen", modelId: "qwen-flash-character", modelType: "text" },
    { provider: "qwen", modelId: "qwen-plus-character", modelType: "text" },
    { provider: "qwen", modelId: "qwen-plus-character-ja", modelType: "text" },
    { provider: "qwen", modelId: "qwen-mt-plus", modelType: "text" },
    { provider: "qwen", modelId: "qwen-mt-turbo", modelType: "text" },
    { provider: "qwen", modelId: "qwen-mt-flash", modelType: "text" },
    { provider: "qwen", modelId: "qwen-mt-lite", modelType: "text" },
    { provider: "qwen", modelId: "qwen-mt-image-2.0", modelType: "image" },
    { provider: "qwen", modelId: "wan3.0-video", modelType: "video" },
    { provider: "qwen", modelId: "wan3.0-video-prime", modelType: "video" },
    { provider: "qwen", modelId: "happyhorse-1.1-t2v", modelType: "video" },
    { provider: "qwen", modelId: "happyhorse-1.1-i2v", modelType: "video" },
    { provider: "qwen", modelId: "happyhorse-1.1-r2v", modelType: "video" },
    { provider: "qwen", modelId: "happyhorse-1.0-video-edit", modelType: "video" },
    { provider: "qwen", modelId: "happyoyster-1.0-adventure", modelType: "other" },
    { provider: "qwen", modelId: "happyoyster-1.0-directing", modelType: "other" },
    { provider: "qwen", modelId: "happyoyster-1.0-acting", modelType: "other" },
    { provider: "qwen", modelId: "vidu/viduq3-mix_reference2video", modelType: "video" },
    { provider: "qwen", modelId: "vidu/viduq3-ad_reference2video", modelType: "video" },
    { provider: "qwen", modelId: "vidu/viduq3-drama_reference2video", modelType: "video" },
    { provider: "qwen", modelId: "vidu/viduq2-pro-fast_img2video", modelType: "video" },
    { provider: "qwen", modelId: "vidu/vidu-image_reference2image", modelType: "image" },
    // PixVerse V6 is Singapore (ap-southeast-1) only. Prices are resolution/duration/audio rates, not token prices.
    { provider: "qwen", modelId: "pixverse/pixverse-v6-t2v", modelType: "video" },
    { provider: "qwen", modelId: "pixverse/pixverse-v6-it2v", modelType: "video" },
    { provider: "qwen", modelId: "pixverse/pixverse-v6-kf2v", modelType: "video" },
    { provider: "qwen", modelId: "pixverse/pixverse-v6-r2v", modelType: "video" },

    { provider: "qwen", modelId: "qwen3.8-livetranslate-flash-realtime", modelType: "realtime", recommendedFor: ["vision", "speed"] },
    {
      provider: "qwen",
      modelId: "qwen3.8-omni-flash",
      modelType: "text",
      inputCostPer1kTokens: 0.00015,
      outputCostPer1kTokens: 0.00047,
      cachedInputCostPer1kTokens: 0.000016,
      recommendedFor: ["chat", "reasoning", "vision", "tools", "speed"]
    },
    { provider: "qwen", modelId: "deepseek-v4.1-flash", modelType: "text" },
    { provider: "qwen", modelId: "deepseek-v4-pro", modelType: "text" },
    { provider: "qwen", modelId: "deepseek-v4-flash", modelType: "text" },
    { provider: "qwen", modelId: "deepseek-v4-pro-0813", modelType: "text" },
    { provider: "qwen", modelId: "deepseek-v4-flash-0731", modelType: "text" },
    { provider: "qwen", modelId: "glm-5.2", modelType: "text" },
    { provider: "qwen", modelId: "glm-5.3", modelType: "text" },
    { provider: "qwen", modelId: "ZHIPU/GLM-5.3", modelType: "text" },
    { provider: "qwen", modelId: "kimi-k3", modelType: "text" },
    { provider: "qwen", modelId: "MiniMax-M2.5", modelType: "text" },

    {
      "provider": "qwen",
      "modelId": "qwen3.8-max-0902",
      "modelType": "text",
      "recommendedFor": [
        "chat",
        "reasoning",
        "tools",
        "vision"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen3.8-2.4t-a95b",
      "modelType": "text"
    },
    {
      "provider": "qwen",
      "modelId": "qwen3.8-max",
      "modelType": "text",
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
      "modelType": "text",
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
      "modelType": "text",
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
      "modelType": "text",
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
      "modelType": "text",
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
      "modelType": "text",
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
      "modelType": "text",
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
      "modelType": "realtime",
      "recommendedFor": [
        "vision",
        "speed"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen3.5-ocr",
      "modelType": "text",
      "recommendedFor": [
        "vision",
        "speed"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "tongyi-embedding-vision-plus",
      "modelType": "embedding",
      "recommendedFor": [
        "vision"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen3-vl-embedding",
      "modelType": "embedding",
      "recommendedFor": [
        "vision"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen3-rerank",
      "modelType": "rerank"
    },
    {
      "provider": "qwen",
      "modelId": "qwen3-asr-flash",
      "modelType": "transcription",
      "recommendedFor": [
        "speed"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen3-tts-flash",
      "modelType": "speech",
      "recommendedFor": [
        "speed"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen-image-2.0-pro",
      "modelType": "image",
      "recommendedFor": [
        "vision"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "wan2.7-t2v",
      "modelType": "video",
      "recommendedFor": [
        "vision"
      ]
    },
    {
      "provider": "qwen",
      "modelId": "qwen-plus",
      "modelType": "text",
      "costPer1kTokens": 0.0008,
      "recommendedFor": [
        "chat",
        "tools",
        "reasoning"
      ]
    }
  ]
});
