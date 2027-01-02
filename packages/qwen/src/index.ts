import { type ModelCapabilityPolicyOptions, withModelCapabilityPolicy } from "./model-capability-policy.js";
import { randomUUID } from "node:crypto"; // Node 18 has no global Web Crypto.
import { AUDIO4_LIVE, audio4LiveCallbacks } from "./audio4-live.js";
import { parseImage35, validateImage35, validateImage35Reference, type QwenImage35Model } from "./image-35.js";
export type { QwenImage35Model, QwenImage35Options, QwenImage35Parameters } from "./image-35.js";
import { isQwen4, isQwen4Max, isQwen4Preview, validateQwen4, qwen4PartOptions, encryptedReasoningFromMessage } from "./qwen4.js";
import { createPortableQwenDecisionModel } from "./portable-decision.js";
import { qwenSearchUsage } from "./search-usage.js";
import { createAnnotationCollector } from "./annotations.js";
export { createQwenSDPExchange } from "./sdp-exchange.js";
export { connectQwenWebRTC, connectQwenAOQ } from "./browser-realtime.js";
export type * from "./browser-realtime.js";
import { createQwenTemporaryKeysClient, type QwenTemporaryKeysClient } from "./temporary-keys.js";
export type { QwenTemporaryKey, QwenTemporaryKeyOptions, QwenTemporaryKeysClient } from "./temporary-keys.js";
import { createQwenNativeTranscriptionModel, createQwenFileTranscriptionModel, type QwenFileTranscriptionModel } from "./native-asr.js";
export type * from "./native-asr.js";
export { createQwenWorldRTC } from "./world-rtc.js";
export type * from "./world-rtc.js";
import type { QwenCloudRealtimeSession } from "./cloud-realtime.js";
export type { QwenCloudRealtimeOptions, QwenRealtimeMCPServer, QwenCloudRealtimeSession } from "./cloud-realtime.js";
import { createQwenImageTranslationModel, validateWan30, validateQwenImage21, validateQwenImage30, validateHappyHorse, prepareViduVideo, preparePixVerseVideo, assertPixVerseRegion, validateViduImage, type QwenImageTranslationModel } from "./cloud-media.js";
export type * from "./cloud-media.js";
import { createQwenWorldsClient, type QwenWorldsClient, type QwenWorldModelId } from "./worlds.js";
export type * from "./worlds.js";
import { QwenCloudSpeechModel, QwenCloudStreamingASRModel, isQwenCloudSpeech, isQwenCloudStreamingASR } from "./inference-audio.js";
export type { QwenCloudSpeechOptions, QwenCloudASROptions, QwenASRTranscript } from "./inference-audio.js";
import { isQwenCloudRealtime, isQwenAudioRealtime, isQwenAudio31RealtimeFlash, isQwenOmni38Realtime, mapQwenCloudRealtimeSession, validateQwenCloudAudioFrame, qwenCloudAudioEvent, extendQwenCloudRealtimeSession } from "./cloud-realtime.js";
import { createQwenDecisionModel, type QwenDecisionModel } from "./decision.js";
export type * from "./decision.js";
import { assertQwenLanguageModel, isQwenTranslation, isQwenCharacter, isQwen38Open, validateQwenSpecializedText } from "./text-profiles.js";
import { createQwenTextEmbeddingModel, type QwenTextEmbeddingModel } from "./embeddings.js";
export type { QwenEmbeddingOptions, QwenSparseEmbedding, QwenNativeEmbeddingResult, QwenTextEmbeddingModel } from "./embeddings.js";
import { createQwenVoicesClient, type QwenVoicesClient } from "./voices.js";
export type { QwenVoice, QwenVoiceCreateInput, QwenVoiceRequestOptions, QwenVoicesClient } from "./voices.js";
export type { QwenLiveTranslateProviderOptions } from "./live-translate.js";
import { isLiveTranslate38, liveTranslateSession } from "./live-translate.js";
import { thirdPartyProfile, thirdPartyCapabilities, validateThirdParty, thirdPartyReasoning } from "./third-party.js";
import {
  capabilities,
  embeddingCapabilities,
  imageGenerationCapabilities,
  realtimeCapabilities,
  speechCapabilities,
  transcriptionCapabilities,
  videoGenerationCapabilities,
} from "./capabilities.js";

import {
  imageInputToDataUrl,
  CallbackRealtimeSession,
  ConfigurationError,
  decodeBase64WithLimit,
  ProviderHTTPError,
  ProviderToolCallError,
  ValidationError,
  assertTrustedEndpoint,
  readBodyWithLimit,
  readErrorBodyWithLimit,
  readJsonWithLimit,
  resolveAudioResponseLimits,
  UnsupportedFeatureError,
  createProviderAdapter,
  hostedTool,
  openWebSocketConnection,
  isCallableToolDefinition,
  toolInputJsonSchema,
  normalizeFinishReason,
  providerDataPart,
  streamSSE,
  toolResultPayload,
  toToolSet,
  withManualRedirect,
  withRetry,
  withResponseRetry,
  withTimeoutSignal,
  type AudioFrame,
  type AudioInput,
  type AudioResponseLimits,
  type BatchCancelInput,
  type BatchCreateInput,
  type BatchDeleteInput,
  type BatchGetInput,
  type BatchJob,
  type BatchListInput,
  type BatchesClient,
  type CallableProviderAdapter,
  type EmbedInput,
  type EmbeddingModel,
  type EmbedResult,
  type FileDeleteInput,
  type FileGetInput,
  type FileListInput,
  type FileUploadInput,
  type FilesClient,
  type GenerateResult,
  type GeneratedMedia,
  type ImageGenerationModel,
  type ImageGenerationModelInput,
  type ImageGenerationResult,
  type JsonValue,
  type LanguageModel,
  type MediaFrame,
  type MediaInput,
  type ModelCapabilities,
  type ModelGenerateInput,
  type ModelMessage,
  type PredictionOperation,
  type RealtimeConnectOptions,
  type RealtimeConnection,
  type RealtimeConnectionFactory,
  type RealtimeEvent,
  type RealtimeModel,
  type RealtimeSessionConfig,
  type SpeechModel,
  type SpeechResult,
  type StreamEvent,
  type ToolExecutionResult,
  type TranscriptionModel,
  type TranscriptionResult,
  type UploadedFile,
  type VideoGenerationModel,
  type VideoGenerationResult
} from "@zhivex-ai/core/provider";

/** Families whose capabilities this adapter vouches for under the conservative policy. */
const isKnownModel = (modelId: string) => {
  const id = modelId.toLowerCase();
  return isModernReasoningModel(id) || isQwenTranslation(id) || isQwenCharacter(id) || isQwen38Open(id) || isQwen38OmniFlash(id) ||
    isQwenOmniLanguageModel(id) || thirdPartyProfile(modelId) !== undefined || id === "qwen-audio-3.1-understanding" ||
    responsesOutputLimitFamilies.has(id.replace(/-\d{4}(?:-\d{2}-\d{2})?$/, "")) ||
    /^(?:qwen-(?:max|plus|flash|turbo|long)|qwen3\.5-ocr|qwen3-(?:coder-(?:plus|flash)|vl-(?:plus|flash)|\d+b(?:-a\d+b)?)|qwq-plus)(?:$|-(?:latest|(?:instruct-|thinking-)?\d{4}(?:-\d{2}-\d{2})?|preview)$)/.test(id);
};

export interface QwenProviderOptions extends ModelCapabilityPolicyOptions {
  apiKey?: string;
  workspaceId?: string;
  region?: QwenRegion;
  baseURL?: string;
  taskBaseURL?: string;
  /** Explicit endpoint for the separately deployed decision preview. */
  decisionBaseURL?: string;
  realtimeURL?: string;
  /** Inference WebSocket for binary TTS/ASR; separate from conversational realtime. */
  inferenceURL?: string;
  realtimeConnectionFactory?: RealtimeConnectionFactory;
  fetch?: typeof globalThis.fetch;
  responseLimits?: AudioResponseLimits;
  speechAudioURLValidator?: QwenSpeechAudioURLValidator;
  speechAudioMaxRedirects?: number;
  /** Allow non-HTTPS/private credentialed endpoint overrides. Server-side only. */
  allowUnsafeEndpoints?: boolean;
}

export type QwenSpeechAudioURLValidator = (url: URL) => boolean | Promise<boolean>;

export const QWEN_CLOUD_BASE_URL = "https://maas.qwencloudapi.com/compatible-mode/v1";
export const QWEN_DECISION_PREVIEW_BASE_URL = "https://trial.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1";

export const QWEN_TOKEN_PLAN_BASE_URL =
  "https://token-plan.maas.qwencloudapi.com/compatible-mode/v1";

const QWEN_TOKEN_PLAN_ORIGINS = new Set([
  new URL(QWEN_TOKEN_PLAN_BASE_URL).origin,
  "https://token-plan.ap-southeast-1.maas.aliyuncs.com"
]);

export interface QwenLanguageModelOptions {
  apiMode?: "auto" | "responses" | "chat";
  conversation?: string;
  instructions?: string;
  "x-dashscope-session-cache"?: "enable" | "disable";
  enable_thinking?: boolean;
  thinking_budget?: number;
  /** Qwen4-Max: return a display summary and replayable encrypted reasoning. */
  thinking_display?: "summarized";
  /** Responses reasoning summary; mapped from thinking_display for Qwen4-Max too. */
  reasoning?: { effort?: "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max"; summary?: "auto" };
  /** Qwen4-Max explicit cache settings. Content breakpoints use part.providerMetadata. */
  prompt_cache_options?: { mode?: "implicit" | "explicit"; ttl?: "5m" | "1h" };
  preserve_thinking?: boolean;
  reasoning_effort?: "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  parallel_tool_calls?: boolean;
  tool_stream?: boolean;
  top_p?: number;
  top_k?: number;
  repetition_penalty?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  stop?: string | string[];
  seed?: number;
  user?: string;
  tool_choice?: "none" | "auto" | "required" | { type: "function"; function: { name: string } };
  [key: string]: unknown;
}

export type QwenRegion = "singapore" | "beijing" | "hong-kong" | "tokyo" | "frankfurt" | "virginia";

export type QwenRerankValue = string | MediaInput;

export interface QwenRerankInput {
  query: QwenRerankValue;
  documents: QwenRerankValue[];
  topN?: number;
  providerOptions?: Record<string, unknown>;
  abortSignal?: AbortSignal;
  timeoutMs?: number;
  maxRetries?: number;
  retryBackoffMs?: number;
}

export interface QwenRerankResult {
  results: Array<{ index: number; document: QwenRerankValue; relevanceScore: number; providerMetadata?: Record<string, unknown> }>;
  rawResponse?: unknown;
}

export interface QwenRerankModel {
  readonly provider: "qwen";
  readonly modelId: string;
  rerank(input: QwenRerankInput): Promise<QwenRerankResult>;
}

export interface QwenMultimodalEmbeddingModel extends EmbeddingModel {
  embed(
    input: EmbedInput & {
      providerOptions?: Record<string, unknown>;
      abortSignal?: AbortSignal;
      timeoutMs?: number;
      maxRetries?: number;
      retryBackoffMs?: number;
    }
  ): Promise<EmbedResult>;
}

export interface QwenTasksClient {
  get(input: { name: string; abortSignal?: AbortSignal; timeoutMs?: number; maxRetries?: number; retryBackoffMs?: number }): Promise<PredictionOperation>;
  cancel(input: { name: string; abortSignal?: AbortSignal; timeoutMs?: number; maxRetries?: number; retryBackoffMs?: number }): Promise<PredictionOperation>;
}

export interface QwenRealtimeModelAdapter extends RealtimeModel {
  connect(config?: RealtimeSessionConfig, options?: RealtimeConnectOptions): Promise<QwenCloudRealtimeSession>;
}
export type QwenProvider = Omit<CallableProviderAdapter<LanguageModel<QwenLanguageModelOptions>>, "realtimeModel" | "imageGenerationModel"> &
  ((modelId: string) => LanguageModel<QwenLanguageModelOptions>) & {
  imageGenerationModel(modelId: "qwen-image-3.5"): QwenImage35Model;
  imageGenerationModel(modelId: string): ImageGenerationModel;
  realtimeModel(modelId: string): QwenRealtimeModelAdapter;
  fileTranscriptionModel(modelId: string): QwenFileTranscriptionModel;
  rawFetch: typeof globalThis.fetch;
  temporaryKeys: QwenTemporaryKeysClient;
  textEmbeddingModel(modelId: string): QwenTextEmbeddingModel;
  decisionModel(modelId?: string): QwenDecisionModel;
  experimentalDecisionModel(modelId?: string): import("@zhivex-ai/core").DecisionModel;
  imageTranslationModel(modelId?: string): QwenImageTranslationModel;
  worlds(modelId: QwenWorldModelId): QwenWorldsClient;
  streamingASRModel(modelId: string): QwenCloudStreamingASRModel;
  rerankModel(modelId: string): QwenRerankModel;
  multimodalEmbeddingModel(modelId: string): QwenMultimodalEmbeddingModel;
  tasks: QwenTasksClient;
  voices: QwenVoicesClient;
};

const qwenTaskBaseURLFrom = (baseURL: string) => {
  const url = new URL(baseURL);
  return `${url.protocol}//${url.host}/api/v1`;
};

const QWEN_REGION_HOSTS: Record<QwenRegion, string> = {
  singapore: "ap-southeast-1.maas.aliyuncs.com",
  beijing: "cn-beijing.maas.aliyuncs.com",
  "hong-kong": "cn-hongkong.maas.aliyuncs.com",
  tokyo: "ap-northeast-1.maas.aliyuncs.com",
  frankfurt: "eu-central-1.maas.aliyuncs.com",
  virginia: "dashscope-us.aliyuncs.com"
};

const qwenWorkspaceURLs = (workspaceId: string, region: QwenRegion) => {
  const origin =
    region === "virginia"
      ? `https://${QWEN_REGION_HOSTS[region]}`
      : `https://${workspaceId}.${QWEN_REGION_HOSTS[region]}`;
  return {
    baseURL: `${origin}/compatible-mode/v1`,
    taskBaseURL: `${origin}/api/v1`,
    realtimeURL: `${origin.replace(/^https:/, "wss:")}/api-ws/v1/realtime`
  };
};

const QWEN_REALTIME_MAX_MESSAGE_BYTES = 16 * 1024 * 1024;
const QWEN_JSON_RESPONSE_MAX_BYTES = 128 * 1024 * 1024;

const toUint8Array = async (data: string | Uint8Array | ArrayBuffer | Blob): Promise<Uint8Array> => {
  if (data instanceof Uint8Array) {
    return data;
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    return new Uint8Array(await data.arrayBuffer());
  }
  return Uint8Array.from(Buffer.from(String(data), "base64"));
};

const toBase64 = async (data: string | Uint8Array | ArrayBuffer | Blob) =>
  typeof data === "string" ? data : Buffer.from(await toUint8Array(data)).toString("base64");

const toDataURL = (data: string | Uint8Array | ArrayBuffer, mediaType: string) => {
  if (typeof data === "string" && (/^data:/i.test(data) || /^https?:\/\//i.test(data))) {
    return data;
  }

  const encoded =
    typeof data === "string"
      ? data
      : Buffer.from(data instanceof Uint8Array ? data : new Uint8Array(data)).toString("base64");
  return `data:${mediaType};base64,${encoded}`;
};

const mediaValue = (input: MediaInput) => {
  if (input.uri) {
    return input.uri;
  }
  if (input.data === undefined) {
    throw new ConfigurationError("Qwen media input requires either uri or data.");
  }
  return toDataURL(input.data, input.mediaType);
};

const QWEN_UPLOAD_MAX_BYTES = 64 * 1024 * 1024;

const rejectOversizedQwenUpload = () => {
  throw new ValidationError("Qwen file uploads must not exceed 64 MiB.");
};

/** Upper bound of Node's base64 decode, ignoring ASCII whitespace and padding. */
const estimatedDecodedBase64Bytes = (value: string) => {
  const payload = value.replace(/[\u0000-\u0020=]/g, "").length;
  return Math.floor((payload * 3) / 4);
};

const uploadFileBytes = async (data: string | Uint8Array | ArrayBuffer | Blob): Promise<Uint8Array> => {
  if (typeof data === "string") {
    if (estimatedDecodedBase64Bytes(data) > QWEN_UPLOAD_MAX_BYTES) rejectOversizedQwenUpload();
    const bytes = Uint8Array.from(Buffer.from(data, "base64"));
    if (bytes.byteLength > QWEN_UPLOAD_MAX_BYTES) rejectOversizedQwenUpload();
    return bytes;
  }
  if (data instanceof Uint8Array) {
    if (data.byteLength > QWEN_UPLOAD_MAX_BYTES) rejectOversizedQwenUpload();
    return data;
  }
  if (data instanceof ArrayBuffer) {
    if (data.byteLength > QWEN_UPLOAD_MAX_BYTES) rejectOversizedQwenUpload();
    return new Uint8Array(data);
  }
  if (data.size > QWEN_UPLOAD_MAX_BYTES) rejectOversizedQwenUpload();
  return new Uint8Array(await data.arrayBuffer());
};

// Node 18 has no global File constructor; the caller supplies the filename.
const createFileBlob = async (data: string | Uint8Array | ArrayBuffer | Blob, mediaType: string) => {
  const bytes = await uploadFileBytes(data);
  return new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: mediaType });
};

const appendQuery = (url: string, query: Record<string, string | number | undefined>) => {
  const parsed = new URL(url);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) {
      parsed.searchParams.set(key, String(value));
    }
  }
  return parsed.toString();
};

// Lone surrogates cannot be encoded as a URL path segment by encodeURIComponent.
const isQwenResourceId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value !== "." && value !== ".." &&
  !/[\\/?#\s\uD800-\uDFFF]/u.test(value);

const encodeQwenResourceId = (value: string, resource: string) => {
  if (!isQwenResourceId(value)) {
    throw new ConfigurationError(`Qwen ${resource} ID must be a non-empty opaque identifier without path separators.`);
  }

  return encodeURIComponent(value);
};

const isQwenOmniLanguageModel = (modelId: string) =>
  /^qwen3(?:\.5)?-omni-(?:plus|flash)(?:$|-)/i.test(modelId);

const isOfficialQwenSpeechAudioURL = (url: URL) =>
  !url.username &&
  !url.password &&
  /(?:^|\.)oss(?:-[a-z0-9-]+)?\.aliyuncs\.com$/i.test(url.hostname);

const parseQwenSpeechAudioURL = async (
  value: string,
  validator: QwenSpeechAudioURLValidator | undefined
) => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ProviderHTTPError("Qwen speech response contained an invalid audio download URL.", 502);
  }

  if (url.protocol !== "https:") {
    throw new ProviderHTTPError("Qwen speech audio downloads require an HTTPS URL.", 502);
  }

  const allowed = validator ? await validator(url) : isOfficialQwenSpeechAudioURL(url);
  if (!allowed) {
    throw new ProviderHTTPError("Qwen speech response contained an audio download URL rejected by the configured safety policy.", 502);
  }

  return url;
};

