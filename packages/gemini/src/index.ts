import { type ModelCapabilityPolicyOptions, withModelCapabilityPolicy } from "./model-capability-policy.js";
import {
  geminiImageGenerationConfig as imageGenerationConfig,
  usesGeminiThinkingLevel as thinkingLevelModel
} from "./profiles.js";
import { createGeminiDecisionModel } from "./decision.js";
import { geminiTextProfiles } from "./model-profiles.js";
import {
  ConfigurationError,
  assertTrustedEndpoint,
  createMcpToolSet,
  createProviderAdapter,
  withManualRedirect,
  type CallableProviderAdapter,
  type LanguageModel,
  type RealtimeConnectionFactory
} from "@zhivex-ai/core/provider";
import { GeminiInteractionsClient } from "./interactions.js";
import {
  GeminiEmbeddingModel,
  GeminiTranscriptionModel,
  GeminiSpeechModel,
  GeminiImageGenerationModel,
  GeminiMusicGenerationModel,
  GeminiVideoGenerationModel
} from "./media.js";
import {
  type GeminiLanguageModelOptions,
  geminiLanguageModel,
  GeminiGroundedLanguageModel
} from "./models.js";
import { GeminiRealtimeModel } from "./realtime.js";
import {
  GeminiFilesClient,
  GeminiFileSearchStoresClient,
  GeminiContextCachesClient,
  GeminiBatchesClient,
  GeminiPredictionModel
} from "./resources.js";

export type { GeminiLanguageModelOptions } from "./models.js";

/** Families whose capabilities this adapter vouches for under the conservative policy. */
const isKnownModel = (modelId: string) => Object.hasOwn(geminiTextProfiles, modelId) || /^gemini-(?:(?:1\.5|2(?:\.[05])?|3(?:\.\d)?)-(?:pro|flash)|4-(?:neon|hydrogen|carbon|argon)|helium|robotics-er-1\.[56]|nano-banana-|(?:pro|flash|flash-lite)-latest)(?:[-@]|$)/.test(modelId);

export interface GeminiProviderOptions extends ModelCapabilityPolicyOptions {
  apiKey?: string;
  baseURL?: string;
  fetch?: typeof globalThis.fetch;
  realtimeURL?: string;
  browserTokenURL?: string;
  realtimeConnectionFactory?: RealtimeConnectionFactory;
  /** Allow non-HTTPS/private or cross-origin credentialed endpoint overrides. Server-side only. */
  allowUnsafeEndpoints?: boolean;
}

/** @deprecated Import `geminiImageGenerationConfig` from `@zhivex-ai/gemini/profiles`. */
export const geminiImageGenerationConfig = imageGenerationConfig;

export const createGemini = (
  options: GeminiProviderOptions = {}
): CallableProviderAdapter<LanguageModel<GeminiLanguageModelOptions>> & {
  rawFetch: typeof globalThis.fetch;
  decisionModel(modelId?: string): import("@zhivex-ai/core").DecisionModel;
} => {
  const apiKey = options.apiKey ?? process.env.GEMINI_API_KEY ?? process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) {
    throw new ConfigurationError("Missing Gemini API key.");
  }

  const baseURL = assertTrustedEndpoint(options.baseURL ?? "https://generativelanguage.googleapis.com/v1beta", {
    label: "Gemini baseURL",
    protocols: ["https"],
    allowUnsafe: options.allowUnsafeEndpoints
  }).toString().replace(/\/+$/, "");
  const trustedHost = new URL(baseURL).hostname;
  const realtimeURL = options.realtimeURL
    ? assertTrustedEndpoint(options.realtimeURL, {
        label: "Gemini realtimeURL",
        protocols: ["wss"],
        allowedHosts: [trustedHost],
        allowUnsafe: options.allowUnsafeEndpoints
      }).toString()
    : undefined;
  const browserTokenURL = options.browserTokenURL
    ? assertTrustedEndpoint(options.browserTokenURL, {
        label: "Gemini browserTokenURL",
        protocols: ["https"],
        allowedHosts: [trustedHost],
        allowUnsafe: options.allowUnsafeEndpoints
      }).toString()
    : undefined;
  const rawFetch = options.fetch ?? globalThis.fetch;
  const fetcher = withManualRedirect(rawFetch);

  return createProviderAdapter({
    name: "gemini",
    decisionModel: (modelId = "gemini-decision-1") => createGeminiDecisionModel(modelId, apiKey, baseURL, fetcher),
    languageModel: withModelCapabilityPolicy(options, isKnownModel, (modelId) => geminiLanguageModel(modelId, apiKey, baseURL, fetcher)),
    embeddingModel: (modelId) => new GeminiEmbeddingModel(modelId, apiKey, baseURL, fetcher),
    transcriptionModel: (modelId) =>
      new GeminiTranscriptionModel(
        modelId,
        apiKey,
        baseURL,
        fetcher,
        options.allowUnsafeEndpoints
      ),
    speechModel: (modelId) => new GeminiSpeechModel(modelId, apiKey, baseURL, fetcher),
    imageGenerationModel: (modelId) => new GeminiImageGenerationModel(modelId, apiKey, baseURL, fetcher),
    videoGenerationModel: (modelId) => new GeminiVideoGenerationModel(modelId, apiKey, baseURL, fetcher),
    musicGenerationModel: (modelId) => new GeminiMusicGenerationModel(modelId, apiKey, baseURL, fetcher),
    realtimeModel: (modelId) =>
      new GeminiRealtimeModel(
        modelId,
        apiKey,
        baseURL,
        fetcher,
        options.realtimeConnectionFactory,
        realtimeURL,
        browserTokenURL,
        options.allowUnsafeEndpoints
      ),
    groundedLanguageModel: (modelId) => new GeminiGroundedLanguageModel(modelId, apiKey, baseURL, fetcher),
    files: new GeminiFilesClient(apiKey, baseURL, fetcher, options.allowUnsafeEndpoints),
    fileSearchStores: new GeminiFileSearchStoresClient(apiKey, baseURL, fetcher, options.allowUnsafeEndpoints),
    caches: new GeminiContextCachesClient(apiKey, baseURL, fetcher),
    batches: new GeminiBatchesClient(apiKey, baseURL, fetcher),
    interactions: new GeminiInteractionsClient(apiKey, baseURL, fetcher),
    predictionModel: (modelId) => new GeminiPredictionModel(modelId, apiKey, baseURL, fetcher),
    rawFetch
  });
};

/** @deprecated Import `usesGeminiThinkingLevel` from `@zhivex-ai/gemini/profiles`. */
export const usesGeminiThinkingLevel = thinkingLevelModel;
export const geminiMcpTools = createMcpToolSet;
export {
  googleCodeExecutionTool,
  googleComputerUseTool,
  googleFileSearchTool,
  googleMapsTool,
  googleSearchTool,
  googleUrlContextTool
} from "@zhivex-ai/core/provider-google";