const downloadQwenSpeechAudio = async (
  initialURL: string,
  fetcher: typeof globalThis.fetch,
  signal: AbortSignal,
  validator: QwenSpeechAudioURLValidator | undefined,
  maxRedirects: number
) => {
  let url = await parseQwenSpeechAudioURL(initialURL, validator);

  for (let redirects = 0; ; redirects += 1) {
    const response = await fetcher(url, { method: "GET", redirect: "manual", signal });
    if (![301, 302, 303, 307, 308].includes(response.status)) {
      return response;
    }
    if (redirects >= maxRedirects) {
      throw new ProviderHTTPError(`Qwen speech audio download exceeded ${maxRedirects} redirects.`, 502);
    }

    const location = response.headers.get("location");
    if (!location) {
      throw new ProviderHTTPError("Qwen speech audio redirect did not include a Location header.", 502);
    }
    url = await parseQwenSpeechAudioURL(new URL(location, url).toString(), validator);
  }
};

const providerHeaders = (apiKey: string, providerOptions?: Record<string, unknown>) => {
  const headers: Record<string, string> = jsonHeaders(apiKey);
  const sessionCache = providerOptions?.["x-dashscope-session-cache"];
  if (sessionCache === "enable" || sessionCache === "disable") {
    headers["x-dashscope-session-cache"] = sessionCache;
  }
  return headers;
};

const stripHeaderOptions = (providerOptions: Record<string, unknown> | undefined) => {
  const next = { ...(providerOptions ?? {}) };
  delete next["x-dashscope-session-cache"];
  return next;
};

const stripResponsesRequestOptions = (providerOptions: Record<string, unknown> | undefined) => {
  const next = stripHeaderOptions(providerOptions);
  for (const key of [
    "model",
    "input",
    "stream",
    "tools",
    "tool_choice",
    "temperature",
    "reasoning",
    "previous_response_id",
    "max_output_tokens",
    "response_format",
    "tool_stream"
  ]) {
    delete next[key];
  }
  return next;
};

const modelFamily = (modelId: string) => {
  const normalized = modelId.toLowerCase();
  return normalized.replace(/^(qwen3\.8-(?:max|flash))-(?:\d{4}|\d{4}-\d{2}-\d{2})$/, "$1");
};
const isQwen38OmniFlash = (modelId: string) => modelId.toLowerCase() === "qwen3.8-omni-flash";
const isQwen38Max = (modelId: string) => modelFamily(modelId) === "qwen3.8-max";
const isQwen38Flash = (modelId: string) => modelFamily(modelId) === "qwen3.8-flash";
const isQwen38MaxPreview = (modelId: string) => modelFamily(modelId) === "qwen3.8-max-preview";
const isModernHybridModel = (modelId: string) =>
  isQwen38Max(modelId) || isQwen38Flash(modelId) || isQwen38OmniFlash(modelId) || isQwen4(modelId);
const isModernReasoningModel = (modelId: string) =>
  isModernHybridModel(modelId) || isQwen38MaxPreview(modelId);
const isQwenTokenPlanURL = (url: URL) => {
  const path = url.pathname.replace(/\/+$/, "");
  return (
    QWEN_TOKEN_PLAN_ORIGINS.has(url.origin) &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    path === "/compatible-mode/v1"
  );
};
const validateQwenPreviewBaseURL = (baseURL: string, modelId: string) => {
  let url: URL;
  try {
    url = new URL(baseURL);
  } catch {
    throw new ConfigurationError(
      `Qwen ${modelId} requires a valid QwenCloud Token Plan baseURL.`
    );
  }

  if (!isQwenTokenPlanURL(url)) {
    throw new ConfigurationError(
      `Qwen ${modelId} is Token Plan only. Configure baseURL with QWEN_TOKEN_PLAN_BASE_URL (${QWEN_TOKEN_PLAN_BASE_URL}); pay-as-you-go and workspace endpoints cannot serve this model.`
    );
  }
};
const validateQwen38ProductionBaseURL = (modelId: string, baseURL: string) => {
  let url: URL;
  try {
    url = new URL(baseURL);
  } catch {
    return;
  }
  // Plan access is model-specific; do not infer entitlement for Omni or dated snapshots.
  if (isQwenTokenPlanURL(url) && modelId !== "qwen3.8-max" && modelId !== "qwen3.8-flash") {
    throw new ConfigurationError(
      `Qwen ${modelId} requires standard Model Studio credentials and endpoints; use an explicitly supported model such as qwen3.8-max or qwen3.8-flash with Token Plan.`
    );
  }
};
const stripModernReasoningOptions = (providerOptions: Record<string, unknown>) => {
  const next = { ...providerOptions };
  delete next.enable_thinking;
  delete next.thinking_budget;
  delete next.preserve_thinking;
  delete next.reasoning_effort;
  delete next.reasoning;
  delete next.thinking_display;
  return next;
};
const supportsQwenReasoning = (modelId: string) =>
  !isQwenOmniLanguageModel(modelId) &&
  supportsQwenTools(modelId) &&
  (/^(qwen-(plus|turbo|max|flash)|qwq|qwen3|qwen3\.)/i.test(modelId) || isQwen4(modelId));
const supportsQwenVision = (modelId: string) => {
  const model = modelFamily(modelId);
  return (
    model.includes("vl") ||
    model.includes("omni") ||
    model.includes("ocr") ||
    model.includes("vision") ||
    isModernHybridModel(modelId) ||
    isQwen38MaxPreview(modelId) ||
    isQwen38Open(modelId) ||
    /^qwen3\.7-(?:plus|flash)(?:$|-)/.test(model) ||
    /^qwen3\.6-flash(?:$|-)/.test(model)
  );
};
const supportsQwenTools = (modelId: string) =>
  !isQwenTranslation(modelId) && !/(embedding|rerank|asr|tts|image|realtime|ocr|translation|character|long-context)/.test(modelFamily(modelId));
const supportsQwenFiles = (modelId: string) => /^qwen3\.5-ocr(?:$|-)/.test(modelFamily(modelId));
const supportsQwenAudioInput = (modelId: string) => /(omni|audio|asr)/.test(modelFamily(modelId));
const qwenLanguageCapabilities = (modelId: string): ModelCapabilities => {
  const thirdParty = thirdPartyCapabilities(modelId);
  if (thirdParty) return thirdParty;
  const tools = supportsQwenTools(modelId);
  const omni = isQwenOmniLanguageModel(modelId);
  const omni38 = isQwen38OmniFlash(modelId);
  const reasoning = supportsQwenReasoning(modelId);
  const modernHybrid = isModernHybridModel(modelId);
  const qwen38MaxPreview = isQwen38MaxPreview(modelId);

  return {
    ...capabilities,
    vision: supportsQwenVision(modelId),
    tools,
    ...(omni38 ? { inputMediaTypes: ["image/*", "audio/*", "video/*"] } : isQwen4(modelId) ? { inputMediaTypes: ["image/*", "video/*"] } : {}),
    structuredOutput: tools && !omni && !omni38 && !qwen38MaxPreview,
    jsonMode: tools && !omni && !omni38 && !qwen38MaxPreview,
    toolChoice: tools,
    parallelToolCalls: modernHybrid && !omni38,
    webSearch: tools && !omni || ["qwen-plus-character", "qwen-flash-character"].includes(modelId),
    files: supportsQwenFiles(modelId) || modernHybrid || isQwen38Open(modelId),
    audioInput: supportsQwenAudioInput(modelId),
    reasoning,
    reasoningEfforts: modernHybrid
      ? ["none", "minimal", "low", "medium", "high", "xhigh", "max"]
      : qwen38MaxPreview
      ? ["minimal", "low", "medium", "high", "xhigh", "max"]
      : reasoning
        ? ["none", "minimal", "low", "medium", "high"]
        : undefined,
    agentCapabilities: {
      ...capabilities.agentCapabilities!,
      supportTier: tools && !omni ? "tier-b" : "tier-c",
      durableAgent: Boolean(tools && !omni),
      toolChoiceNone: tools,
      hostedWebSearch: tools && !omni,
      hostedFileSearch: tools && !omni && !omni38,
      remoteMcp: tools && !omni && !omni38,
      codeExecution: tools && !omni && !omni38,
      webExtraction: tools && !omni && !omni38
    }
  };
};

const reasoningContentFromMessage = (message: ModelMessage) =>
  message.parts
    .filter((part) => {
      if (part.type !== "provider-data" || part.provider !== "qwen") {
        return false;
      }

      const data = part.data as Record<string, unknown>;
      return data.type === "reasoning_content" && typeof data.reasoningContent === "string";
    })
    .map((part) => (part.type === "provider-data" ? String((part.data as Record<string, unknown>).reasoningContent) : ""))
    .join("");

const jsonHeaders = (apiKey: string) => ({
  "content-type": "application/json",
  authorization: `Bearer ${apiKey}`
});

const parseJson = async (
  response: Response,
  options: {
    maxBytes?: number;
    errorBodyBytes?: number;
    endpoint?: string;
    abort?: (reason?: unknown) => void;
  } = {}
) => {
  if (!response.ok) {
    const body = await readErrorBodyWithLimit(response, options.errorBodyBytes);
    throw new ProviderHTTPError(`Qwen request failed with status ${response.status}.`, response.status, {
      responseBody: body
    });
  }

  return readJsonWithLimit<any>(response, {
    maxBytes: options.maxBytes ?? QWEN_JSON_RESPONSE_MAX_BYTES,
    provider: "qwen",
    endpoint: options.endpoint,
    abort: options.abort
  });
};

type QwenMessageContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } }
  | { type: "video_url"; video_url: { url: string } }
  | { type: "input_audio"; input_audio: { data: string; format?: string; use_multichannel?: boolean } };

const toQwenMediaURL = (data: string, mediaType: string) =>
  /^(?:https?:\/\/|data:)/i.test(data) ? data : `data:${mediaType};base64,${data}`;

const qwenAudioFormat = (part: Extract<ModelMessage["parts"][number], { type: "audio" }>) => {
  const format = part.format ?? part.mediaType.split(";")[0]!.split("/")[1];
  return format === "mpeg" ? "mp3" : format === "x-wav" ? "wav" : format;
};

const mapContentParts = (message: ModelMessage, modelId?: string) => {
  const hasMedia = message.parts.some(
    (part) =>
      part.type === "image" ||
      part.type === "audio" ||
      (part.type === "file" && part.mediaType.toLowerCase().startsWith("video/"))
  );

  const hasPartOptions = message.parts.some(part => Object.keys(qwen4PartOptions(part, modelId)).length > 0);
  if (!hasMedia && !hasPartOptions) {
    return message.parts
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("");
  }

  return message.parts.flatMap<QwenMessageContentPart>((part) => {
    if (part.type === "text") {
      return [{ type: "text", text: part.text, ...qwen4PartOptions(part, modelId) }];
    }
    if (part.type === "image") {
      return [{ type: "image_url", image_url: { url: imageInputToDataUrl(part) }, ...qwen4PartOptions(part, modelId) }];
    }
    if (part.type === "audio") {
      return [{
        type: "input_audio",
        input_audio: {
          data: toDataURL(part.data, part.mediaType),
          ...(modelId && isQwen38OmniFlash(modelId) ? {
            format: qwenAudioFormat(part),
            ...(part.providerMetadata?.use_multichannel !== undefined
              ? { use_multichannel: part.providerMetadata.use_multichannel as boolean }
              : {})
          } : {})
        }
      }];
    }
    if (part.type === "file") {
      if (!part.mediaType.toLowerCase().startsWith("video/")) {
        throw new UnsupportedFeatureError(
          'Qwen Chat Completions accepts FilePart input only for video/* media. Use ImagePart for images or Responses with a supported OCR model for documents.'
        );
      }
      return [
        {
          type: "video_url",
          video_url: { url: toQwenMediaURL(part.data, part.mediaType) },
          ...qwen4PartOptions(part, modelId)
        }
      ];
    }
    return [];
  });
};

const mapMessages = (messages: ModelMessage[], format?: ModelGenerateInput["toolResultFormat"], modelId?: string) =>
  messages.flatMap<Record<string, unknown>>((message) => {
    if (message.role === "tool") {
      return message.parts
        .filter((part) => part.type === "tool-result")
        .map((part) => ({
          role: "tool",
          tool_call_id: part.toolResult.toolCallId,
          content: JSON.stringify(format === "envelope"
            ? toolResultPayload(part.toolResult)
            : part.toolResult.isError ? part.toolResult.error : part.toolResult.output)
        }));
    }

    const toolCalls = message.parts
      .filter((part) => part.type === "tool-call")
      .map((part) => ({
        id: part.toolCall.id,
        type: "function",
        function: {
          name: part.toolCall.name,
          arguments: JSON.stringify(part.toolCall.input)
        }
      }));

    const payload: Record<string, unknown> = {
      role: message.role,
      content: mapContentParts(message, modelId)
    };

    const reasoningContent = reasoningContentFromMessage(message);
    if (reasoningContent) {
      payload.reasoning_content = reasoningContent;
    }

    const encryptedContent = encryptedReasoningFromMessage(message);
    if (encryptedContent) payload.encrypted_content = encryptedContent;

    if (toolCalls.length) {
      payload.tool_calls = toolCalls;
    }

    return [payload];
  });

const mapChatTools = (tools: ModelGenerateInput["tools"]) =>
  tools
    ? (() => {
        const toolDefinitions = Object.values(tools);
        const callableTools = toolDefinitions.filter(isCallableToolDefinition);
        if (callableTools.length !== toolDefinitions.length) {
          throw new UnsupportedFeatureError('Provider "qwen" does not support hosted tools.');
        }

        return callableTools.map((tool) => ({
          type: "function",
          function: {
            name: tool.name,
            description: tool.description,
            parameters: toolInputJsonSchema(tool.schema)
          }
        }));
      })()
    : undefined;

const mapResponsesTools = (tools: ModelGenerateInput["tools"]) =>
  tools
    ? Object.values(tools).map((tool) => {
        if (isCallableToolDefinition(tool)) {
          return {
            type: "function",
            name: tool.name,
            description: tool.description,
            parameters: toolInputJsonSchema(tool.schema)
          };
        }

        if (tool.provider && tool.provider !== "qwen") {
          throw new UnsupportedFeatureError(
            `Provider "qwen" does not support hosted tools declared for provider "${tool.provider}".`
          );
        }

        return {
          type: tool.type,
          ...(tool.config && typeof tool.config === "object" ? tool.config : {})
        };
      })
    : undefined;

const mapChatToolChoice = (toolChoice: ModelGenerateInput["toolChoice"]) => {
  if (!toolChoice) {
    return undefined;
  }

  if (typeof toolChoice === "string") {
    return toolChoice;
  }

  return {
    type: "function",
    function: {
      name: toolChoice.toolName
    }
  };
};

const mapResponsesToolChoice = (
  toolChoice: ModelGenerateInput["toolChoice"],
  tools: ModelGenerateInput["tools"]
) => {
  if (!toolChoice) {
    return undefined;
  }

  if (typeof toolChoice === "string") {
    if (toolChoice === "required" && Object.keys(tools ?? {}).length !== 1) {
      throw new UnsupportedFeatureError(
        'Qwen Responses supports toolChoice "required" only when exactly one tool is provided.'
      );
    }
    return toolChoice;
  }

  return {
    type: "allowed_tools",
    mode: "required",
    tools: [{ type: "function", name: toolChoice.toolName }]
  };
};

const mapStructuredOutput = (modelId: string, input: ModelGenerateInput) => {
  if (!input.structuredOutput || input.structuredOutput.mode !== "native") {
    return undefined;
  }

  if (isQwen38Flash(modelId) || isQwen4(modelId)) {
    return {
      type: "json_schema",
      json_schema: {
        name: input.structuredOutput.name ?? "response",
        strict: true,
        schema: toolInputJsonSchema(input.structuredOutput.schema)
      }
    };
  }

  return { type: "json_object" };
};

const withStructuredOutputMessages = (modelId: string, input: ModelGenerateInput) => {
  if (!input.structuredOutput || input.structuredOutput.mode !== "native") {
    return input.messages;
  }
  if (isQwen38Flash(modelId) || isQwen4(modelId)) {
    return input.messages;
  }

  const schema = JSON.stringify(toolInputJsonSchema(input.structuredOutput.schema));
  return [
    {
      role: "system" as const,
      parts: [
        {
          type: "text" as const,
          text: `Return only valid JSON matching this JSON Schema: ${schema}`
        }
      ]
    },
    ...input.messages
  ];
};

const hasPreservedReasoning = (messages: ModelMessage[]) =>
  messages.some((message) => message.role === "assistant" && reasoningContentFromMessage(message));

const mapModernChatReasoningEffort = (modelId: string, effort: unknown) => {
  if (isQwen4Max(modelId) && (effort === "medium" || effort === "high")) return "high" as const;
  switch (effort) {
    case undefined:
      return undefined;
    case "minimal":
    case "low":
      return "low" as const;
    case "medium":
      return "medium" as const;
    case "high":
    case "xhigh":
    case "max":
      return "xhigh" as const;
    case "none":
      if (isQwen38MaxPreview(modelId)) {
        throw new UnsupportedFeatureError(
          'Qwen model "qwen3.8-max-preview" is thinking-only and does not support reasoning effort "none".'
        );
      }
      return undefined;
    default:
      throw new ConfigurationError(
        `Qwen ${modelId} reasoning effort must be low, medium, or xhigh (or a documented OpenAI alias), not "${String(effort)}".`
      );
  }
};

const validateQwenToolStream = (
  modelId: string,
  providerOptions: QwenLanguageModelOptions,
  streaming: boolean
) => {
  if (providerOptions.tool_stream === true && !streaming) {
    throw new ConfigurationError(
      `Qwen ${modelId} tool_stream requires streamText(); it cannot be used with generateText() or generateObject().`
    );
  }
};

const validateModernRequest = (
  modelId: string,
  input: ModelGenerateInput,
  providerOptions: QwenLanguageModelOptions
) => {
  if (isQwen38OmniFlash(modelId)) {
    const modalities = providerOptions.modalities;
    if (providerOptions.audio !== undefined || (modalities !== undefined &&
        (!Array.isArray(modalities) || modalities.length !== 1 || modalities[0] !== "text"))) {
      throw new UnsupportedFeatureError("Qwen3.8-Omni-Flash HTTP supports text output only.");
    }
    if (input.structuredOutput?.mode === "native" || providerOptions.response_format !== undefined) {
      throw new UnsupportedFeatureError("Qwen3.8-Omni-Flash native structured output is not certified; use prompted structured output.");
    }
    for (const tool of Object.values(input.tools ?? {})) {
      if (!isCallableToolDefinition(tool) && (tool.type !== "web_search" ||
          (tool.provider !== undefined && tool.provider !== "qwen") ||
          (tool.config && typeof tool.config === "object" && "type" in tool.config && tool.config.type !== "web_search"))) {
        throw new UnsupportedFeatureError("Qwen3.8-Omni-Flash supports only web_search as a hosted Responses tool.");
      }
    }
    for (const message of input.messages) {
      for (const part of message.parts) {
        if ((part.type === "audio" || part.type === "file") && message.role !== "user") {
          throw new UnsupportedFeatureError("Qwen3.8-Omni-Flash audio/video input is allowed only in user messages.");
        }
        if (part.type === "audio" && part.providerMetadata?.use_multichannel !== undefined &&
            typeof part.providerMetadata.use_multichannel !== "boolean") {
          throw new ConfigurationError("Qwen use_multichannel must be a boolean.");
        }
      }
    }
  }
  if (isQwen4(modelId)) validateQwen4(modelId, input, providerOptions);
  const sharedEffort = input.reasoning?.effort;
  const providerEffort = providerOptions.reasoning_effort ?? (isQwen4(modelId) ? providerOptions.reasoning?.effort : undefined);
  const sharedBudget = input.reasoning?.budgetTokens;
  const providerBudget = providerOptions.thinking_budget;

  if (
    isQwen38MaxPreview(modelId) &&
    (providerOptions.enable_thinking === false || providerEffort === "none")
  ) {
    throw new UnsupportedFeatureError(
      'Qwen model "qwen3.8-max-preview" is thinking-only; thinking cannot be disabled.'
    );
  }
  if (providerOptions.preserve_thinking === false) {
    throw new ConfigurationError(
      `Qwen model "${modelId}" requires preserve_thinking so historical reasoning_content is retained.`
    );
  }
  if (sharedEffort !== undefined && providerEffort !== undefined) {
    throw new ConfigurationError(
      `Configure ${modelId} reasoning effort with either reasoning.effort or providerOptions.reasoning_effort, not both.`
    );
  }
  if (sharedBudget !== undefined && providerBudget !== undefined) {
    throw new ConfigurationError(
      `Configure ${modelId} thinking budget with either reasoning.budgetTokens or providerOptions.thinking_budget, not both.`
    );
  }

  const effort = sharedEffort ?? providerEffort;
  const budget = sharedBudget ?? providerBudget;
  if (effort !== undefined && budget !== undefined) {
    throw new ConfigurationError(
      `Qwen ${modelId} does not allow reasoning_effort and thinking_budget in the same request.`
    );
  }
  mapModernChatReasoningEffort(modelId, effort);

  if (
    providerBudget !== undefined &&
    (!Number.isInteger(providerBudget) || providerBudget < 0 || providerBudget > 262_144)
  ) {
    throw new ConfigurationError(
      `Qwen ${modelId} thinking_budget must be an integer between 0 and 262144.`
    );
  }
  if (sharedBudget !== undefined && sharedBudget > 262_144) {
    throw new ConfigurationError(
      `Qwen ${modelId} reasoning.budgetTokens cannot exceed 262144.`
    );
  }

  if (
    isModernHybridModel(modelId) &&
    providerOptions.enable_thinking === false &&
    ((effort !== undefined && effort !== "none") || budget !== undefined)
  ) {
    throw new ConfigurationError(
      `Qwen ${modelId} cannot disable thinking while also configuring a reasoning effort or thinking budget.`
    );
  }
  if (
    isModernHybridModel(modelId) &&
    providerOptions.enable_thinking === true &&
    effort === "none"
  ) {
    throw new ConfigurationError(
      `Qwen ${modelId} cannot enable thinking with reasoning effort "none".`
    );
  }

  const thinkingEnabled =
    isQwen38MaxPreview(modelId) ||
    !(effort === "none" || providerOptions.enable_thinking === false);
  if (thinkingEnabled && (input.toolChoice === "required" || typeof input.toolChoice === "object")) {
    throw new UnsupportedFeatureError(
      `Qwen ${modelId} supports toolChoice "required" or a named tool only when thinking is disabled.`
    );
  }

  if (
    isModernHybridModel(modelId) &&
    input.messages.some((message) =>
      message.parts.some(
        (part) => part.type === "file" && !part.mediaType.toLowerCase().startsWith("video/")
      )
    )
  ) {
    throw new UnsupportedFeatureError(
      `Qwen ${modelId} FilePart input is reserved for video/* media. Use ImagePart for images.`
    );
  }
};

const mapChatReasoning = (
  modelId: string,
  input: ModelGenerateInput,
  providerOptions: QwenLanguageModelOptions
) => {
  if (thirdPartyProfile(modelId)) return thirdPartyReasoning(modelId, input, providerOptions, "chat");
  if (isModernReasoningModel(modelId)) {
    const display = isQwen4Max(modelId) && (providerOptions.thinking_display === "summarized" || providerOptions.reasoning?.summary === "auto") ? { thinking_display: "summarized", enable_thinking: true } : {};
    const rawEffort = input.reasoning?.effort ?? providerOptions.reasoning_effort ?? (isQwen4(modelId) ? providerOptions.reasoning?.effort : undefined);
    const thinkingDisabled = rawEffort === "none" || providerOptions.enable_thinking === false;
    if (thinkingDisabled) {
      return {
        enable_thinking: false,
        ...(isQwen38OmniFlash(modelId) ? { reasoning_effort: "none" } : {}),
        preserve_thinking: true
      };
    }

    const effort = mapModernChatReasoningEffort(
      modelId,
      input.reasoning?.effort ?? providerOptions.reasoning_effort ?? (isQwen4(modelId) ? providerOptions.reasoning?.effort : undefined)
    );
    const budget = input.reasoning?.budgetTokens ?? providerOptions.thinking_budget;
    return {
      ...(effort ? { reasoning_effort: effort } : {}),
      ...(budget !== undefined ? { thinking_budget: budget } : {}),
      ...(providerOptions.enable_thinking === true && effort === undefined && budget === undefined
        ? { enable_thinking: true }
        : {}),
      preserve_thinking: true,
      ...display
    };
  }

  if (!input.reasoning) {
    return undefined;
  }

  return {
    enable_thinking: input.reasoning.effort === "none" ? false : true,
    ...(input.reasoning.effort !== "none" && input.reasoning.budgetTokens !== undefined
      ? { thinking_budget: input.reasoning.budgetTokens }
      : {}),
    ...(hasPreservedReasoning(input.messages) ? { preserve_thinking: true } : {})
  };
};

const mapResponsesReasoning = (
  modelId: string,
  input: ModelGenerateInput,
  providerOptions: QwenLanguageModelOptions
) => {
  if (thirdPartyProfile(modelId)) return thirdPartyReasoning(modelId, input, providerOptions, "responses");
  const effort = input.reasoning?.effort ?? providerOptions.reasoning_effort ?? (isQwen4(modelId) ? providerOptions.reasoning?.effort : undefined);
  const resolvedEffort =
    isModernHybridModel(modelId) &&
    providerOptions.enable_thinking === false &&
    effort === undefined
      ? "none"
      : effort;
  const summary = isQwen4Max(modelId) ? providerOptions.reasoning?.summary ?? (providerOptions.thinking_display === "summarized" ? "auto" : undefined) : undefined;
  if (!resolvedEffort && !summary) {
    return undefined;
  }

  return {
    reasoning: {
      ...(summary ? { summary } : {}),
      effort: isQwen38MaxPreview(modelId)
        ? mapModernChatReasoningEffort(modelId, resolvedEffort)
        : isModernHybridModel(modelId)
          ? resolvedEffort
          : resolvedEffort === "low"
          ? "minimal"
          : resolvedEffort
    }
  };
};

const mapResponsesUsage = (usage: any) =>
  usage
    ? {
        inputTokens: usage.input_tokens,
        cachedInputTokens: usage.input_tokens_details?.cached_tokens,
        ...(usage.input_tokens_details?.cache_write_tokens !== undefined ? { cacheWriteTokens: usage.input_tokens_details.cache_write_tokens } : {}),
        outputTokens: usage.output_tokens,
        reasoningTokens: usage.output_tokens_details?.reasoning_tokens,
        totalTokens: usage.total_tokens
      }
    : undefined;

const mapChatUsage = (usage: any) =>
  usage
    ? {
        inputTokens: usage.prompt_tokens,
        cachedInputTokens: usage.prompt_tokens_details?.cached_tokens ?? usage.input_tokens_details?.cached_tokens,
        ...((usage.prompt_tokens_details?.cache_write_tokens ?? usage.input_tokens_details?.cache_write_tokens) !== undefined ? { cacheWriteTokens: usage.prompt_tokens_details?.cache_write_tokens ?? usage.input_tokens_details.cache_write_tokens } : {}),
        outputTokens: usage.completion_tokens,
        reasoningTokens: usage.completion_tokens_details?.reasoning_tokens ?? usage.output_tokens_details?.reasoning_tokens,
        totalTokens: usage.total_tokens
      }
    : undefined;

const hasHostedTools = (tools: ModelGenerateInput["tools"]) =>
  Object.values(tools ?? {}).some((tool) => !isCallableToolDefinition(tool));

const hasMessagePart = (messages: ModelMessage[], type: "audio" | "file") =>
  messages.some((message) => message.parts.some((part) => part.type === type));

const hasVideoInput = (messages: ModelMessage[]) =>
  messages.some((message) =>
    message.parts.some(
      (part) => part.type === "file" && part.mediaType.toLowerCase().startsWith("video/")
    )
  );

const hasNonVideoFileInput = (messages: ModelMessage[]) =>
  messages.some((message) =>
    message.parts.some(
      (part) => part.type === "file" && !part.mediaType.toLowerCase().startsWith("video/")
    )
  );

// Only documented Responses families may send a bounded output request.
const responsesOutputLimitFamilies = new Set([
  "qwen4-35b-a3b", "qwen4-max", "qwen4-max-preview", "qwen3.8-max", "qwen3.8-flash", "qwen3.8-omni-flash", "qwen3.8-2.4t-a95b", "qwen3.8-27b",
  "qwen3.7-max", "qwen3.7-max-preview", "qwen3.7-plus", "qwen3.7-flash",
  "qwen3.6-plus", "qwen3.6-flash", "qwen3.6-35b-a3b", "qwen3-max",
  "qwen3.5-plus", "qwen3.5-flash", "qwen3.5-397b-a17b", "qwen3.5-122b-a10b", "qwen3.5-27b", "qwen3.5-35b-a3b"
]);
const supportsResponsesOutputLimit = (modelId: string) =>
  responsesOutputLimitFamilies.has(modelId.toLowerCase().replace(/-\d{4}(?:-\d{2}-\d{2})?$/, "")) ||
  thirdPartyProfile(modelId)?.responses === true;

const responsesOutputLimit = (modelId: string, input: ModelGenerateInput, options: QwenLanguageModelOptions) => {
  const value = input.maxTokens ?? options.max_output_tokens;
  if (input.maxTokens !== undefined && options.max_output_tokens !== undefined && input.maxTokens !== options.max_output_tokens) {
    throw new ConfigurationError("Qwen maxTokens and max_output_tokens must agree.");
  }
  if (value === undefined) return undefined;
  if (!supportsResponsesOutputLimit(modelId)) throw new UnsupportedFeatureError(`Qwen Responses output limits are not supported for model "${modelId}".`);
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 16) {
    throw new ConfigurationError("Qwen Responses maxTokens/max_output_tokens must be a safe integer of at least 16.");
  }
  return value;
};

const resolveApiMode = (
  modelId: string,
  requestedMode: QwenLanguageModelOptions["apiMode"],
  input: ModelGenerateInput,
  providerOptions: QwenLanguageModelOptions
): "responses" | "chat" => {
  if (providerOptions.max_tool_calls !== undefined) throw new UnsupportedFeatureError("Qwen max_tool_calls is not verified as an effective hosted-tool limit.");
  for (const tool of Object.values(input.tools ?? {})) {
    if (!isCallableToolDefinition(tool) && tool.type === "web_search" && tool.config && typeof tool.config === "object" &&
      ("max_tool_calls" in tool.config || "max_uses" in tool.config)) throw new UnsupportedFeatureError("Qwen web_search tool-call limits are not verified on Responses.");
  }
  if (isQwenTranslation(modelId) || isQwenCharacter(modelId)) return "chat";
  const videoInput = hasVideoInput(input.messages);
  if (videoInput && !isModernHybridModel(modelId) && !isQwen38Open(modelId)) {
    throw new UnsupportedFeatureError(
      `Qwen model "${modelId}" does not support video FilePart input through this adapter.`
    );
  }

  const omni38 = isQwen38OmniFlash(modelId);
  // Live QwenCloud GLM 5.2 Responses rejects function-result continuation
  // internally (function_call.arguments becomes a dict). Chat supports the loop.
  const glmCallableTools = modelId === "glm-5.2" &&
    (Object.values(input.tools ?? {}).some(isCallableToolDefinition) ||
      input.messages.some(message => message.parts.some(part => part.type === "tool-call" || part.type === "tool-result")));
  if (glmCallableTools && requestedMode === "responses") {
    throw new UnsupportedFeatureError('QwenCloud glm-5.2 callable tools require apiMode "chat" or "auto" because Responses function continuation is unavailable.');
  }
  const needsResponses = hasHostedTools(input.tools) || hasNonVideoFileInput(input.messages) || providerOptions.max_output_tokens !== undefined;
  // Qwen Responses documents only text.format.type="text"; live Qwen4 requests
  // echo json_schema but can return fenced, invalid JSON even with strict=true.
  if (input.structuredOutput?.mode === "native" && (requestedMode === "responses" || needsResponses)) {
    throw new UnsupportedFeatureError(
      'Qwen native structured output requires Chat Completions and cannot be combined with Responses-only features. Use mode "prompted" for locally validated JSON with Responses or hosted tools.'
    );
  }
  const needsChat =
    glmCallableTools ||
    (input.maxTokens !== undefined && (!supportsResponsesOutputLimit(modelId) ||
      (requestedMode === "auto" && !hasHostedTools(input.tools) && !hasNonVideoFileInput(input.messages) && providerOptions.max_output_tokens === undefined))) ||
    input.reasoning?.budgetTokens !== undefined ||
    providerOptions.thinking_budget !== undefined ||
    providerOptions.tool_stream === true ||
    (isQwen4(modelId) && providerOptions.response_format !== undefined) ||
    input.structuredOutput?.mode === "native" ||
    (!omni38 && (hasMessagePart(input.messages, "audio") || videoInput && !isQwen4(modelId)));

  if (needsChat && needsResponses) {
    throw new UnsupportedFeatureError(
      "Qwen cannot combine Responses-only hosted/file inputs with Chat-only options (including maxTokens on unsupported models), audio, video, reasoning budgets, structured output, or tool streaming."
    );
  }

  if (isQwenOmniLanguageModel(modelId)) {
    if (requestedMode === "responses" || needsResponses) {
      throw new UnsupportedFeatureError(
        "Qwen Omni uses streaming Chat Completions and does not support Responses hosted tools or file inputs."
      );
    }
    return "chat";
  }

  if (requestedMode === "responses" && needsChat) {
    throw new UnsupportedFeatureError(
      'Qwen Responses does not process maxTokens, audio/video input, reasoning budgets, native structured output, or tool_stream; use apiMode "chat" or "auto".'
    );
  }
  if (requestedMode === "chat" && needsResponses) {
    throw new UnsupportedFeatureError('Qwen Chat Completions does not support Responses hosted tools or OCR file inputs.');
  }

  if (requestedMode === "responses" || requestedMode === "chat") {
    return requestedMode;
  }
  return needsChat || thirdPartyProfile(modelId)?.responses === false ? "chat" : "responses";
};

type QwenToolCallIdClassification =
  | { kind: "stable"; id: string }
  | { kind: "missing" | "transient" };

const classifyToolCallId = (value: unknown): QwenToolCallIdClassification => {
  if (typeof value === "number" && Number.isFinite(value)) {
    return { kind: "transient" };
  }
  if (typeof value !== "string") {
    return { kind: "missing" };
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return { kind: "missing" };
  }
  if (/^\d+$/.test(trimmed)) {
    return { kind: "transient" };
  }
  return { kind: "stable", id: value };
};

const stableToolCallId = (value: unknown) => {
  const classification = classifyToolCallId(value);
  return classification.kind === "stable" ? classification.id : undefined;
};

const qwenResponsesProviderCallId = (value: unknown) =>
  typeof value === "string" && value.trim().length > 0 ? value : undefined;

const existingToolCallIds = (messages: readonly ModelMessage[]) => new Set(messages.flatMap((message) =>
  message.parts.flatMap((part) => part.type === "tool-call" ? [part.toolCall.id] : [])
));

const nextFallbackToolCallGeneration = (
  surface: "chat" | "responses",
  input: ModelGenerateInput<QwenLanguageModelOptions>,
  seenIds: ReadonlySet<string>
) => {
  const prefix = `qwen-${surface}-tool-`;
  let generation = input.messages.length;
  for (const id of seenIds) {
    if (!id.startsWith(prefix)) continue;
    const separator = id.indexOf("-", prefix.length);
    if (separator < 0) continue;
    const generationText = id.slice(prefix.length, separator);
    if (!generationText) continue;
    const retainedGeneration = Number(generationText);
    if (Number.isSafeInteger(retainedGeneration) && retainedGeneration >= generation) {
      generation = retainedGeneration + 1;
    }
  }
  return generation;
};

const fallbackToolCallId = (
  surface: "chat" | "responses",
  generation: number,
  index: number | string
) => `qwen-${surface}-tool-${generation}-${index}`;

class QwenToolCallIdError extends ValidationError {
  readonly diagnosticCode = "QWEN_DUPLICATE_TOOL_CALL_ID" as const;

  constructor() {
    super("Qwen returned a duplicate tool-call id.");
    this.name = "QwenToolCallIdError";
  }
}

const resolveToolCallId = (
  candidates: readonly unknown[],
  fallback: string | (() => string),
  seenIds: Set<string>
) => {
  const candidate = candidates.map(stableToolCallId).find((value) => value !== undefined);
  const id = candidate ?? (typeof fallback === "function" ? fallback() : fallback);
  if (seenIds.has(id)) {
    throw new QwenToolCallIdError();
  }
  seenIds.add(id);
  return id;
};

const parseAssistantMessage = (
  message: any,
  input: ModelGenerateInput<QwenLanguageModelOptions>
): ModelMessage => {
  const seenIds = existingToolCallIds(input.messages);
  const fallbackGeneration = nextFallbackToolCallGeneration("chat", input, seenIds);
  return {
    role: "assistant",
    parts: [
      ...(typeof message.encrypted_content === "string" && message.encrypted_content
        ? [providerDataPart("qwen", { type: "encrypted_content", encryptedContent: message.encrypted_content })] : []),
      ...(typeof message.reasoning_content === "string" && message.reasoning_content
        ? [providerDataPart("qwen", { type: "reasoning_content", reasoningContent: message.reasoning_content })]
        : []),
      ...(typeof message.content === "string" && message.content
        ? [{ type: "text", text: message.content } as const]
        : []),
      ...((message.tool_calls ?? []).map((call: any, index: number) => ({
        type: "tool-call" as const,
        toolCall: {
          id: resolveToolCallId(
            [call.id],
            fallbackToolCallId("chat", fallbackGeneration, index),
            seenIds
          ),
          name: call.function.name,
          input: JSON.parse(call.function.arguments ?? "{}")
        }
      })) ?? [])
    ]
  };
};

const getProviderResponseId = (messages: ModelMessage[]) => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== "assistant") {
      continue;
    }

    const providerData = message.parts.find(
      (part) =>
        part.type === "provider-data" &&
        part.provider === "qwen" &&
        part.data &&
        typeof part.data === "object" &&
        typeof (part.data as Record<string, unknown>).responseId === "string"
    );

    if (providerData?.type === "provider-data") {
      return {
        responseId: (providerData.data as { responseId: string }).responseId,
        index
      };
    }
  }

  return undefined;
};

const serializeResponsesToolOutput = (message: ModelMessage, format?: ModelGenerateInput["toolResultFormat"]) =>
  message.parts
    .filter((part): part is Extract<ModelMessage["parts"][number], { type: "tool-result" }> => part.type === "tool-result")
    .map((part) => {
      const providerCallId = part.toolResult.providerMetadata?.qwenResponsesCallId;
      return {
        type: "function_call_output",
        call_id:
          typeof providerCallId === "string" && providerCallId.trim().length > 0
            ? providerCallId
            : part.toolResult.toolCallId,
        output: JSON.stringify(format === "envelope" ? toolResultPayload(part.toolResult) : part.toolResult.isError ? part.toolResult.error : part.toolResult.output ?? null)
      };
    });

const toResponsesInput = (messages: ModelMessage[], format?: ModelGenerateInput["toolResultFormat"], modelId?: string) => {
  const input: Array<Record<string, unknown>> = [];

  for (const message of messages) {
    if (message.role === "tool") {
      input.push(...serializeResponsesToolOutput(message, format));
      continue;
    }

    const content: Array<Record<string, unknown>> = [];
    for (const part of message.parts) {
      switch (part.type) {
        case "text":
          content.push({ type: "input_text", text: part.text, ...qwen4PartOptions(part, modelId) });
          break;
        case "image":
          content.push({ type: "input_image", image_url: imageInputToDataUrl(part), ...qwen4PartOptions(part, modelId) });
          break;
        case "audio":
          if (modelId && isQwen38OmniFlash(modelId)) {
            content.push({ type: "input_audio", audio_url: toDataURL(part.data, part.mediaType),
              format: qwenAudioFormat(part),
              ...(part.providerMetadata?.use_multichannel !== undefined ? { use_multichannel: part.providerMetadata.use_multichannel } : {}) });
          } else {
            throw new UnsupportedFeatureError("This Qwen model does not support Responses audio input.");
          }
          break;
        case "file":
          if (modelId && (isQwen38OmniFlash(modelId) || isQwen4(modelId)) && part.mediaType.toLowerCase().startsWith("video/")) {
            content.push({ type: "input_video", video_url: toQwenMediaURL(part.data, part.mediaType), ...qwen4PartOptions(part, modelId) });
            break;
          }
          if (!/^https?:\/\//i.test(part.data)) {
            throw new UnsupportedFeatureError(
              "Qwen Responses file input requires a public HTTP(S) file URL; DashScope Files IDs are reserved for batch jobs."
            );
          }
          content.push({
            type: "input_file",
            file_url: part.data,
            ...(part.filename ? { filename: part.filename } : {})
          });
          break;
        case "tool-call":
          if (message.role === "assistant") {
            input.push({
              type: "function_call",
              call_id: part.toolCall.id,
              name: part.toolCall.name,
              arguments: JSON.stringify(part.toolCall.input)
            });
          }
          break;
        case "provider-data":
          if (
            message.role === "assistant" &&
            part.provider === "qwen" &&
            part.data &&
            typeof part.data === "object" &&
            typeof (part.data as Record<string, unknown>).type === "string" &&
            !["response.annotations", "hosted-tool-usage", "reasoning_content", "reasoning_summary", "encrypted_content"].includes(String((part.data as Record<string, unknown>).type))
          ) {
            input.push(part.data as Record<string, unknown>);
          }
          break;
      }
    }

    if (content.length) {
      input.push({
        role: message.role,
        content
      });
    }
  }

  return input;
};

const parseResponsesProviderData = (item: unknown) => {
  if (!item || typeof item !== "object") {
    return undefined;
  }

  const typedItem = item as Record<string, unknown>;
  if (typeof typedItem.type !== "string" || ["message", "function_call"].includes(typedItem.type)) {
    return undefined;
  }

  return item as JsonValue;
};

class QwenResponseError extends Error {
  readonly diagnosticCode = "QWEN_RESPONSE_FAILED" as const;

  constructor() {
    super("Qwen Responses generation failed.");
    this.name = "QwenResponseError";
  }
}

// Never retain provider arguments or parser causes in diagnostics.
const qwenResponsesToolCallError = (
  reason: ConstructorParameters<typeof ProviderToolCallError>[0]["reason"],
  usage?: ReturnType<typeof mapResponsesUsage>,
  effectsPossible = false
) => new ProviderToolCallError({
  provider: "qwen", transport: "responses", diagnosticCode: "QWEN_RESPONSES_TOOL_CALL_INVALID",
  reason, usage, effectsPossible, retryable: false
});

class QwenStreamEventError extends Error {
  readonly provider = "qwen";
  readonly diagnosticCode = "QWEN_SSE_EVENT_INVALID";
  readonly retryable = false;
  constructor(readonly transport: "responses" | "chat", readonly reason: "invalid_json" | "invalid_event") {
    super("Qwen stream event could not be parsed safely.");
    this.name = "QwenStreamEventError";
  }
}

const parseQwenStreamEvent = (data: string, transport: "responses" | "chat") => {
  let event: any;
  try { event = JSON.parse(data); }
  catch { throw new QwenStreamEventError(transport, "invalid_json"); }
  if (!event || typeof event !== "object" || Array.isArray(event) || (transport === "responses" && typeof event.type !== "string")) {
    throw new QwenStreamEventError(transport, "invalid_event");
  }
  return event;
};

const parseQwenResponsesArguments = (
  raw: unknown,
  usage?: ReturnType<typeof mapResponsesUsage>,
  effectsPossible = false
): Record<string, JsonValue> => {
  const failure = (reason: ConstructorParameters<typeof ProviderToolCallError>[0]["reason"]) =>
    qwenResponsesToolCallError(reason, usage, effectsPossible);
  if (typeof raw !== "string") throw failure("incomplete_arguments");
  if (!raw.trim()) throw failure("empty_arguments");
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw failure("invalid_json"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw failure("invalid_json");
  return value as Record<string, JsonValue>;
};

const parseResponsesAssistantMessage = (
  json: any,
  input: ModelGenerateInput<QwenLanguageModelOptions>
): ModelMessage => {
  if (json.status === "failed" || json.error) throw new QwenResponseError();
  const parts: ModelMessage["parts"] = [];
  const seenIds = existingToolCallIds(input.messages);
  const fallbackGeneration = nextFallbackToolCallGeneration("responses", input, seenIds);

  const usage = mapResponsesUsage(json.usage);
  const effectsPossible = Object.values(input.tools ?? {}).some(tool => !isCallableToolDefinition(tool)) || (json.output ?? []).some((item: any) => parseResponsesProviderData(item) !== undefined);
  if (json.status === "incomplete" && (json.output ?? []).some((item: any) => item?.type === "function_call")) {
    throw qwenResponsesToolCallError("response_incomplete", usage, effectsPossible);
  }
  const collectAnnotations = createAnnotationCollector();
  for (const [index, item] of (json.output ?? []).entries()) {
    if (item?.type === "message") {
      for (const [contentIndex, content] of (item.content ?? []).entries()) {
        const data = collectAnnotations(content, index, contentIndex, item.id);
        if (data) parts.push(providerDataPart("qwen", data));
        if (typeof content?.text === "string" && content.text) {
          parts.push({ type: "text", text: content.text });
        }
      }
      continue;
    }

    if (item?.type === "function_call") {
      if (typeof item.name !== "string" || !item.name.trim()) {
        throw qwenResponsesToolCallError("inconsistent_metadata", usage, effectsPossible);
      }
      const providerCallId = qwenResponsesProviderCallId(item.call_id);
      const id = resolveToolCallId(
        [item.call_id, item.id],
        fallbackToolCallId("responses", fallbackGeneration, index),
        seenIds
      );
      parts.push({
        type: "tool-call",
        toolCall: {
          id,
          name: item.name,
          input: parseQwenResponsesArguments(item.arguments, usage, effectsPossible),
          ...(providerCallId !== undefined && providerCallId !== id
            ? { providerMetadata: { qwenResponsesCallId: providerCallId } }
            : {})
        }
      });
      continue;
    }

    const providerData = parseResponsesProviderData(item);
    if (providerData) {
      parts.push(providerDataPart("qwen", providerData));
    }
  }

  if (!parts.some((part) => part.type === "text") && typeof json.output_text === "string" && json.output_text) {
    parts.push({ type: "text", text: json.output_text });
  }

  if (typeof json.id === "string") {
    parts.push(providerDataPart("qwen", { responseId: json.id }));
  }

  return {
    role: "assistant",
    parts
  };
};

const normalizeResponsesFinishReason = (status: string | undefined, hasToolCalls: boolean) => {
  if (hasToolCalls) {
    return "tool-calls" as const;
  }

  if (status === "completed") {
    return "stop" as const;
  }

  if (status === "incomplete") return "length" as const;

  if (status === "failed") {
    return "error" as const;
  }

  return normalizeFinishReason(status);
};

const streamResponses = async function* (
  response: Response,
  input: ModelGenerateInput<QwenLanguageModelOptions>,
  modelId?: string
): AsyncGenerator<StreamEvent, void, undefined> {
  type ToolBuffer = {
    itemId?: string;
    callId?: string;
    providerCallId?: string;
    fallbackId: string;
    name: string;
    args: string;
    done: boolean;
  };
  const attemptId = randomUUID();
  const searchEnabled = Object.values(input.tools ?? {}).some(t => !isCallableToolDefinition(t) && t.type === "web_search");
  if (searchEnabled) yield { type: "provider-data", provider: "qwen", data: qwenSearchUsage(attemptId) };
  const collectAnnotations = createAnnotationCollector();
  const providerDataSnapshots = new Map<string, string>();
  const reasoningSnapshots = new Map<string, JsonValue>();
  const collectProviderData = (item: unknown, outputIndex: unknown) => {
    const data = parseResponsesProviderData(item);
    if (!data) return undefined;
    const typedItem = item as Record<string, unknown>;
    const key = JSON.stringify([typedItem.type, typeof typedItem.id === "string" ? typedItem.id : outputIndex]);
    if (modelId && isQwen4(modelId) && typedItem.type === "reasoning") {
      reasoningSnapshots.set(typeof outputIndex === "number" ? `output:${outputIndex}` : key, data);
      return undefined;
    }
    const snapshot = JSON.stringify(data);
    if (providerDataSnapshots.get(key) === snapshot) return undefined;
    providerDataSnapshots.set(key, snapshot);
    return data;
  };
  const toolBuffers = new Map<string, ToolBuffer>();
  const toolBufferAliases = new Map<string, string>();
  const seenIds = existingToolCallIds(input.messages);
  const fallbackGeneration = nextFallbackToolCallGeneration("responses", input, seenIds);
  let terminal: any;
  let effectsPossible = Object.values(input.tools ?? {}).some(tool => !isCallableToolDefinition(tool));
  let invalidMetadata = false;

  const mergeMetadata = (buffer: ToolBuffer, itemId: unknown, callId: unknown, name?: unknown) => {
    const nextItemId = qwenResponsesProviderCallId(itemId);
    const nextCallId = qwenResponsesProviderCallId(callId);
    const nextName = typeof name === "string" && name.trim() ? name : undefined;
    if ((buffer.itemId !== undefined && nextItemId !== undefined && buffer.itemId !== nextItemId) ||
      (buffer.providerCallId !== undefined && nextCallId !== undefined && buffer.providerCallId !== nextCallId) ||
      (buffer.name && nextName !== undefined && buffer.name !== nextName) ||
      (name !== undefined && typeof name !== "string")) invalidMetadata = true;
    buffer.itemId ??= nextItemId;
    buffer.providerCallId ??= nextCallId;
    buffer.name ||= nextName ?? "";
    // A receipt ID may arrive after the item ID used as the initial fallback.
    buffer.callId = stableToolCallId(callId) ?? buffer.callId;
  };

  const bufferKey = (
    outputIndex: unknown,
    candidates: readonly unknown[],
    fallbackId: string
  ) => {
    const stableIds = candidates
      .map(stableToolCallId)
      .filter((value): value is string => value !== undefined);
    if (
      (typeof outputIndex === "number" && Number.isSafeInteger(outputIndex) && outputIndex >= 0) ||
      (typeof outputIndex === "string" && outputIndex.trim().length > 0)
    ) {
      const key = `output:${outputIndex}`;
      for (const stableId of stableIds) {
        toolBufferAliases.set(`id:${stableId}`, key);
      }
      return key;
    }
    for (const stableId of stableIds) {
      const identityKey = `id:${stableId}`;
      return toolBufferAliases.get(identityKey) ?? identityKey;
    }
    return `fallback:${fallbackId}`;
  };

  for await (const event of streamSSE(response)) {
    if (event.data === "[DONE]") {
      break;
    }

    const json = parseQwenStreamEvent(event.data, "responses");
    const type = json.type as string | undefined;

    if (type === "error" || type === "response.failed" || json.response?.status === "failed" || json.error) {
      throw new QwenResponseError();
    }

    if (type === "response.output_text.delta" && typeof json.delta === "string") {
      yield { type: "text-delta", textDelta: json.delta } satisfies StreamEvent;
      continue;
    }

    if (
      (type === "response.reasoning_summary_text.delta" || type === "response.reasoning_text.delta") &&
      typeof json.delta === "string"
    ) {
      yield {
        type: "provider-data",
        provider: "qwen",
        data: {
          type: type === "response.reasoning_summary_text.delta" && modelId && isQwen4(modelId) ? "reasoning_summary" : "reasoning_content",
          reasoningContent: json.delta
        }
      } satisfies StreamEvent;
      continue;
    }

    input.abortSignal?.throwIfAborted();
    if (type === "response.content_part.done") {
      const data = collectAnnotations(json.part, json.output_index, json.content_index, json.item_id);
      if (data) yield { type: "provider-data", provider: "qwen", data };
      continue;
    }

    if (type === "response.output_item.added" || type === "response.output_item.done") {
      const item = json.item;
      if (type === "response.output_item.done" && item?.type === "message" && Array.isArray(item.content)) {
        for (const [contentIndex, part] of item.content.entries()) {
          input.abortSignal?.throwIfAborted();
          const data = collectAnnotations(part, json.output_index, contentIndex, item.id);
          if (data) yield { type: "provider-data", provider: "qwen", data };
        }
      }
      if (item?.type === "function_call") {
        const outputIndex = json.output_index ?? toolBuffers.size;
        const fallbackId = fallbackToolCallId("responses", fallbackGeneration, outputIndex);
        const key = bufferKey(json.output_index, [item.id, json.item_id, item.call_id], fallbackId);
        const existing = toolBuffers.get(key) ?? {
          callId: stableToolCallId(item.call_id) ?? stableToolCallId(item.id) ?? stableToolCallId(json.item_id),
          providerCallId: qwenResponsesProviderCallId(item.call_id),
          fallbackId,
          name: item.name ?? "",
          args: "",
          done: false
        };
        if (item.arguments !== undefined && typeof item.arguments !== "string") invalidMetadata = true;
        if (existing.done && typeof item.arguments === "string" && item.arguments !== existing.args) invalidMetadata = true;
        mergeMetadata(existing, item.id ?? json.item_id, item.call_id, item.name);
        if (typeof item.arguments === "string") {
          existing.args = item.arguments;
        }
        toolBuffers.set(key, existing);

        if (type === "response.output_item.done") {
          existing.done = true;
        }
      }

      const providerData = parseResponsesProviderData(item);
      if (providerData) effectsPossible = true;
      if (providerData && type === "response.output_item.done") {
        const data = collectProviderData(item, json.output_index);
        if (data) yield {
          type: "provider-data",
          provider: "qwen",
          data
        } satisfies StreamEvent;
      }
      continue;
    }

    if (type === "response.function_call_arguments.delta") {
      const outputIndex = json.output_index ?? toolBuffers.size;
      const fallbackId = fallbackToolCallId("responses", fallbackGeneration, outputIndex);
      const key = bufferKey(json.output_index, [json.item_id, json.call_id], fallbackId);
      const existing = toolBuffers.get(key) ?? {
        callId: stableToolCallId(json.call_id) ?? stableToolCallId(json.item_id),
        providerCallId: qwenResponsesProviderCallId(json.call_id),
        fallbackId,
        name: "",
        args: "",
        done: false
      };
      mergeMetadata(existing, json.item_id, json.call_id);
      if (existing.done) invalidMetadata = true;
      if (typeof json.delta !== "string") invalidMetadata = true;
      existing.args += typeof json.delta === "string" ? json.delta : "";
      toolBuffers.set(key, existing);
      continue;
    }

    if (type === "response.function_call_arguments.done") {
      const outputIndex = json.output_index ?? toolBuffers.size;
      const fallbackId = fallbackToolCallId("responses", fallbackGeneration, outputIndex);
      const key = bufferKey(json.output_index, [json.item_id, json.call_id], fallbackId);
      const existing = toolBuffers.get(key) ?? {
        callId: stableToolCallId(json.call_id) ?? stableToolCallId(json.item_id),
        providerCallId: qwenResponsesProviderCallId(json.call_id),
        fallbackId,
        name: "",
        args: "",
        done: false
      };
      mergeMetadata(existing, json.item_id, json.call_id);
      if (json.arguments !== undefined && typeof json.arguments !== "string") invalidMetadata = true;
      if (existing.done && typeof json.arguments === "string" && json.arguments !== existing.args) invalidMetadata = true;
      if (typeof json.arguments === "string") {
        existing.args = json.arguments;
      }
      existing.done = true;
      toolBuffers.set(key, existing);
      continue;
    }

    if (type === "response.completed" || type === "response.incomplete") {
      const next = { ...(json.response ?? {}), status: type === "response.incomplete" ? "incomplete" : json.response?.status };
      if (terminal && JSON.stringify(terminal) !== JSON.stringify(next)) invalidMetadata = true;
      terminal = next;
    }
  }

  // Some servers supply the final items only in the terminal snapshot. When
  // both forms exist, neither may silently overwrite a contradictory call.
  if (Array.isArray(terminal?.output)) {
    const terminalKeys = new Set<string>();
    for (const [index, item] of terminal.output.entries()) {
      input.abortSignal?.throwIfAborted();
      if (item?.type === "message" && Array.isArray(item.content)) {
        for (const [contentIndex, part] of item.content.entries()) {
          input.abortSignal?.throwIfAborted();
          const data = collectAnnotations(part, index, contentIndex, item.id);
          if (data) yield { type: "provider-data", provider: "qwen", data };
        }
      }
      const providerData = collectProviderData(item, index);
      if (parseResponsesProviderData(item)) effectsPossible = true;
      if (providerData) yield { type: "provider-data", provider: "qwen", data: providerData };
      if (item?.type !== "function_call") continue;
      const fallbackId = fallbackToolCallId("responses", fallbackGeneration, index);
      const priorKey = [item.id, item.call_id]
        .map(stableToolCallId)
        .filter((id): id is string => id !== undefined)
        .map(id => toolBufferAliases.get(`id:${id}`) ?? `id:${id}`)
        .find(key => toolBuffers.has(key));
      const positionalKey = `output:${index}`;
      const key = toolBuffers.has(positionalKey) ? positionalKey : priorKey ?? bufferKey(index, [item.id, item.call_id], fallbackId);
      terminalKeys.add(key);
      const existing = toolBuffers.get(key);
      if (existing) {
        if (existing.done && existing.args !== item.arguments) invalidMetadata = true;
        mergeMetadata(existing, item.id, item.call_id, item.name);
      }
      if (item.arguments !== undefined && typeof item.arguments !== "string") invalidMetadata = true;
      toolBuffers.set(key, {
        itemId: existing?.itemId ?? qwenResponsesProviderCallId(item.id),
        callId: stableToolCallId(item.call_id) ?? existing?.callId ?? stableToolCallId(item.id),
        providerCallId: qwenResponsesProviderCallId(item.call_id) ?? existing?.providerCallId,
        fallbackId: existing?.fallbackId ?? fallbackId,
        name: item.name,
        args: typeof item.arguments === "string" ? item.arguments : "",
        done: true
      });
    }
    if ([...toolBuffers.keys()].some(key => !terminalKeys.has(key))) invalidMetadata = true;
  }

  // No callable event escapes until the full response batch has been checked.
  // Text/provider events may already have been observed; hosted effects cannot be undone.
  input.abortSignal?.throwIfAborted();
  const usage = mapResponsesUsage(terminal?.usage);
  const failure = (reason: ConstructorParameters<typeof ProviderToolCallError>[0]["reason"]) =>
    qwenResponsesToolCallError(reason, usage, effectsPossible);
  if (!terminal) throw failure("stream_truncated");
  if (invalidMetadata) throw failure("inconsistent_metadata");
  if (searchEnabled || terminal.usage?.x_tools?.web_search !== undefined) yield { type: "provider-data", provider: "qwen", data: qwenSearchUsage(attemptId, terminal) };
  if (toolBuffers.size && terminal.status !== "completed") throw failure("response_incomplete");
  const materialized: StreamEvent[] = [];
  for (const call of toolBuffers.values()) {
    if (!call.done) throw failure("incomplete_arguments");
    if (typeof call.name !== "string" || !call.name.trim()) throw failure("inconsistent_metadata");
    const args = parseQwenResponsesArguments(call.args, usage, effectsPossible);
    const id = resolveToolCallId([call.callId], call.fallbackId, seenIds);
    materialized.push({ type: "tool-call", toolCall: {
      id, name: call.name, input: args,
      ...(call.providerCallId !== undefined && call.providerCallId !== id
        ? { providerMetadata: { qwenResponsesCallId: call.providerCallId } } : {})
    } });
  }
  for (const data of reasoningSnapshots.values()) yield { type: "provider-data", provider: "qwen", data };
  for (const event of materialized) {
    input.abortSignal?.throwIfAborted();
    yield event;
  }
  if (typeof terminal.id === "string") {
    yield { type: "provider-data", provider: "qwen", data: { responseId: terminal.id } };
  }
  yield {
    type: "finish",
    finishReason: normalizeResponsesFinishReason(terminal.status, materialized.length > 0),
    providerFinishReason: terminal.status,
    usage
  };
};

function audioUnderstandingModel(apiKey: string, taskURL: string, fetcher: typeof fetch): LanguageModel<QwenLanguageModelOptions> {
  const modelId = "qwen-audio-3.1-understanding";
  const endpoint = taskURL + "/services/aigc/multimodal-generation/generation";
  const request = async (input: ModelGenerateInput<QwenLanguageModelOptions>, stream: boolean, signal?: AbortSignal) => {
    const message = input.messages[0];
    const audio = message?.parts.find(part => part.type === "audio");
    const text = message?.parts.find(part => part.type === "text");
    if (!audio || !text || input.messages.length !== 1 || message?.role !== "user" || message.parts.length !== 2) {
      throw new ConfigurationError("Qwen Audio Understanding requires one user turn with one text and one audio part.");
    }
    if (input.reasoning || input.toolChoice || Object.keys(input.tools ?? {}).length || input.structuredOutput?.mode === "native" ||
        input.temperature !== undefined || input.maxTokens !== undefined) {
      throw new UnsupportedFeatureError("Qwen Audio Understanding only accepts text, audio and sample_rate.");
    }
    const body = {
      model: modelId,
      input: { messages: [{ role: "user", content: [
        { type: "text", text: text.text },
        { type: "input_audio", input_audio: { data: toDataURL(audio.data, audio.mediaType), format: qwenAudioFormat(audio) } }
      ] }] },
      parameters: { sample_rate: input.providerOptions?.sample_rate, incremental_output: stream }
    };
    return withResponseRetry(() => fetcher(endpoint, {
      method: "POST", signal, headers: { authorization: "Bearer " + apiKey, "content-type": "application/json", "X-DashScope-SSE": stream ? "enable" : "disable" },
      body: JSON.stringify(body)
    }), { ...input, abortSignal: signal }, "Qwen");
  };
  const parse = (json: { output?: { choices?: { finish_reason?: string; message?: { content?: { text: string }[] } }[] };
    usage?: { input_tokens: number; output_tokens: number; total_tokens: number } }) => {
    const choice = json.output?.choices?.[0];
    if (!choice?.message?.content?.length || choice.message.content.some(p => typeof p.text !== "string")) {
      throw new ProviderHTTPError("Invalid Qwen Audio Understanding response.", 502);
    }
    return { text: choice.message.content.map(p => p.text).join(""), finish: choice.finish_reason,
      usage: json.usage && { inputTokens: json.usage.input_tokens, outputTokens: json.usage.output_tokens, totalTokens: json.usage.total_tokens } };
  };
  return {
    provider: "qwen", modelId,
    capabilities: {
      streaming: true, tools: false, toolChoice: false, parallelToolCalls: false,
      vision: false, audioInput: true, audioOutput: false, files: false, embeddings: false,
      structuredOutput: false, jsonMode: false, reasoning: false, webSearch: false
    },
    async generate(input) {
      const { signal, cleanup } = withTimeoutSignal(input);
      try {
        const rawResponse = await parseJson(await request(input, false, signal));
        const { text, finish, usage } = parse(rawResponse);
        return { text, messages: [{ role: "assistant", parts: [{ type: "text", text }] }],
          finishReason: normalizeFinishReason(finish), providerFinishReason: finish, usage, rawResponse };
      } finally { cleanup(); }
    },
    async stream(input) {
      const { signal, cleanup } = withTimeoutSignal(input);
      let response: Response;
      try {
        response = await request(input, true, signal);
        if (!response.ok) await parseJson(response);
      } catch (error) { cleanup(); throw error; }
      return (async function* (): AsyncGenerator<StreamEvent> {
        try {
          for await (const event of streamSSE(response)) {
            if (event.data === "[DONE]") break;
            const { text, finish, usage } = parse(JSON.parse(event.data));
            if (text) yield { type: "text-delta", textDelta: text };
            if (finish && finish !== "null") {
              yield { type: "finish", finishReason: normalizeFinishReason(finish), providerFinishReason: finish, usage };
              return;
            }
          }
          throw new ProviderHTTPError("Qwen audio stream closed without a finish reason.", 502);
        } finally { cleanup(); }
      })();
    }
  };
}

class QwenLanguageModel implements LanguageModel<QwenLanguageModelOptions> {
  readonly provider = "qwen";
  readonly capabilities: ModelCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {
    this.capabilities = { ...qwenLanguageCapabilities(modelId), hostedTools: qwenLanguageCapabilities(modelId).webSearch ? [{ route: "responses", tool: "web_search", limit: "unverified", metering: "provider-counter" }] : [], toolHistory: thirdPartyProfile(modelId)?.thinkingOnly || isQwen38MaxPreview(modelId) || /thinking|qwq/i.test(modelId) ? undefined : "json" };
  }

  async generate(input: ModelGenerateInput<QwenLanguageModelOptions>): Promise<GenerateResult> {
    if (isQwenOmniLanguageModel(this.modelId)) {
      throw new UnsupportedFeatureError(
        `Qwen Omni model "${this.modelId}" is streaming-only. Use streamText() instead of generateText().`
      );
    }
    const providerOptions = { ...(input.providerOptions ?? {}) } as QwenLanguageModelOptions;
    validateThirdParty(this.modelId, input, providerOptions);
    validateQwenSpecializedText(this.modelId, input);
    validateQwenToolStream(this.modelId, providerOptions, false);
    if (isModernReasoningModel(this.modelId)) {
      validateModernRequest(this.modelId, input, providerOptions);
    }
    if (isModernHybridModel(this.modelId) && !isQwen4(this.modelId)) {
      validateQwen38ProductionBaseURL(this.modelId, this.baseURL);
    }
    if (isQwen38MaxPreview(this.modelId) || isQwen4Preview(this.modelId)) {
      validateQwenPreviewBaseURL(this.baseURL, this.modelId);
    }
    const apiMode = resolveApiMode(this.modelId, providerOptions.apiMode ?? "auto", input, providerOptions);
    delete providerOptions.apiMode;
    const outputLimit = apiMode === "responses" ? responsesOutputLimit(this.modelId, input, providerOptions) : undefined;
    const { signal, cleanup } = withTimeoutSignal(input);

    try {
      if (apiMode === "responses") {
        const previousResponse = providerOptions.store === false ? undefined : getProviderResponseId(input.messages);
        const baseResponseProviderOptions = stripResponsesRequestOptions(providerOptions);
        const responseProviderOptions = (isModernReasoningModel(this.modelId) || thirdPartyProfile(this.modelId))
          ? stripModernReasoningOptions(baseResponseProviderOptions)
          : baseResponseProviderOptions;
        const messages =
          previousResponse && previousResponse.index < input.messages.length - 1
            ? input.messages.slice(previousResponse.index + 1)
            : input.messages;
        const response = await withResponseRetry(
          () =>
            this.fetcher(`${this.baseURL}/responses`, {
              method: "POST",
              headers: providerHeaders(this.apiKey, providerOptions),
              signal,
              body: JSON.stringify({
                ...responseProviderOptions,
                max_output_tokens: outputLimit,
                model: this.modelId,
                ...(previousResponse ? { previous_response_id: previousResponse.responseId } : {}),
                ...(messages.length ? { input: toResponsesInput(messages, input.toolResultFormat, this.modelId) } : {}),
                tools: mapResponsesTools(input.tools),
                tool_choice: mapResponsesToolChoice(input.toolChoice, input.tools),
                temperature: input.temperature,
                ...mapResponsesReasoning(this.modelId, input, providerOptions),
                stream: false
              })
            }),
          { ...input, abortSignal: signal },
          "Qwen"
        );

        const json = await parseJson(response);
        const assistantMessage = parseResponsesAssistantMessage(json, input);
        if (Object.values(input.tools ?? {}).some(t => !isCallableToolDefinition(t) && t.type === "web_search") || json.usage?.x_tools?.web_search !== undefined) {
          assistantMessage.parts.push(providerDataPart("qwen", qwenSearchUsage(randomUUID(), json)));
        }
        const hasToolCalls = assistantMessage.parts.some((part) => part.type === "tool-call");

        return {
          messages: [assistantMessage],
          text: assistantMessage.parts
            .filter((part) => part.type === "text")
            .map((part) => part.text)
            .join(""),
          finishReason: normalizeResponsesFinishReason(json.status, hasToolCalls),
          providerFinishReason: json.status,
          usage: mapResponsesUsage(json.usage),
          rawResponse: json
        };
      }

      const baseChatProviderOptions = stripHeaderOptions(providerOptions);
      const chatProviderOptions = (isModernReasoningModel(this.modelId) || thirdPartyProfile(this.modelId))
        ? stripModernReasoningOptions(baseChatProviderOptions)
        : baseChatProviderOptions;
      const response = await withResponseRetry(
        () =>
          this.fetcher(`${this.baseURL}/chat/completions`, {
            method: "POST",
            headers: providerHeaders(this.apiKey, providerOptions),
            signal,
            body: JSON.stringify({
              ...chatProviderOptions,
              model: this.modelId,
              modalities: isQwen38OmniFlash(this.modelId) ? ["text"] : undefined,
              messages: mapMessages(withStructuredOutputMessages(this.modelId, input), input.toolResultFormat, this.modelId),
              tools: mapChatTools(input.tools),
              tool_choice: mapChatToolChoice(input.toolChoice),
              response_format: mapStructuredOutput(this.modelId, input) ?? (isQwen4(this.modelId) ? providerOptions.response_format : undefined),
              temperature: input.temperature,
              max_tokens: (isModernReasoningModel(this.modelId) || thirdPartyProfile(this.modelId)?.completionTokens) ? undefined : input.maxTokens,
              max_completion_tokens: (isModernReasoningModel(this.modelId) || thirdPartyProfile(this.modelId)?.completionTokens) ? input.maxTokens : undefined,
              stream: false,
              ...mapChatReasoning(this.modelId, input, providerOptions)
            })
          }),
        { ...input, abortSignal: signal },
        "Qwen"
      );

      const json = await parseJson(response);
      const choice = json.choices?.[0];
      const message = choice?.message ?? {};
      const assistantMessage = parseAssistantMessage(message, input);

      return {
        messages: [assistantMessage],
        text: assistantMessage.parts
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join(""),
        finishReason: normalizeFinishReason(choice?.finish_reason),
        providerFinishReason: choice?.finish_reason,
        usage: mapChatUsage(json.usage),
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }

  async stream(input: ModelGenerateInput<QwenLanguageModelOptions>): Promise<AsyncIterable<StreamEvent>> {
    const providerOptions = { ...(input.providerOptions ?? {}) } as QwenLanguageModelOptions;
    validateThirdParty(this.modelId, input, providerOptions);
    validateQwenSpecializedText(this.modelId, input);
    validateQwenToolStream(this.modelId, providerOptions, true);
    if (isModernReasoningModel(this.modelId)) {
      validateModernRequest(this.modelId, input, providerOptions);
    }
    if (isModernHybridModel(this.modelId) && !isQwen4(this.modelId)) {
      validateQwen38ProductionBaseURL(this.modelId, this.baseURL);
    }
    if (isQwen38MaxPreview(this.modelId) || isQwen4Preview(this.modelId)) {
      validateQwenPreviewBaseURL(this.baseURL, this.modelId);
    }
    const apiMode = resolveApiMode(this.modelId, providerOptions.apiMode ?? "auto", input, providerOptions);
    delete providerOptions.apiMode;
    const outputLimit = apiMode === "responses" ? responsesOutputLimit(this.modelId, input, providerOptions) : undefined;
    const { signal, cleanup } = withTimeoutSignal(input);

    if (apiMode === "responses") {
      const previousResponse = providerOptions.store === false ? undefined : getProviderResponseId(input.messages);
      const baseResponseProviderOptions = stripResponsesRequestOptions(providerOptions);
      const responseProviderOptions = (isModernReasoningModel(this.modelId) || thirdPartyProfile(this.modelId))
        ? stripModernReasoningOptions(baseResponseProviderOptions)
        : baseResponseProviderOptions;
      const messages =
        previousResponse && previousResponse.index < input.messages.length - 1
          ? input.messages.slice(previousResponse.index + 1)
          : input.messages;
      const response = await withResponseRetry(
        () =>
          this.fetcher(`${this.baseURL}/responses`, {
            method: "POST",
            headers: providerHeaders(this.apiKey, providerOptions),
            signal,
            body: JSON.stringify({
              ...responseProviderOptions,
              max_output_tokens: outputLimit,
              model: this.modelId,
              ...(previousResponse ? { previous_response_id: previousResponse.responseId } : {}),
              ...(messages.length ? { input: toResponsesInput(messages, input.toolResultFormat, this.modelId) } : {}),
              tools: mapResponsesTools(input.tools),
              tool_choice: mapResponsesToolChoice(input.toolChoice, input.tools),
              temperature: input.temperature,
              ...mapResponsesReasoning(this.modelId, input, providerOptions),
              stream: true
            })
          }),
        { ...input, abortSignal: signal },
        "Qwen"
      ).catch((error) => { cleanup(); throw error; });

      const modelId = this.modelId;
      return (async function* (): AsyncGenerator<StreamEvent, void, undefined> {
        try {
          yield* streamResponses(response, { ...input, abortSignal: signal }, modelId);
        } finally {
          cleanup();
        }
      })();
    }

    const baseChatProviderOptions = stripHeaderOptions(providerOptions);
    const chatProviderOptions = (isModernReasoningModel(this.modelId) || thirdPartyProfile(this.modelId))
      ? stripModernReasoningOptions(baseChatProviderOptions)
      : baseChatProviderOptions;
    const response = await withResponseRetry(
      () =>
        this.fetcher(`${this.baseURL}/chat/completions`, {
          method: "POST",
          headers: providerHeaders(this.apiKey, providerOptions),
          signal,
          body: JSON.stringify({
            ...chatProviderOptions,
            model: this.modelId,
            modalities: isQwen38OmniFlash(this.modelId) ? ["text"] : isQwenOmniLanguageModel(this.modelId) ? providerOptions.modalities ?? ["text"] : undefined,
            messages: mapMessages(withStructuredOutputMessages(this.modelId, input), input.toolResultFormat, this.modelId),
            tools: mapChatTools(input.tools),
            tool_choice: mapChatToolChoice(input.toolChoice),
            response_format: mapStructuredOutput(this.modelId, input) ?? (isQwen4(this.modelId) ? providerOptions.response_format : undefined),
            temperature: input.temperature,
            max_tokens: (isModernReasoningModel(this.modelId) || thirdPartyProfile(this.modelId)?.completionTokens) ? undefined : input.maxTokens,
            max_completion_tokens: (isModernReasoningModel(this.modelId) || thirdPartyProfile(this.modelId)?.completionTokens) ? input.maxTokens : undefined,
            stream: true,
            stream_options: { include_usage: true },
            ...mapChatReasoning(this.modelId, input, providerOptions)
          })
        }),
      { ...input, abortSignal: signal },
      "Qwen"
    ).catch((error) => { cleanup(); throw error; });

    const cumulativeTranslation = /^(?:qwen-mt-plus|qwen-mt-turbo)$/.test(this.modelId);
    return (async function* (): AsyncGenerator<StreamEvent, void, undefined> {
      try {
        const toolBuffers = new Map<number, {
          id?: string;
          fallbackId: string;
          name: string;
          args: string;
        }>();
        const seenIds = existingToolCallIds(input.messages);
        const fallbackGeneration = nextFallbackToolCallGeneration("chat", input, seenIds);

        let translationText = "";
        let lastFinishReason: string | undefined;
        let lastUsage: any;
        const failure = (reason: "stream_truncated" | "incomplete_arguments" | "invalid_json" | "inconsistent_metadata" | "response_failed") =>
          new ProviderToolCallError({ provider: "qwen", transport: "chat", diagnosticCode: "QWEN_CHAT_TOOL_CALL_INVALID",
            reason, usage: mapChatUsage(lastUsage) });

        for await (const event of streamSSE(response)) {
          if (event.data === "[DONE]") {
            break;
          }

          const json = parseQwenStreamEvent(event.data, "chat");
          if (json.error) {
            if (json.usage) lastUsage = json.usage;
            throw failure("response_failed");
          }
          const choice = json.choices?.[0];
          const delta = choice?.delta;

          if (delta?.reasoning_content) {
            yield {
              type: "provider-data",
              provider: "qwen",
              data: {
                type: "reasoning_content",
                reasoningContent: delta.reasoning_content
              }
            } satisfies StreamEvent;
          }

          if (typeof delta?.encrypted_content === "string" && delta.encrypted_content) {
            yield { type: "provider-data", provider: "qwen", data: { type: "encrypted_content", encryptedContent: delta.encrypted_content } } satisfies StreamEvent;
          }

          if (delta?.content) {
            const content = String(delta.content);
            if (cumulativeTranslation && !content.startsWith(translationText)) throw new ValidationError("Qwen translation replaced already streamed text.");
            const textDelta = cumulativeTranslation ? content.slice(translationText.length) : content;
            translationText = content;
            if (textDelta) yield { type: "text-delta", textDelta } satisfies StreamEvent;
          }

          for (const toolCall of delta?.tool_calls ?? []) {
            const index = Number(toolCall.index ?? 0);
            const existing = toolBuffers.get(index) ?? {
              id: stableToolCallId(toolCall.id),
              fallbackId: fallbackToolCallId("chat", fallbackGeneration, index),
              name: toolCall.function?.name ?? "",
              args: ""
            };
            existing.id = stableToolCallId(toolCall.id) ?? existing.id;
            existing.name ||= toolCall.function?.name ?? "";
            existing.args += toolCall.function?.arguments ?? "";
            toolBuffers.set(index, existing);
          }

          if (choice?.finish_reason && choice.finish_reason !== "null") lastFinishReason = choice.finish_reason;
          if (json.usage) {
            lastUsage = json.usage;
          }
        }

        // Named Qwen Chat tool choices can finish with "stop". Wait until the
        // stream ends and validate the whole batch before exposing any effects.
        const materialized = [];
        if (toolBuffers.size) {
          if (!lastFinishReason) throw failure("stream_truncated");
          if (lastFinishReason !== "stop" && lastFinishReason !== "tool_calls") throw failure("incomplete_arguments");
          for (const call of toolBuffers.values()) {
            if (!call.name.trim()) throw failure("inconsistent_metadata");
            let args: unknown;
            try { args = JSON.parse(call.args); } catch { throw failure("invalid_json"); }
            if (!args || typeof args !== "object" || Array.isArray(args)) throw failure("invalid_json");
            materialized.push({ id: resolveToolCallId([call.id], call.fallbackId, seenIds), name: call.name, input: args as Record<string, JsonValue> });
          }
          for (const toolCall of materialized) yield { type: "tool-call", toolCall } satisfies StreamEvent;
        }
        // Usage alone does not complete a response, so a cut stream stays detectable.
        if (lastFinishReason) {
          yield {
            type: "finish",
            finishReason: materialized.length ? "tool-calls" : normalizeFinishReason(lastFinishReason),
            providerFinishReason: lastFinishReason,
            usage: mapChatUsage(lastUsage)
          } satisfies StreamEvent;
        }
      } finally {
        cleanup();
      }
    })();
  }
}


const toMultimodalEmbeddingContent = (value: QwenRerankValue) => {
  if (typeof value === "string") {
    return { text: value };
  }

  if (value.mediaType.startsWith("image/")) {
    return { image: mediaValue(value) };
  }
  if (value.mediaType.startsWith("video/")) {
    if (!value.uri) {
      throw new UnsupportedFeatureError("Qwen multimodal embedding requires a public URL for video input.");
    }
    return { video: value.uri };
  }

  throw new UnsupportedFeatureError(
    `Qwen multimodal embedding supports text, image, and video inputs, not "${value.mediaType}".`
  );
};

class QwenMultimodalEmbeddingModelImpl implements QwenMultimodalEmbeddingModel {
  readonly provider = "qwen";
  readonly capabilities: ModelCapabilities = {
    ...embeddingCapabilities,
    vision: true
  };

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly taskBaseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  async embed(
    input: EmbedInput & {
      providerOptions?: Record<string, unknown>;
      abortSignal?: AbortSignal;
      timeoutMs?: number;
      maxRetries?: number;
      retryBackoffMs?: number;
    }
  ): Promise<EmbedResult> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(
            `${this.taskBaseURL}/services/embeddings/multimodal-embedding/multimodal-embedding`,
            {
              method: "POST",
              headers: jsonHeaders(this.apiKey),
              signal,
              body: JSON.stringify({
                model: this.modelId,
                input: { contents: input.values.map(toMultimodalEmbeddingContent) },
                ...(input.providerOptions && Object.keys(input.providerOptions).length
                  ? { parameters: input.providerOptions }
                  : {})
              })
            }
          ),
        input
      );
      const json = await parseJson(response);
      return {
        embeddings: (json.output?.embeddings ?? []).map((entry: any) => entry.embedding),
        usage: {
          inputTokens: json.usage?.input_tokens,
          totalTokens: json.usage?.total_tokens
        },
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }
}

const normalizeUploadedFile = (json: any): UploadedFile => ({
  name: json.id ?? json.name ?? json.file_id ?? "",
  uri: json.url ?? json.uri,
  mimeType: json.mime_type ?? json.mimeType ?? json.content_type,
  sizeBytes: json.bytes ?? json.size_bytes ?? json.sizeBytes,
  state: json.status ?? json.state,
  displayName: json.filename ?? json.display_name ?? json.displayName,
  rawResponse: json,
  providerMetadata: json
});

const normalizeBatchJob = (json: any): BatchJob => ({
  name: json.id ?? json.name ?? "",
  model: json.model,
  state: json.status ?? json.state,
  done: ["completed", "failed", "cancelled", "expired"].includes(String(json.status ?? json.state ?? "").toLowerCase()),
  createTime: json.created_at ? String(json.created_at) : json.createTime,
  updateTime: json.updated_at ? String(json.updated_at) : json.updateTime,
  rawResponse: json,
  providerMetadata: json
});

const normalizeOperation = (json: any): PredictionOperation => ({
  name: json.output?.task_id ?? json.task_id ?? json.id ?? json.name ?? "",
  done: json.output?.task_status ? ["SUCCEEDED", "FAILED", "CANCELED"].includes(json.output.task_status) : json.done,
  response: json.output ?? json.response,
  error:
    json.error ??
    (json.output?.task_status === "FAILED"
      ? { message: json.output?.message ?? "Qwen task failed.", code: json.output?.code }
      : undefined),
  metadata: json.usage ?? json.metadata,
  rawResponse: json
});

class QwenFilesClient implements FilesClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  async upload(input: FileUploadInput): Promise<UploadedFile> {
    const { signal, cleanup } = withTimeoutSignal(input);
    const form = new FormData();
    form.set("file", await createFileBlob(input.data, input.mediaType), input.filename ?? input.displayName ?? input.name ?? "file");
    form.set("purpose", String(input.providerOptions?.purpose ?? "file-extract"));
    for (const [key, value] of Object.entries(input.providerOptions ?? {})) {
      if (key !== "purpose") {
        form.set(key, typeof value === "string" ? value : JSON.stringify(value));
      }
    }
    try {
      const response = await withRetry(
        () =>
          this.fetcher(`${this.baseURL}/files`, {
            method: "POST",
            redirect: "error",
            headers: { authorization: `Bearer ${this.apiKey}` },
            signal,
            body: form
          }),
        input
      );
      return normalizeUploadedFile(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async get(input: FileGetInput): Promise<UploadedFile> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const fileId = encodeQwenResourceId(input.name, "file");
      const response = await withRetry(() => this.fetcher(`${this.baseURL}/files/${fileId}`, { method: "GET", headers: jsonHeaders(this.apiKey), signal }), input);
      return normalizeUploadedFile(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async list(input: FileListInput = {}) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () => this.fetcher(appendQuery(`${this.baseURL}/files`, { limit: input.pageSize, after: input.pageToken }), { method: "GET", headers: jsonHeaders(this.apiKey), signal }),
        input
      );
      const json = await parseJson(response);
      return {
        files: (json.data ?? json.files ?? []).map(normalizeUploadedFile),
        nextPageToken: json.next ?? json.nextPageToken,
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }

  async delete(input: FileDeleteInput) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const fileId = encodeQwenResourceId(input.name, "file");
      const response = await withRetry(() => this.fetcher(`${this.baseURL}/files/${fileId}`, { method: "DELETE", headers: jsonHeaders(this.apiKey), signal }), input);
      const json = await parseJson(response);
      return { name: input.name, rawResponse: json };
    } finally {
      cleanup();
    }
  }
}

class QwenBatchesClient implements BatchesClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  async create(input: BatchCreateInput): Promise<BatchJob> {
    if (!input.fileName) {
      throw new ConfigurationError("Qwen batch creation requires a JSONL fileName uploaded with purpose \"batch\".");
    }
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(`${this.baseURL}/batches`, {
            method: "POST",
            headers: jsonHeaders(this.apiKey),
            signal,
            body: JSON.stringify({
              ...input.providerOptions,
              input_file_id: input.fileName,
              endpoint: input.providerOptions?.endpoint ?? "/v1/chat/completions",
              completion_window: input.providerOptions?.completion_window ?? "24h",
              metadata: input.displayName ? { displayName: input.displayName } : undefined
            })
          }),
        input
      );
      return normalizeBatchJob(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async get(input: BatchGetInput): Promise<BatchJob> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const batchId = encodeQwenResourceId(input.name, "batch");
      const response = await withRetry(() => this.fetcher(`${this.baseURL}/batches/${batchId}`, { method: "GET", headers: jsonHeaders(this.apiKey), signal }), input);
      return normalizeBatchJob(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async list(input: BatchListInput = {}) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () => this.fetcher(appendQuery(`${this.baseURL}/batches`, { limit: input.pageSize, after: input.pageToken }), { method: "GET", headers: jsonHeaders(this.apiKey), signal }),
        input
      );
      const json = await parseJson(response);
      return { batches: (json.data ?? json.batches ?? []).map(normalizeBatchJob), nextPageToken: json.next ?? json.nextPageToken, rawResponse: json };
    } finally {
      cleanup();
    }
  }

  async cancel(input: BatchCancelInput): Promise<BatchJob> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const batchId = encodeQwenResourceId(input.name, "batch");
      const response = await withRetry(() => this.fetcher(`${this.baseURL}/batches/${batchId}/cancel`, { method: "POST", headers: jsonHeaders(this.apiKey), signal }), input);
      return normalizeBatchJob(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async delete(input: BatchDeleteInput) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const batchId = encodeQwenResourceId(input.name, "batch");
      const response = await withRetry(() => this.fetcher(`${this.baseURL}/batches/${batchId}`, { method: "DELETE", headers: jsonHeaders(this.apiKey), signal }), input);
      const json = await parseJson(response);
      return { name: input.name, rawResponse: json };
    } finally {
      cleanup();
    }
  }
}

class QwenTranscriptionModel implements TranscriptionModel {
  readonly provider = "qwen";
  readonly capabilities = transcriptionCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly responseLimits = resolveAudioResponseLimits()
  ) {}

  async transcribe(input: { audio: AudioInput; prompt?: string; language?: string; providerOptions?: Record<string, unknown>; abortSignal?: AbortSignal; timeoutMs?: number; maxRetries?: number; retryBackoffMs?: number }): Promise<TranscriptionResult> {
    if (input.prompt) {
      throw new UnsupportedFeatureError(
        "Qwen3-ASR-Flash does not expose the common transcription prompt field; use providerOptions for documented asr_options."
      );
    }
    const { signal, cleanup, abort } = withTimeoutSignal(input);
    const providerOptions = { ...(input.providerOptions ?? {}) };
    const nestedOptions =
      providerOptions.asr_options && typeof providerOptions.asr_options === "object"
        ? (providerOptions.asr_options as Record<string, unknown>)
        : {};
    delete providerOptions.asr_options;
    delete providerOptions.model;
    delete providerOptions.messages;
    delete providerOptions.stream;
    try {
      const response = await withRetry(
        () =>
          this.fetcher(`${this.baseURL}/chat/completions`, {
            method: "POST",
            headers: jsonHeaders(this.apiKey),
            signal,
            body: JSON.stringify({
              model: this.modelId,
              messages: [
                {
                  role: "user",
                  content: [
                    {
                      type: "input_audio",
                      input_audio: {
                        data: toDataURL(input.audio.data, input.audio.mediaType)
                      }
                    }
                  ]
                }
              ],
              stream: false,
              asr_options: {
                ...providerOptions,
                ...nestedOptions,
                ...(input.language ? { language: input.language } : {})
              }
            })
          }),
        input
      );
      const json = await parseJson(response, {
        maxBytes: this.responseLimits.transcriptionBytes,
        errorBodyBytes: this.responseLimits.errorBodyBytes,
        endpoint: "chat/completions",
        abort
      });
      const content = json.choices?.[0]?.message?.content;
      const text = Array.isArray(content)
        ? content.map((part: any) => part?.text ?? "").join("")
        : typeof content === "string"
          ? content
          : "";
      return { text, rawResponse: json };
    } finally {
      cleanup();
    }
  }
}

class QwenSpeechModel implements SpeechModel {
  readonly provider = "qwen";
  readonly capabilities = speechCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly taskBaseURL: string,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly responseLimits = resolveAudioResponseLimits(),
    private readonly speechAudioURLValidator?: QwenSpeechAudioURLValidator,
    private readonly speechAudioMaxRedirects = 3
  ) {}

  async generateSpeech(input: { input: string; voice?: string; providerOptions?: Record<string, unknown>; abortSignal?: AbortSignal; timeoutMs?: number; maxRetries?: number; retryBackoffMs?: number }): Promise<SpeechResult> {
    if (input.voice !== undefined && typeof input.voice !== "string") {
      throw new UnsupportedFeatureError('Provider "qwen" accepts string voice names only.');
    }
    const isAudioGen = this.modelId === "qwen-audio-3.1-tts-next";
    if (isAudioGen && input.voice !== undefined) throw new UnsupportedFeatureError("Qwen TTS Next uses reference audio instead of a voice ID.");
    if (isAudioGen && (!input.input.trim() || [...input.input].length > 3000)) throw new ConfigurationError("Qwen TTS Next requires 1–3000 characters.");
    const providerOptions = { ...(input.providerOptions ?? {}) };
    const nestedInput =
      providerOptions.input && typeof providerOptions.input === "object"
        ? (providerOptions.input as Record<string, unknown>)
        : {};
    const parameters =
      providerOptions.parameters && typeof providerOptions.parameters === "object"
        ? (providerOptions.parameters as Record<string, unknown>)
        : undefined;
    delete providerOptions.input;
    delete providerOptions.parameters;
    delete providerOptions.model;
    const endpoint = isAudioGen ? "services/audio/tts/SpeechSynthesizer" : "services/aigc/multimodal-generation/generation";
    if (isAudioGen && (nestedInput.voice !== undefined || providerOptions.voice !== undefined || parameters !== undefined)) throw new ConfigurationError("Qwen TTS Next accepts generation fields inside input and no voice parameter.");
    const { signal, cleanup, abort } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(`${this.taskBaseURL}/${endpoint}`, {
            method: "POST",
            headers: jsonHeaders(this.apiKey),
            signal,
            body: JSON.stringify({
              model: this.modelId,
              input: {
                ...providerOptions,
                ...nestedInput,
                ...(isAudioGen ? { text_prompt: input.input } : { text: input.input, voice: input.voice ?? "Cherry" })
              },
              ...(parameters ? { parameters } : {})
            })
          }),
        isAudioGen ? { ...input, maxRetries: 0 } : input
      );
      const json = await parseJson(response, {
        maxBytes: this.responseLimits.speechJsonBytes,
        errorBodyBytes: this.responseLimits.errorBodyBytes,
        endpoint: "multimodal-generation/generation",
        abort
      });
      const audio = json.audio?.data ?? json.output?.audio?.data;
      const audioURL = json.audio?.url ?? json.output?.audio?.url;
      const rawResponse = {
        ...json,
        ...(json.audio && typeof json.audio === "object"
          ? { audio: { ...json.audio, data: undefined, data_omitted: audio ? true : undefined } }
          : {}),
        ...(json.output && typeof json.output === "object"
          ? {
              output: {
                ...json.output,
                ...(json.output.audio && typeof json.output.audio === "object"
                  ? { audio: { ...json.output.audio, data: undefined, data_omitted: audio ? true : undefined } }
                  : {})
              }
            }
          : {})
      };

      if (audio) {
        const decodedAudio = decodeBase64WithLimit(String(audio), {
          maxBytes: this.responseLimits.speechBytes,
          provider: "qwen",
          endpoint: "multimodal-generation/generation",
          abort
        });
        return {
          audio: decodedAudio,
          mediaType: json.audio?.media_type ?? json.output?.audio?.media_type ?? "audio/pcm",
          rawResponse
        };
      }

      if (typeof audioURL !== "string" || !/^https?:\/\//i.test(audioURL)) {
        throw new ProviderHTTPError("Qwen speech response did not contain audio data or a downloadable audio URL.", 502);
      }
      const audioResponse = await withRetry(
        () =>
          downloadQwenSpeechAudio(
            audioURL,
            this.fetcher,
            signal,
            this.speechAudioURLValidator,
            this.speechAudioMaxRedirects
          ),
        input
      );
      if (!audioResponse.ok) {
        const body = await readErrorBodyWithLimit(audioResponse, this.responseLimits.errorBodyBytes);
        throw new ProviderHTTPError(`Qwen audio download failed with status ${audioResponse.status}.`, audioResponse.status, {
          responseBody: body
        });
      }
      return {
        audio: await readBodyWithLimit(audioResponse, {
          maxBytes: this.responseLimits.speechBytes,
          provider: "qwen",
          endpoint: "speech-audio-download",
          abort
        }),
        mediaType: audioResponse.headers.get("content-type") ?? json.output?.audio?.media_type ?? "audio/wav",
        rawResponse
      };
    } finally {
      cleanup();
    }
  }
}

const normalizeGeneratedMedia = (item: any, fallbackMimeType: string): GeneratedMedia => ({
  uri: item.url ?? item.uri ?? item.image ?? item.video_url,
  data: item.b64_json || item.base64
    ? decodeBase64WithLimit(item.b64_json ?? item.base64, {
        maxBytes: 64 * 1024 * 1024,
        provider: "qwen",
        endpoint: "media-generation"
      })
    : undefined,
  mediaType: item.mime_type ?? item.mediaType ?? fallbackMimeType,
  text: item.revised_prompt ?? item.text,
  providerMetadata: item
});

class QwenImageGenerationModel implements ImageGenerationModel {
  readonly provider = "qwen";
  readonly capabilities = imageGenerationCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly taskBaseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  protected async request(input: ImageGenerationModelInput, submit = false) {
    const providerOptions = { ...(input.providerOptions ?? {}) };
    delete providerOptions.endpoint;
    const nestedParameters =
      providerOptions.parameters && typeof providerOptions.parameters === "object"
        ? (providerOptions.parameters as Record<string, unknown>)
        : {};
    delete providerOptions.parameters;
    delete providerOptions.model;
    delete providerOptions.input;
    const vidu = this.modelId === "vidu/vidu-image_reference2image";
    const image35 = this.modelId === "qwen-image-3.5";
    const asynchronous = vidu || submit;
    const endpoint = `${this.taskBaseURL}/services/aigc/${asynchronous ? "image-generation" : "multimodal-generation"}/generation`;
    const sizeFromAspectRatio: Record<string, string> = vidu ? {
      "1:1": "1024*1024", "16:9": "1920*1088", "9:16": "1088*1920", "4:3": "1024*768", "3:4": "768*1024"
    } : {
      "1:1": "2048*2048",
      "16:9": "1664*928",
      "9:16": "928*1664",
      "4:3": "1472*1104",
      "3:4": "1104*1472"
    };
    const parameters: Record<string, unknown> = { ...providerOptions, ...nestedParameters };
    if (input.count !== undefined) parameters.n = input.count;
    if (input.size !== undefined) parameters.size = input.size;
    else if (input.aspectRatio) {
      if (!sizeFromAspectRatio[input.aspectRatio]) throw new ConfigurationError("Unsupported image aspect ratio.");
      parameters.size = sizeFromAspectRatio[input.aspectRatio];
    }
    if (input.negativePrompt !== undefined) parameters.negative_prompt = input.negativePrompt;
    if (/^qwen-image-2\.1(?:$|-)/.test(this.modelId)) validateQwenImage21(input, parameters);
    if (/^qwen-image-3\.0(?:$|-)/.test(this.modelId)) validateQwenImage30(input, parameters);
    if (image35) validateImage35(input, parameters, submit);
    if (vidu) {
      parameters.n ??= 1;
      validateViduImage(input, parameters);
    }
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(endpoint, {
            method: "POST",
            headers: { ...jsonHeaders(this.apiKey), ...(asynchronous ? { "X-DashScope-Async": "enable" } : {}) },
            redirect: "error",
            signal,
            body: JSON.stringify({
              model: this.modelId,
              input: {
                messages: [
                  {
                    role: "user",
                    content: [
                      ...(input.images ?? []).map((image) => {
                        const value = mediaValue(image);
                        if (image35) validateImage35Reference(value, image.mediaType);
                        return { image: value };
                      }),
                      { text: input.prompt }
                    ]
                  }
                ]
              },
              parameters
            })
          }),
        { ...input, maxRetries: input.maxRetries ?? 0 }
      );
      const json = await parseJson(response);
      if (image35 && (!json || typeof json !== "object")) throw new ValidationError("Invalid Qwen Image 3.5 response.");
      if (json.code || json.output?.task_status === "FAILED") throw new ProviderHTTPError("Qwen media generation failed.", response.status, { responseBody: { code: json.code ?? json.output?.code } });
      return { json, vidu };
    } finally {
      cleanup();
    }
  }

  async generateImage(input: ImageGenerationModelInput): Promise<ImageGenerationResult> {
    const { json, vidu } = await this.request(input);
    if (this.modelId === "qwen-image-3.5") return parseImage35(json);
    const data =
      json.output?.choices?.flatMap((choice: any) => choice.message?.content ?? []) ??
      json.output?.results ??
      json.output?.images ??
      json.data ??
      [];
    if (vidu && (typeof json.output?.task_id !== "string" || !json.output.task_id)) throw new ValidationError("Vidu image submission returned no task ID.");
    if (/^qwen-image-2\.1(?:$|-)/.test(this.modelId) && (!Array.isArray(data) || !data.length)) throw new ValidationError("Qwen Image 2.1 returned no images.");
    if (/^qwen-image-3\.0(?:$|-)/.test(this.modelId) && (!Array.isArray(data) || !data.length)) throw new ValidationError("Qwen Image 3.0 returned no images.");
    return {
      images: data.map((item: any) => normalizeGeneratedMedia(item, input.outputMimeType ?? "image/png")),
      text: json.output?.text,
      ...(vidu ? { operationName: json.output?.task_id } : {}),
      rawResponse: json
    };
  }
}

class QwenImage35GenerationModel extends QwenImageGenerationModel implements QwenImage35Model {
  override readonly capabilities = { ...imageGenerationCapabilities, vision: true, embeddings: false };

  async submit(input: Parameters<QwenImage35Model["submit"]>[0]): Promise<PredictionOperation> {
    const { json } = await this.request(input, true);
    if (!isQwenResourceId(json.output?.task_id)) {
      throw new ValidationError("Qwen Image 3.5 submission returned a missing or invalid task ID.");
    }
    return normalizeOperation(json);
  }
}

class QwenVideoGenerationModel implements VideoGenerationModel {
  readonly provider = "qwen";
  readonly capabilities = videoGenerationCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly taskBaseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  async generateVideo(input: { prompt: string; image?: MediaInput; count?: number; aspectRatio?: string; negativePrompt?: string; durationSeconds?: number; outputStorageUri?: string; pollIntervalMs?: number; providerOptions?: Record<string, unknown>; abortSignal?: AbortSignal; timeoutMs?: number; maxRetries?: number; retryBackoffMs?: number }): Promise<VideoGenerationResult> {
    const providerOptions = { ...(input.providerOptions ?? {}) };
    delete providerOptions.endpoint;
    const nestedInput =
      providerOptions.input && typeof providerOptions.input === "object"
        ? (providerOptions.input as Record<string, unknown>)
        : {};
    const nestedParameters =
      providerOptions.parameters && typeof providerOptions.parameters === "object"
        ? (providerOptions.parameters as Record<string, unknown>)
        : {};
    delete providerOptions.input;
    delete providerOptions.parameters;
    delete providerOptions.model;
    const happyHorseEdit = /^happyhorse-.*-video-edit$/.test(this.modelId);
    const pixverse = this.modelId.startsWith("pixverse/");
    let media: unknown;
    if (pixverse) {
      if (input.image && nestedInput.media !== undefined) throw new ConfigurationError("Pass either image or providerOptions.input.media for PixVerse, not both.");
      // it2v and r2v publish image_url. kf2v publishes first_frame plus last_frame, so a single convenience image cannot satisfy it.
      media = input.image
        ? [{ type: this.modelId.endsWith("-kf2v") ? "first_frame" : "image_url", url: mediaValue(input.image) }]
        : nestedInput.media;
    } else if (input.image) {
      media = happyHorseEdit
        ? [...(Array.isArray(nestedInput.media) ? nestedInput.media : []), { type: "reference_image", url: mediaValue(input.image) }]
        : [{ type: this.modelId.startsWith("vidu/") ? "image" : "first_frame", url: mediaValue(input.image) }];
    } else {
      media = nestedInput.media;
    }
    let parameters: Record<string, unknown> = { ...providerOptions, ...nestedParameters };
    if (input.aspectRatio !== undefined) parameters.ratio = input.aspectRatio;
    if (input.durationSeconds !== undefined) parameters.duration = input.durationSeconds;
    if (input.count !== undefined) parameters.n = input.count;
    if (input.outputStorageUri !== undefined) parameters.output_storage_uri = input.outputStorageUri;
    const usesMedia = /^(?:wan(?:2\.7|3\.0)(?:$|-)|happyhorse-|vidu\/|pixverse\/)/i.test(this.modelId);
    if (/^happyhorse-/.test(this.modelId)) validateHappyHorse(this.modelId, media, parameters);
    if (/^wan3\.0-/.test(this.modelId)) validateWan30(media, parameters);
    if (this.modelId.startsWith("vidu/")) parameters = prepareViduVideo(this.modelId, media, parameters);
    if (pixverse) {
      if (input.negativePrompt !== undefined || nestedInput.negative_prompt !== undefined) throw new ConfigurationError("PixVerse does not support negative_prompt.");
      assertPixVerseRegion(this.taskBaseURL);
      const prepared = preparePixVerseVideo(this.modelId, media, parameters, input.prompt);
      parameters = prepared.parameters;
      media = prepared.media;
    }
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(`${this.taskBaseURL}/services/aigc/video-generation/video-synthesis`, {
            method: "POST",
            headers: { ...jsonHeaders(this.apiKey), "X-DashScope-Async": "enable" },
            redirect: "error",
            signal,
            body: JSON.stringify({
              model: this.modelId,
              input: pixverse
                ? { prompt: input.prompt, ...(media !== undefined ? { media } : {}) }
                : {
                ...nestedInput,
                prompt: input.prompt,
                negative_prompt: input.negativePrompt ?? nestedInput.negative_prompt,
                ...(input.image
                  ? usesMedia
                    ? { media }
                    : { img_url: mediaValue(input.image) }
                  : {})
              },
              parameters
            })
          }),
        { ...input, maxRetries: input.maxRetries ?? 0 }
      );
      const json = await parseJson(response);
      if (json.code || json.output?.task_status === "FAILED") throw new ProviderHTTPError("Qwen media generation failed.", response.status, { responseBody: { code: json.code ?? json.output?.code } });
      const items =
        json.output?.results ??
        json.output?.videos ??
        (json.output?.video_url ? [{ url: json.output.video_url }] : []);
      if (/^(?:wan3\.0-|happyhorse-|vidu\/|pixverse\/)/.test(this.modelId) && !items.length &&
        (typeof (json.output?.task_id ?? json.task_id) !== "string" || !(json.output?.task_id ?? json.task_id))) {
        throw new ValidationError("Qwen video submission returned neither output nor a task ID.");
      }
      return {
        videos: items.map((item: any) => normalizeGeneratedMedia(item, "video/mp4")),
        operationName: json.output?.task_id ?? json.task_id,
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }
}

class QwenRerankModelImpl implements QwenRerankModel {
  readonly provider = "qwen" as const;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly taskBaseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  async rerank(input: QwenRerankInput): Promise<QwenRerankResult> {
    const { signal, cleanup } = withTimeoutSignal(input);
    const isTextRerank = /^qwen3-rerank(?:$|-)/i.test(this.modelId);
    if (
      isTextRerank &&
      (typeof input.query !== "string" || input.documents.some((document) => typeof document !== "string"))
    ) {
      throw new UnsupportedFeatureError("qwen3-rerank accepts text queries and text documents only.");
    }

    const toRerankContent = (value: QwenRerankValue) => {
      if (typeof value === "string") {
        return /^qwen3-vl-rerank(?:$|-)/i.test(this.modelId) ? { text: value } : value;
      }
      return toMultimodalEmbeddingContent(value);
    };
    try {
      const response = await withRetry(
        () =>
          this.fetcher(
            `${this.taskBaseURL}/services/rerank/text-rerank/text-rerank`,
            {
            method: "POST",
            headers: jsonHeaders(this.apiKey),
            signal,
              body: JSON.stringify(
                {
                  model: this.modelId,
                  input: {
                    query: isTextRerank ? input.query : toRerankContent(input.query),
                    documents: isTextRerank
                      ? input.documents
                      : input.documents.map(toRerankContent)
                  },
                  parameters: {
                    return_documents: true,
                    ...input.providerOptions,
                    top_n: input.topN
                  }
                }
              )
            }
          ),
        input
      );
      const json = await parseJson(response);
      return {
        results: (json.results ?? json.output?.results ?? []).map((entry: any) => ({
          index: entry.index,
          document: input.documents[entry.index] ?? entry.document?.text ?? "",
          relevanceScore: entry.relevance_score ?? entry.score ?? 0,
          providerMetadata: entry
        })),
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }
}

class QwenTasksClientImpl implements QwenTasksClient {
  constructor(
    private readonly apiKey: string,
    private readonly taskBaseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  async get(input: { name: string; abortSignal?: AbortSignal; timeoutMs?: number; maxRetries?: number; retryBackoffMs?: number }) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const taskId = encodeQwenResourceId(input.name, "task");
      const response = await withRetry(() => this.fetcher(`${this.taskBaseURL}/tasks/${taskId}`, { method: "GET", headers: jsonHeaders(this.apiKey), signal }), input);
      return normalizeOperation(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async cancel(input: { name: string; abortSignal?: AbortSignal; timeoutMs?: number; maxRetries?: number; retryBackoffMs?: number }) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const taskId = encodeQwenResourceId(input.name, "task");
      const response = await withRetry(() => this.fetcher(`${this.taskBaseURL}/tasks/${taskId}/cancel`, { method: "POST", headers: jsonHeaders(this.apiKey), signal }), input);
      return normalizeOperation(await parseJson(response));
    } finally {
      cleanup();
    }
  }
}

const parseRealtimeEvent = (
  payload: Record<string, unknown>,
  fallbackRealtimeToolCallId: () => string,
  seenToolCallIds: Set<string>,
  liveTranslate = false,
  modelId = ""
): RealtimeEvent[] => {
  const type = String(payload.type ?? "");
  const metadata = payload as Record<string, JsonValue>;
  const itemId = typeof payload.item_id === "string" ? payload.item_id : undefined;
  const responseId = typeof payload.response_id === "string" ? payload.response_id : undefined;

  if (type === "response.text.delta" && typeof payload.delta === "string") {
    return [{ type: "realtime-text-delta", textDelta: payload.delta, itemId, responseId, providerMetadata: metadata }];
  }
  if (type === "response.audio.delta" && typeof payload.delta === "string") {
    return [{
      type: "realtime-audio-output",
      audio: decodeBase64WithLimit(payload.delta, {
        maxBytes: QWEN_REALTIME_MAX_MESSAGE_BYTES,
        provider: "qwen",
        endpoint: "realtime"
      }),
      mediaType: "audio/pcm",
      sampleRateHz: 24_000,
      channels: 1,
      itemId,
      responseId,
      providerMetadata: metadata
    }];
  }
  if (type === "response.audio_transcript.delta" && typeof payload.delta === "string") {
    return [{ type: "realtime-transcript", text: payload.delta, role: "assistant", isFinal: false, itemId, responseId, providerMetadata: metadata }];
  }
  if (type === "response.audio_transcript.done" && typeof payload.transcript === "string") {
    return [{ type: "realtime-transcript", text: payload.transcript, role: "assistant", isFinal: true, itemId, responseId, providerMetadata: metadata }];
  }
  if (type === "conversation.item.input_audio_transcription.delta") {
    const text = typeof payload.delta === "string" ? payload.delta : `${typeof payload.text === "string" ? payload.text : ""}${typeof payload.stash === "string" ? payload.stash : ""}`;
    return [{ type: "realtime-transcript", text, role: "user", isFinal: false, itemId, providerMetadata: metadata }];
  }
  if (type === "conversation.item.input_audio_transcription.completed" && typeof payload.transcript === "string") {
    return [{ type: "realtime-transcript", text: payload.transcript, role: "user", isFinal: true, itemId, providerMetadata: metadata }];
  }
  if (type === "response.function_call_arguments.done") {
    return [{
      type: "realtime-tool-call",
      toolCall: {
        id: resolveToolCallId(
          [payload.call_id, payload.item_id],
          fallbackRealtimeToolCallId,
          seenToolCallIds
        ),
        name: String(payload.name ?? ""),
        input: JSON.parse(typeof payload.arguments === "string" ? payload.arguments : "{}")
      }
    }];
  }
  if (type === "response.done") {
    const response = payload.response as Record<string, unknown> | undefined;
    return [{ type: "realtime-response-complete", reason: typeof response?.status === "string" ? response.status : undefined, providerMetadata: metadata }];
  }
  if (type === "session.finished") {
    return [{ type: "realtime-end", reason: "finished", providerMetadata: metadata }];
  }
  // Qwen-Audio documents these events for every audio realtime id. Other realtime models keep the .failed error path.
  if (type.startsWith("voiceprint_audio_list.") && isQwenAudioRealtime(modelId)) {
    return [{ type: "realtime-provider-data", provider: "qwen", data: metadata }];
  }
  if (type === "error" || type.endsWith(".failed")) {
    const error = payload.error as Record<string, unknown> | undefined;
    return [{
      type: "realtime-error",
      message: String(error?.message ?? payload.message ?? "Qwen realtime error"),
      providerMetadata: metadata
    }];
  }
  if (liveTranslate && type === "response.text.done" && typeof payload.text === "string") {
    return [{ type: "realtime-transcript", text: payload.text, role: "assistant", isFinal: true, itemId, responseId, providerMetadata: metadata }];
  }
  return liveTranslate ? [{ type: "realtime-provider-data", provider: "qwen", data: metadata }] : [];
};

const mapRealtimeTools = (config: RealtimeSessionConfig) => {
  if (config.toolChoice === "none") {
    return undefined;
  }
  const tools = toToolSet(config.tools);
  if (!tools) {
    return undefined;
  }
  return Object.values(tools).map((tool) => {
    if (!isCallableToolDefinition(tool)) {
      throw new UnsupportedFeatureError("Qwen realtime supports callable function tools only.");
    }
    return {
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: toolInputJsonSchema(tool.schema)
      }
    };
  });
};

const assertQwenRealtimeConfig = (modelId: string, config: RealtimeSessionConfig) => {
  if (config.toolChoice !== undefined && !["auto", "none"].includes(String(config.toolChoice))) {
    throw new UnsupportedFeatureError(
      "Qwen realtime supports automatic tool selection or tool disabling, but not required or named tool choice."
    );
  }
  if (config.tools && config.providerOptions?.enable_search === true && !isQwenAudio31RealtimeFlash(modelId)) {
    throw new UnsupportedFeatureError("Qwen realtime tools and providerOptions.enable_search cannot be enabled together.");
  }
};

const rejectObjectVoice = (voice: unknown) => {
  if (voice !== undefined && typeof voice !== "string") {
    throw new UnsupportedFeatureError('Provider "qwen" accepts string voice names only.');
  }
};

const mapRealtimeSession = (modelId: string, config: RealtimeSessionConfig) => {
  rejectObjectVoice(config.voice);
  assertQwenRealtimeConfig(modelId, config);
  return {
    ...(config.providerOptions ?? {}),
    modalities: config.outputAudioMediaType || config.voice ? ["text", "audio"] : ["text"],
    instructions: config.instructions,
    voice: config.voice,
    input_audio_format: "pcm",
    output_audio_format: "pcm",
    turn_detection: config.turnDetection,
    input_audio_transcription:
      typeof config.inputAudioTranscription === "object"
        ? config.inputAudioTranscription
        : config.inputAudioTranscription
          ? {}
          : undefined,
    tools: mapRealtimeTools(config)
  };
};

const encodeRealtimeData = (data: string | Uint8Array | ArrayBuffer) => {
  if (typeof data === "string") {
    return data.startsWith("data:") ? data.slice(data.indexOf(",") + 1) : data;
  }
  return Buffer.from(data instanceof Uint8Array ? data : new Uint8Array(data)).toString("base64");
};

class QwenRealtimeModel implements RealtimeModel {
  readonly provider = "qwen";
  get capabilities(): ModelCapabilities {
    if (this.modelId === AUDIO4_LIVE) return {
      ...realtimeCapabilities, vision: false,
      realtime: { ...realtimeCapabilities.realtime!, imageInput: false, fullDuplex: true, clientDelegation: true }
    };
    if (isQwenCloudRealtime(this.modelId)) return {
      ...realtimeCapabilities, vision: !isQwenAudioRealtime(this.modelId), webSearch: true,
      agentCapabilities: {
        ...realtimeCapabilities.agentCapabilities!,
        hostedWebSearch: true,
        remoteMcp: isQwenOmni38Realtime(this.modelId),
        // Docs describe mcp_approval_request for Omni 3.8 realtime. Approval stays
        // off, and this surface stays Tier B, until a live certification passes.
        approvalRequests: false,
        durableAgent: true,
        supportTier: "tier-b"
      },
      realtime: { ...realtimeCapabilities.realtime!, imageInput: !isQwenAudioRealtime(this.modelId) }
    };
    if (!isLiveTranslate38(this.modelId)) return realtimeCapabilities;
    return {
      ...realtimeCapabilities,
      tools: false,
      agentCapabilities: {
        ...realtimeCapabilities.agentCapabilities!,
        durableAgent: false,
        supportTier: "tier-c",
        hostedWebSearch: false,
        remoteMcp: false,
        approvalRequests: false
      },
      realtime: { ...realtimeCapabilities.realtime!, tools: false }
    };
  }

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly realtimeURL: string,
    private readonly connectionFactory?: RealtimeConnectionFactory
  ) {}

  async connect(config: RealtimeSessionConfig = {}, options?: RealtimeConnectOptions) {
    if (this.modelId === AUDIO4_LIVE) {
      assertQwenRealtimeConfig(this.modelId, config);
      const tools = (mapRealtimeTools(config) ?? []).map(tool => tool.function);
      const callbacks = audio4LiveCallbacks(config, tools, encodeRealtimeData);
      const endpoint = new URL(this.realtimeURL);
      endpoint.pathname = endpoint.pathname.replace(/\/realtime\/?$/, "/live");
      endpoint.searchParams.set("model", this.modelId);
      const connection = await (this.connectionFactory ?? openWebSocketConnection)(
        endpoint.toString(), { authorization: `Bearer ${this.apiKey}` }, options
      );
      const session = new CallbackRealtimeSession({
        provider: this.provider, modelId: this.modelId, capabilities: this.capabilities,
        config, connection, callbacks, initializationTimeoutMs: options?.timeoutMs ?? 15000
      });
      await session.initialize();
      return extendQwenCloudRealtimeSession(session, connection);
    }
    const liveTranslate = isLiveTranslate38(this.modelId);
    const cloudRealtime = isQwenCloudRealtime(this.modelId);
    const mapSession = liveTranslate ? liveTranslateSession : (value: RealtimeSessionConfig) => {
      const base = mapRealtimeSession(this.modelId, value);
      return cloudRealtime ? mapQwenCloudRealtimeSession(this.modelId, value, base) : base;
    };
    mapSession(config);
    let audioSent = false;
    let responseActive = false;
    const pendingMcpApprovals = new Set<string>();
    const imageTimes: number[] = [];
    const unsupported = () => { throw new UnsupportedFeatureError("LiveTranslate accepts streaming audio and images, not conversation commands."); };
    const url = appendQuery(this.realtimeURL, { model: this.modelId });
    const connection = await (this.connectionFactory ?? openWebSocketConnection)(
      url,
      { authorization: `Bearer ${this.apiKey}` },
      options
    );
    let fallbackRealtimeToolCallIndex = 0;
    const seenRealtimeToolCallIds = new Set<string>();
    const session = new CallbackRealtimeSession({
      provider: this.provider,
      modelId: this.modelId,
      capabilities: this.capabilities,
      config,
      connection,
      initializationTimeoutMs: liveTranslate || cloudRealtime ? (options?.timeoutMs ?? 15000) : undefined,
      callbacks: {
        ...(liveTranslate ? {
          isReadyPayload: (payload: Record<string, unknown>) => payload.type === "session.updated",
          isCloseAcknowledgementPayload: (payload: Record<string, unknown>) => payload.type === "session.finished"
        } : {}),
        ...(cloudRealtime ? { isReadyPayload: (payload: Record<string, unknown>) => payload.type === "session.updated" } : {}),
        parseEvent: (payload) => {
          if (payload.type === "response.created") responseActive = true;
          if (payload.type === "response.done") responseActive = false;
          const item = payload.item as Record<string, unknown> | undefined;
          if (cloudRealtime && payload.type === "conversation.item.created" && item?.type === "mcp_approval_request" && typeof item.id === "string") pendingMcpApprovals.add(item.id);
          return (cloudRealtime ? qwenCloudAudioEvent(payload, session.config) : undefined) ?? parseRealtimeEvent(
            payload,
            () => `qwen-realtime-tool-${fallbackRealtimeToolCallIndex++}`,
            seenRealtimeToolCallIds, liveTranslate || cloudRealtime,
            this.modelId
          );
        },
        buildInitialPayloads: (value) => [{ type: "session.update", session: mapSession(value) }],
        buildAudioPayloads: (frame: AudioFrame, sessionConfig) => {
          if (cloudRealtime) {
            validateQwenCloudAudioFrame(frame, sessionConfig);
            audioSent = true;
            const manual = sessionConfig.turnDetection === null;
            return [
              { type: "input_audio_buffer.append", audio: encodeRealtimeData(frame.data) },
              ...(frame.isFinal && manual ? [{ type: "input_audio_buffer.commit" }] : []),
              ...(frame.isFinal && manual && (sessionConfig.autoResponse ?? true) ? [{ type: "response.create" }] : [])
            ];
          }
          if (liveTranslate) {
            if (frame.mediaType !== "audio/pcm" || (frame.sampleRateHz !== undefined && frame.sampleRateHz !== 16000) || (frame.channels !== undefined && frame.channels !== 1)) throw new ConfigurationError("LiveTranslate input must be mono 16000 Hz PCM16.");
            const audio = encodeRealtimeData(frame.data);
            const bytes = decodeBase64WithLimit(audio, { maxBytes: QWEN_REALTIME_MAX_MESSAGE_BYTES, provider: "qwen", endpoint: "realtime" });
            if (!bytes.length || bytes.length % 2) throw new ConfigurationError("LiveTranslate audio requires nonempty PCM16 samples.");
            audioSent = true;
            return [{ type: "input_audio_buffer.append", audio }];
          }
          return [
            { type: "input_audio_buffer.append", audio: encodeRealtimeData(frame.data) },
            ...(frame.isFinal ? [{ type: "input_audio_buffer.commit" }] : []),
            ...(frame.isFinal && (sessionConfig.autoResponse ?? true) ? [{ type: "response.create" }] : [])
          ];
        },
        buildMediaPayloads: (frame: MediaFrame) => {
          if (isQwenAudioRealtime(this.modelId)) throw new UnsupportedFeatureError("Qwen Audio Realtime does not accept image or video frames.");
          if (!/^image\/(jpeg|jpg)$/i.test(frame.mediaType)) {
            throw new UnsupportedFeatureError("Qwen realtime media frames must be JPEG images.");
          }
          const image = encodeRealtimeData(frame.data);
          if (liveTranslate) {
            if (!audioSent) throw new ConfigurationError("Send audio before LiveTranslate image frames.");
            decodeBase64WithLimit(image, { maxBytes: 500 * 1024, provider: "qwen", endpoint: "realtime" });
            const now = performance.now();
            while (imageTimes.length && now - imageTimes[0]! >= 1000) imageTimes.shift();
            if (imageTimes.length >= 2) throw new ConfigurationError("LiveTranslate accepts at most two images per second.");
            imageTimes.push(now);
          }
          return [{ type: "input_image_buffer.append", image }];
        },
        buildTextPayloads: (text, sessionConfig) => liveTranslate ? unsupported() : [
          { type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text }] } },
          ...((sessionConfig.autoResponse ?? true) ? [{ type: "response.create" }] : [])
        ],
        buildToolResultPayloads: (result: ToolExecutionResult, sessionConfig) => liveTranslate ? unsupported() : [
          { type: "conversation.item.create", item: { type: "function_call_output", call_id: result.toolCallId, output: JSON.stringify(result.isError ? result.error : result.output ?? null) } },
          ...((sessionConfig.autoResponse ?? true) ? [{ type: "response.create" }] : [])
        ],
        buildUpdatePayloads: (value) => {
          if (cloudRealtime && responseActive && JSON.stringify(value.providerOptions?.mcpServers) !== JSON.stringify(session.config.providerOptions?.mcpServers)) throw new ConfigurationError("MCP configuration cannot change during an active response.");
          if (cloudRealtime && audioSent && (
            JSON.stringify(value.turnDetection) !== JSON.stringify(session.config.turnDetection) ||
            JSON.stringify(value.providerOptions?.audio) !== JSON.stringify(session.config.providerOptions?.audio) ||
            JSON.stringify(value.providerOptions?.video) !== JSON.stringify(session.config.providerOptions?.video) ||
            value.channels !== session.config.channels || value.inputSampleRateHz !== session.config.inputSampleRateHz ||
            value.outputSampleRateHz !== session.config.outputSampleRateHz || value.outputAudioMediaType !== session.config.outputAudioMediaType
          )) throw new ConfigurationError("Qwen realtime audio/video formats and turn detection must be set before audio starts.");
          if (isQwenAudioRealtime(this.modelId) && value.voice !== session.config.voice) throw new ConfigurationError("Qwen Audio Realtime voice is fixed after the initial session update.");
          return [{ type: "session.update", session: mapSession(value) }];
        },
        buildInterruptPayloads: () => liveTranslate ? unsupported() : [{ type: "response.cancel" }],
        buildClosePayloads: () => liveTranslate ? [{ type: "session.finish" }] : []
      }
    });
    await session.initialize();
    return extendQwenCloudRealtimeSession(session, connection, pendingMcpApprovals);
  }
}

export const createQwen = (
  options: QwenProviderOptions = {}
): QwenProvider => {
  const apiKey = options.apiKey ?? process.env.QWEN_API_KEY ?? process.env.DASHSCOPE_API_KEY;
  if (!apiKey) {
    throw new ConfigurationError("Missing Qwen API key.");
  }

  const workspaceURLs = options.workspaceId
    ? qwenWorkspaceURLs(options.workspaceId, options.region ?? "singapore")
    : undefined;
  const baseURL = assertTrustedEndpoint(
    options.baseURL ?? workspaceURLs?.baseURL ?? "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    {
      label: "Qwen baseURL",
      protocols: ["https"],
      allowUnsafe: options.allowUnsafeEndpoints
    }
  ).toString().replace(/\/+$/, "");
  const taskBaseURL = assertTrustedEndpoint(
    options.taskBaseURL ?? workspaceURLs?.taskBaseURL ?? qwenTaskBaseURLFrom(baseURL),
    {
      label: "Qwen taskBaseURL",
      protocols: ["https"],
      allowedHosts: [new URL(baseURL).hostname],
      allowUnsafe: options.allowUnsafeEndpoints
    }
  ).toString().replace(/\/+$/, "");
  const realtimeURL = assertTrustedEndpoint(
    options.realtimeURL ??
    workspaceURLs?.realtimeURL ??
    `${new URL(baseURL).protocol === "https:" ? "wss:" : "ws:"}//${new URL(baseURL).host}/api-ws/v1/realtime`,
    {
      label: "Qwen realtimeURL",
      protocols: ["wss"],
      allowedHosts: options.realtimeURL
        ? [new URL(baseURL).hostname]
        : [new URL(baseURL).hostname, "dashscope-intl.aliyuncs.com"],
      allowUnsafe: options.allowUnsafeEndpoints
    }
  ).toString();
  const realtimeEndpoint = new URL(realtimeURL);
  const inferenceURL = assertTrustedEndpoint(options.inferenceURL ??
    (/\/realtime$/.test(realtimeEndpoint.pathname)
      ? `${realtimeEndpoint.origin}${realtimeEndpoint.pathname.replace(/\/realtime$/, "/inference")}`
      : `${realtimeEndpoint.origin}/api-ws/v1/inference`), {
    label: "Qwen inferenceURL", protocols: ["wss"], allowedHosts: [new URL(baseURL).hostname], allowUnsafe: options.allowUnsafeEndpoints
  }).toString();
  const rawFetch = options.fetch ?? globalThis.fetch;
  const fetcher = withManualRedirect(rawFetch);
  const responseLimits = resolveAudioResponseLimits(options.responseLimits);
  const speechAudioMaxRedirects = options.speechAudioMaxRedirects ?? 3;
  if (!Number.isInteger(speechAudioMaxRedirects) || speechAudioMaxRedirects < 0 || speechAudioMaxRedirects > 10) {
    throw new ConfigurationError("Qwen speechAudioMaxRedirects must be an integer between 0 and 10.");
  }

  function imageGenerationModel(modelId: "qwen-image-3.5"): QwenImage35Model;
  function imageGenerationModel(modelId: string): ImageGenerationModel;
  function imageGenerationModel(modelId: string): ImageGenerationModel {
    return modelId === "qwen-image-3.5"
      ? new QwenImage35GenerationModel(modelId, apiKey!, taskBaseURL, fetcher)
      : new QwenImageGenerationModel(modelId, apiKey!, taskBaseURL, fetcher);
  }

  return createProviderAdapter({
    name: "qwen",
    experimentalDecisionModel: (modelId = "decision-model-preview") => createPortableQwenDecisionModel(modelId, { apiKey, baseURL: options.decisionBaseURL ?? baseURL, fetch: fetcher, allowUnsafeEndpoints: options.allowUnsafeEndpoints }),
    languageModel: withModelCapabilityPolicy(options, isKnownModel, (modelId) => {
      if (modelId === "qwen-audio-3.1-understanding") {
        if (!options.taskBaseURL && !options.baseURL && options.region && (!["singapore", "beijing"].includes(options.region) || (options.region === "beijing" && !options.workspaceId))) {
          throw new ConfigurationError("Qwen Audio Understanding supports the international endpoint or a Singapore or Beijing workspace.");
        }
        return audioUnderstandingModel(apiKey, taskBaseURL, fetcher);
      }
      if (/^qwen-audio-4-(tts|asr|asr-streaming|live)$/.test(modelId)) {
        throw new UnsupportedFeatureError("Use speechModel(), transcriptionModel() or realtimeModel() for Qwen Audio 4.");
      }
      assertQwenLanguageModel(modelId);
      if (isLiveTranslate38(modelId)) throw new UnsupportedFeatureError("Qwen 3.8 LiveTranslate requires realtimeModel(), not languageModel().");
      return new QwenLanguageModel(modelId, apiKey, baseURL, fetcher);
    }, {
      // Only unrecognized IDs use the generic mapping that these flags rely on.
      extensible: (modelId) => isKnownModel(modelId) ? [] :
        ["tools", "structuredOutput", "jsonMode", "toolChoice", "parallelToolCalls", "vision", "audioInput", "reasoning"]
    }),
    embeddingModel: (modelId) => createQwenTextEmbeddingModel(modelId, apiKey, baseURL, taskBaseURL, fetcher),
    decisionModel: (modelId = "decision-model-preview") => createQwenDecisionModel(modelId, { apiKey, baseURL: options.decisionBaseURL ?? baseURL, fetch: fetcher, allowUnsafeEndpoints: options.allowUnsafeEndpoints }),
    textEmbeddingModel: (modelId: string) => createQwenTextEmbeddingModel(modelId, apiKey, baseURL, taskBaseURL, fetcher),
    fileTranscriptionModel: (modelId: string) => createQwenFileTranscriptionModel(modelId, { apiKey, taskBaseURL, fetch: fetcher, allowUnsafeEndpoints: options.allowUnsafeEndpoints }),
    transcriptionModel: (modelId) => {
      if (/filetrans/.test(modelId)) throw new UnsupportedFeatureError("Use fileTranscriptionModel() for asynchronous file transcription.");
      if (modelId === "qwen-audio-3.0-asr-flash" || modelId === "qwen-audio-4-asr") return createQwenNativeTranscriptionModel(modelId, { apiKey, taskBaseURL, fetch: fetcher, allowUnsafeEndpoints: options.allowUnsafeEndpoints });
      return isQwenCloudStreamingASR(modelId)
        ? new QwenCloudStreamingASRModel(modelId, apiKey, inferenceURL, options.realtimeConnectionFactory)
        : new QwenTranscriptionModel(modelId, apiKey, baseURL, fetcher, responseLimits);
    },
    streamingASRModel: (modelId: string) => new QwenCloudStreamingASRModel(modelId, apiKey, inferenceURL, options.realtimeConnectionFactory),
    speechModel: (modelId) => isQwenCloudSpeech(modelId)
      ? new QwenCloudSpeechModel(modelId, apiKey, inferenceURL, options.realtimeConnectionFactory)
      : new QwenSpeechModel(
        modelId,
        apiKey,
        taskBaseURL,
        fetcher,
        responseLimits,
        options.speechAudioURLValidator,
        speechAudioMaxRedirects
      ),
    imageGenerationModel,
    videoGenerationModel: (modelId) => new QwenVideoGenerationModel(modelId, apiKey, taskBaseURL, fetcher),
    realtimeModel: (modelId) => new QwenRealtimeModel(modelId, apiKey, realtimeURL, options.realtimeConnectionFactory),
    files: new QwenFilesClient(apiKey, baseURL, fetcher),
    batches: new QwenBatchesClient(apiKey, baseURL, fetcher),
    rerankModel: (modelId: string) => new QwenRerankModelImpl(modelId, apiKey, taskBaseURL, fetcher),
    multimodalEmbeddingModel: (modelId: string) =>
      new QwenMultimodalEmbeddingModelImpl(modelId, apiKey, taskBaseURL, fetcher),
    tasks: new QwenTasksClientImpl(apiKey, taskBaseURL, fetcher),
    voices: createQwenVoicesClient(apiKey, taskBaseURL, fetcher),
    imageTranslationModel: (modelId = "qwen-mt-image-2.0") => createQwenImageTranslationModel(modelId, apiKey, taskBaseURL, fetcher),
    worlds: (modelId: QwenWorldModelId) => createQwenWorldsClient(modelId, apiKey, taskBaseURL, fetcher),
    temporaryKeys: createQwenTemporaryKeysClient(apiKey, taskBaseURL, fetcher),
    rawFetch
  }) as QwenProvider;
};

export const qwenWebSearchTool = (config: Record<string, unknown> = {}) =>
  hostedTool({
    name: "web_search",
    provider: "qwen",
    type: "web_search",
    toolClass: "web-search",
    config: config as unknown as JsonValue
  });

export const qwenWebExtractorTool = (config: Record<string, unknown> = {}) =>
  hostedTool({
    name: "web_extractor",
    provider: "qwen",
    type: "web_extractor",
    toolClass: "web-extraction",
    config: config as unknown as JsonValue
  });

export const qwenCodeInterpreterTool = (config: Record<string, unknown> = {}) =>
  hostedTool({
    name: "code_interpreter",
    provider: "qwen",
    type: "code_interpreter",
    toolClass: "code-execution",
    config: config as unknown as JsonValue
  });

export const qwenFileSearchTool = (config: Record<string, unknown> = {}) =>
  hostedTool({
    name: "file_search",
    provider: "qwen",
    type: "file_search",
    toolClass: "file-search",
    config: config as unknown as JsonValue
  });

export const qwenMcpTool = (config: Record<string, unknown>) =>
  hostedTool({
    name: typeof config.server_label === "string" ? config.server_label : "mcp",
    provider: "qwen",
    type: "mcp",
    toolClass: "remote-mcp",
    config: config as unknown as JsonValue
  });

export const qwenWebSearchImageTool = (config: Record<string, unknown> = {}) =>
  hostedTool({
    name: "web_search_image",
    provider: "qwen",
    type: "web_search_image",
    toolClass: "custom",
    config: config as unknown as JsonValue
  });

export const qwenImageSearchTool = (config: Record<string, unknown> = {}) =>
  hostedTool({
    name: "image_search",
    provider: "qwen",
    type: "image_search",
    toolClass: "custom",
    config: config as unknown as JsonValue
  });
