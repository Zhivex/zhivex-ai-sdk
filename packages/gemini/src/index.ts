import { type ModelCapabilityPolicyOptions, withModelCapabilityPolicy } from "./model-capability-policy.js";
import { randomUUID } from "node:crypto"; // Node 18 has no global Web Crypto.
import { duplexCallbacks, duplexId } from "./duplex.js";
import {
  assertNeonInteraction, createNeonInteraction, requiresImplicitCaching, usesGeminiLongDecode, generateNeonContent,
  shouldContinueNeonInteraction, streamNeonContent, streamNeonInteraction
} from "./neon.js";
import { createGeminiDecisionModel } from "./decision.js";
import { toBase64 } from "./encoding.js";
import { normalizeInteractionUsage, normalizeGenerateContentUsage } from "./usage.js";
import { mapResponseParts, requestsThoughts, thoughtPart } from "./thoughts.js";
import { systemInstruction, mapMessages, mapNeonContent, toGeminiSchema, mapTools } from "./messages.js";
import { geminiTextProfiles, modelCapabilities, assertCurrentGeminiGenerateInput, assertCurrentGeminiInteractionBody, generationConfig, usesGeminiThinkingLevel } from "./model-profiles.js";
import { createGeminiSearchUsage } from "./search-usage.js";
import { createGroundingCollector } from "./grounding.js";
import {
  capabilities,
  groundedCapabilities,
  imageGenerationCapabilities,
  isGemini4LiveModel,
  isGeminiLiveTranslateModel,
  isGeminiLiveTranscribeModel,
  musicGenerationCapabilities,
  realtimeCapabilities,
  speechCapabilities,
  transcriptionCapabilities,
  videoGenerationCapabilities,
} from "./capabilities.js";

import {
  CallbackRealtimeSession,
  ConfigurationError,
  ProviderHTTPError,
  ValidationError,
  UnsupportedFeatureError,
  assertTrustedEndpoint,
  createMcpToolSet,
  createProviderAdapter,
  decodeBase64WithLimit,
  encodeAudioFrame,
  encodeMediaFrame,
  isCallableToolDefinition,
  toolInputJsonSchema,
  isHostedToolDefinition,
  normalizeFinishReason,
  openWebSocketConnection,
  readBodyWithLimit,
  readErrorBodyWithLimit,
  readJsonWithLimit,
  streamSSE,
  toToolSet,
  toolResultPayload,
  unsupportedBrowserToken,
  withManualRedirect,
  withRetry,
  withResponseRetry,
  withTimeoutSignal,
  type AudioInput,
  type BatchCreateInput,
  type BatchJob,
  type BatchGetInput,
  type BatchListInput,
  type BatchCancelInput,
  type BatchDeleteInput,
  type BatchesClient,
  type CachedContent,
  type CallableProviderAdapter,
  type ContextCacheCreateInput,
  type ContextCacheDeleteInput,
  type ContextCacheGetInput,
  type ContextCacheListInput,
  type ContextCachesClient,
  type EmbedInput,
  type EmbeddingModel,
  type EmbedResult,
  type EmbedValue,
  type FileDeleteInput,
  type FileGetInput,
  type FileListInput,
  type FileSearchStore,
  type FileSearchStoreCreateInput,
  type FileSearchStoreDeleteInput,
  type FileSearchStoreGetInput,
  type FileSearchStoreImportInput,
  type FileSearchStoreListInput,
  type FileSearchStoreUploadInput,
  type FileSearchStoresClient,
  type FileUploadInput,
  type FilesClient,
  type GenerateResult,
  type GeneratedMedia,
  type GroundedGenerateResult,
  type GroundedLanguageModel,
  type HostedToolDefinition,
  type ImageGenerationModel,
  type ImageGenerationResult,
  type Interaction,
  type InteractionCancelInput,
  type InteractionContent,
  type InteractionCreateInput,
  type InteractionDeleteInput,
  type InteractionGetInput,
  type InteractionResumeInput,
  type InteractionsClient,
  type JsonValue,
  type LanguageModel,
  type MediaInput,
  type ModelCapabilities,
  type ModelGenerateInput,
  type ModelMessage,
  type MusicGenerationModel,
  type MusicGenerationResult,
  type PredictionModel,
  type PredictionModelInput,
  type PredictionOperation,
  type PredictionOperationInput,
  type PredictionResult,
  type RealtimeConnectOptions,
  type RealtimeConnectionFactory,
  type RealtimeEvent,
  type RealtimeModel,
  type RealtimeSessionConfig,
  type RealtimeTokenResult,
  type SpeechModel,
  type SpeechResult,
  type StreamEvent,
  type ToolSet,
  type TranscriptionModel,
  type TranscriptionResult,
  type UploadedFile,
  type VideoGenerationModel,
  type VideoGenerationResult
} from "@zhivex-ai/core/provider";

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

const encodeGeminiPathSegment = (value: string, label: string) => {
  if (!value || value === "." || value === ".." || /[\\/?#\s]/.test(value)) {
    throw new ConfigurationError(`${label} must be a non-empty opaque identifier without path separators.`);
  }
  return encodeURIComponent(value);
};

const encodeGeminiResourceName = (value: string, label: string) => {
  if (!value || /[\\?#]/.test(value)) {
    throw new ConfigurationError(`${label} must be a non-empty resource name without query or fragment delimiters.`);
  }
  const segments = value.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new ConfigurationError(`${label} must not contain empty or traversal path segments.`);
  }
  return segments.map(encodeURIComponent).join("/");
};

export interface GeminiLanguageModelOptions {
  /** Opt in to provider request logging. Defaults to false, regardless of project settings. */
  store?: boolean;
  /** Start from a GenerateContent checkpoint, using the original messages. */
  continuationToken?: string;
  topP?: number;
  topK?: number;
  stopSequences?: string[];
  candidateCount?: number;
  responseMimeType?: string;
  [key: string]: unknown;
}

const MIB = 1024 * 1024;
const MAX_JSON_RESPONSE_BYTES = 128 * MIB;
const MAX_MEDIA_RESPONSE_BYTES = 64 * MIB;
const MAX_ERROR_RESPONSE_BYTES = 64 * 1024;

const diagnosticEndpoint = (response: Response): string | undefined => {
  if (!response.url) {
    return undefined;
  }
  try {
    const endpoint = new URL(response.url);
    endpoint.username = "";
    endpoint.password = "";
    endpoint.search = "";
    endpoint.hash = "";
    return endpoint.toString();
  } catch {
    return undefined;
  }
};

const parseJson = async (response: Response): Promise<any> => {
  if (!response.ok) {
    const body = await readErrorBodyWithLimit(response, MAX_ERROR_RESPONSE_BYTES);
    throw new ProviderHTTPError(`Gemini request failed with status ${response.status}.`, response.status, {
      responseBody: body
    });
  }
  return readJsonWithLimit(response, {
    maxBytes: MAX_JSON_RESPONSE_BYTES,
    provider: "gemini",
    endpoint: diagnosticEndpoint(response)
  });
};

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (ms <= 0) {
      resolve();
      return;
    }
    if (signal?.aborted) {
      reject(new Error("Operation aborted."));
      return;
    }

    const timeout = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timeout);
      reject(new Error("Operation aborted."));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

const generateContentStorage = (options: Record<string, unknown> | undefined) => {
  const store = options?.store;
  if (store !== undefined && typeof store !== "boolean") {
    throw new ConfigurationError("Gemini GenerateContent store must be a boolean.");
  }
  return store ?? false;
};

const splitGenerationConfig = (providerOptions: Record<string, unknown> | undefined) => {
  const { generationConfig, ...rest } = providerOptions ?? {};
  return {
    generationConfig:
      generationConfig && typeof generationConfig === "object" ? (generationConfig as Record<string, unknown>) : {},
    providerOptions: { ...rest, store: generateContentStorage(rest) }
  };
};

const mediaInputToPart = (media: MediaInput) =>
  media.uri
    ? {
        fileData: {
          mimeType: media.mediaType,
          fileUri: media.uri
        }
      }
    : {
        inlineData: {
          mimeType: media.mediaType,
          data: media.data ? toBase64(media.data) : ""
        }
      };

const embeddingValueToPart = (value: EmbedValue, modelId: string) => {
  if (typeof value === "string") {
    return { text: value };
  }

  if (modelId !== "gemini-embedding-2") {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" does not support multimodal embedding values. Use "gemini-embedding-2" for Gemini multimodal embeddings.`
    );
  }

  if (!value.uri && value.data === undefined) {
    throw new UnsupportedFeatureError('Provider "gemini" requires embedding media values to include "data" or "uri".');
  }

  return mediaInputToPart(value);
};

const sanitizeMediaResponse = (value: unknown, parentKey?: string): unknown => {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeMediaResponse(item, parentKey));
  }
  if (!value || typeof value !== "object") {
    return value;
  }

  const record = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(record)
      .filter(([key]) => {
        if (["videoBytes", "bytesBase64Encoded", "imageBytes", "audioContent"].includes(key)) {
          return false;
        }
        return key !== "data" || !(
          parentKey === "inlineData" ||
          parentKey === "inline_data" ||
          "mimeType" in record ||
          "mime_type" in record
        );
      })
      .map(([key, nested]) => [key, sanitizeMediaResponse(nested, key)])
  );
};

const decodeMedia = (data: string, endpoint: string) =>
  decodeBase64WithLimit(data, {
    maxBytes: MAX_MEDIA_RESPONSE_BYTES,
    provider: "gemini",
    endpoint
  });

const collectInlineMedia = (
  json: any,
  fallbackMediaType: string,
  endpoint: string
): { media: GeneratedMedia[]; text?: string } => {
  const text: string[] = [];
  const media: GeneratedMedia[] = [];
  const candidates = Array.isArray(json.candidates) ? json.candidates : [];

  for (const candidate of candidates) {
    const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
    for (const part of parts) {
      // Some image models return intermediate thoughts and draft images by default.
      if (part.thought) continue;
      if (typeof part.text === "string" && part.text) {
        text.push(part.text);
      }
      const inlineData = part.inlineData ?? part.inline_data;
      if (inlineData?.data) {
        media.push({
          data: decodeMedia(inlineData.data, endpoint),
          mediaType: inlineData.mimeType ?? inlineData.mime_type ?? fallbackMediaType,
          text: typeof part.text === "string" ? part.text : undefined
        });
      }
    }
  }

  return {
    media,
    text: text.length ? text.join("\n") : undefined
  };
};

const mediaInputToVeoImage = (media: MediaInput) =>
  media.uri
    ? {
        gcsUri: media.uri,
        mimeType: media.mediaType
      }
    : {
        bytesBase64Encoded: media.data ? toBase64(media.data) : "",
        mimeType: media.mediaType
      };

const collectVideos = (json: any, endpoint: string): GeneratedMedia[] => {
  const samples =
    json.response?.generateVideoResponse?.generatedSamples ??
    json.response?.generatedVideos ??
    json.response?.generated_videos ??
    [];

  return (Array.isArray(samples) ? samples : [])
    .map((sample: any) => sample.video ?? sample)
    .map((video: any): GeneratedMedia => ({
      data: video.videoBytes
        ? decodeMedia(video.videoBytes, endpoint)
        : video.bytesBase64Encoded
          ? decodeMedia(video.bytesBase64Encoded, endpoint)
          : undefined,
      uri: video.uri ?? video.gcsUri,
      mediaType: video.mimeType ?? "video/mp4",
      providerMetadata: sanitizeMediaResponse(video) as Record<string, unknown>
    }))
    .filter((video) => Boolean(video.data || video.uri));
};

const GEMINI_UPLOAD_MAX_BYTES = 64 * 1024 * 1024;

const rejectOversizedUpload = () => {
  throw new ValidationError("Gemini file uploads must not exceed 64 MiB.");
};

const blobFromBytes = (bytes: Uint8Array): Blob =>
  new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer]);

const uploadBody = async (data: FileUploadInput["data"]): Promise<{ body: Blob; byteLength: number }> => {
  if (typeof data === "string") {
    if (data.length > GEMINI_UPLOAD_MAX_BYTES) rejectOversizedUpload();
    const bytes = new TextEncoder().encode(data);
    if (bytes.byteLength > GEMINI_UPLOAD_MAX_BYTES) rejectOversizedUpload();
    return { body: blobFromBytes(bytes), byteLength: bytes.byteLength };
  }
  if (data instanceof Uint8Array) {
    if (data.byteLength > GEMINI_UPLOAD_MAX_BYTES) rejectOversizedUpload();
    return { body: blobFromBytes(data), byteLength: data.byteLength };
  }
  if (data instanceof ArrayBuffer) {
    if (data.byteLength > GEMINI_UPLOAD_MAX_BYTES) rejectOversizedUpload();
    return { body: new Blob([data]), byteLength: data.byteLength };
  }
  if (data.size > GEMINI_UPLOAD_MAX_BYTES) rejectOversizedUpload();
  return { body: data, byteLength: data.size };
};

const normalizeUploadedFile = (json: any): UploadedFile => {
  const file = json.file ?? json;
  return {
    name: file.name ?? "",
    uri: file.uri ?? file.fileUri ?? file.file_uri,
    mimeType: file.mimeType ?? file.mime_type,
    sizeBytes: file.sizeBytes ?? file.size_bytes,
    state: file.state,
    displayName: file.displayName ?? file.display_name,
    rawResponse: json,
    providerMetadata: file
  };
};

const normalizeFileSearchStore = (json: any): FileSearchStore => ({
  name: json.name ?? "",
  displayName: json.displayName ?? json.display_name,
  createTime: json.createTime ?? json.create_time,
  updateTime: json.updateTime ?? json.update_time,
  rawResponse: json,
  providerMetadata: json
});

const normalizeCachedContent = (json: any): CachedContent => ({
  name: json.name ?? "",
  model: json.model,
  displayName: json.displayName ?? json.display_name,
  createTime: json.createTime ?? json.create_time,
  updateTime: json.updateTime ?? json.update_time,
  expireTime: json.expireTime ?? json.expire_time,
  usageMetadata: json.usageMetadata ?? json.usage_metadata,
  rawResponse: json,
  providerMetadata: json
});

const normalizeBatchJob = (json: any): BatchJob => ({
  name: json.name ?? "",
  model: json.model,
  state: json.state ?? json.metadata?.state,
  done: json.done,
  createTime: json.createTime ?? json.create_time ?? json.metadata?.createTime,
  updateTime: json.updateTime ?? json.update_time ?? json.metadata?.updateTime,
  rawResponse: json,
  providerMetadata: json
});

const interactionContent = (step: any): InteractionContent[] =>
  Array.isArray(step?.content) ? step.content.filter((content: unknown) => content && typeof content === "object") : [];

const normalizeInteraction = (json: any): Interaction => {
  const steps = Array.isArray(json.steps) ? json.steps : undefined;
  const latestModelOutput = steps?.slice().reverse().find((step: any) => step?.type === "model_output");
  const latestContent = latestModelOutput
    ? interactionContent(latestModelOutput)
    : Array.isArray(json.outputs) ? interactionContent({ content: json.outputs }) : [];
  const derivedOutputs = latestContent.length
    ? latestContent
    : steps?.filter((step: any) => step?.type === "function_call");
  const text = latestContent
    .filter((content) => content.type === "text" && typeof content.text === "string")
    .map((content) => content.text)
    .join("");
  const findOutput = (type: string) => latestContent.slice().reverse().find((content) => content.type === type);

  return {
    id: json.id ?? json.name ?? "",
    name: json.name,
    model: json.model,
    agent: json.agent,
    status: json.status,
    object: json.object,
    createTime: json.created ?? json.createTime,
    updateTime: json.updated ?? json.updateTime,
    previousInteractionId: json.previous_interaction_id ?? json.previousInteractionId,
    ...(json.continuation_token ? { continuationToken: json.continuation_token } : {}),
    ...(json.usage?.initial_input_tokens !== undefined ? { initialInputTokens: json.usage.initial_input_tokens } : {}),
    environmentId: json.environment_id ?? json.environmentId,
    steps,
    outputs: Array.isArray(json.outputs) ? json.outputs : derivedOutputs,
    outputText: json.output_text ?? json.outputText ?? (text || undefined),
    outputImage: json.output_image ?? json.outputImage ?? findOutput("image"),
    outputAudio: json.output_audio ?? json.outputAudio ?? findOutput("audio"),
    outputVideo: json.output_video ?? json.outputVideo ?? findOutput("video"),
    usage: normalizeInteractionUsage(json.usage),
    error: json.error,
    rawResponse: json,
    providerMetadata: json
  };
};

const normalizeOperation = (json: any): PredictionOperation => ({
  name: json.name ?? "",
  done: json.done,
  response: json.response,
  error: json.error,
  metadata: json.metadata,
  rawResponse: json
});

const normalizePredictionResult = (json: any): PredictionResult => ({
  predictions: json.predictions,
  operationName: json.name,
  operation: json.name || json.done !== undefined ? normalizeOperation(json) : undefined,
  rawResponse: json,
  providerMetadata: json
});

const appendQuery = (url: string, query: Record<string, string | number | undefined>) => {
  const parsed = new URL(url);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) {
      parsed.searchParams.set(key, String(value));
    }
  }
  return parsed.toString();
};

const geminiUploadBaseURL = (baseURL: string) => baseURL.replace(/\/v1beta\/?$/, "/upload/v1beta");

const pollGeminiOperation = async (
  operation: PredictionOperation,
  baseURL: string,
  apiKey: string,
  fetcher: typeof globalThis.fetch,
  options: { pollIntervalMs?: number; timeoutMs?: number; abortSignal?: AbortSignal; maxRetries?: number; retryBackoffMs?: number }
) => {
  if (options.pollIntervalMs === undefined && options.timeoutMs === undefined) {
    return operation;
  }

  const startedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? 600_000;
  let current = operation;

  while (!current.done) {
    if (Date.now() - startedAt >= timeoutMs) {
      throw new Error(`Gemini operation "${operation.name}" timed out after ${timeoutMs}ms.`);
    }
    await sleep(options.pollIntervalMs ?? 5_000, options.abortSignal);
    const response = await withRetry(
      () =>
        fetcher(`${baseURL}/${encodeGeminiResourceName(current.name, "Gemini operation name")}?key=${apiKey}`, {
          method: "GET",
          signal: options.abortSignal
        }),
      options
    );
    current = normalizeOperation(await parseJson(response));
  }

  return current;
};

const interactionHostedToolTypes: Record<string, string> = {
  googleSearch: "google_search",
  google_search: "google_search",
  googleMaps: "google_maps",
  google_maps: "google_maps",
  urlContext: "url_context",
  url_context: "url_context",
  fileSearch: "file_search",
  file_search: "file_search",
  codeExecution: "code_execution",
  code_execution: "code_execution",
  computerUse: "computer_use",
  computer_use: "computer_use"
};

const interactionConfigKey = (key: string) => key.replace(/[A-Z]/g, (character) => `_${character.toLowerCase()}`);

const mapInteractionConfigValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(mapInteractionConfigValue);
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, nestedValue]) => [
      interactionConfigKey(key),
      mapInteractionConfigValue(nestedValue)
    ])
  );
};

const mapInteractionHostedTool = (tool: HostedToolDefinition) => {
  if (tool.provider && tool.provider !== "gemini") {
    throw new UnsupportedFeatureError(
      `Provider "gemini" does not support hosted tools declared for provider "${tool.provider}".`
    );
  }

  const type = interactionHostedToolTypes[tool.type];
  if (!type) {
    throw new UnsupportedFeatureError(
      `Provider "gemini" does not support hosted tool type "${tool.type}" through the Interactions API.`
    );
  }

  const rawConfig = tool.config && typeof tool.config === "object"
    ? { ...(tool.config as Record<string, unknown>) }
    : {};
  if (type === "computer_use" && rawConfig.environment === undefined && typeof rawConfig.screen === "string") {
    rawConfig.environment = rawConfig.screen;
  }
  delete rawConfig.screen;
  delete rawConfig.type;

  return {
    type,
    ...(mapInteractionConfigValue(rawConfig) as Record<string, unknown>)
  };
};

const mapInteractionTools = (tools: ToolSet) => {
  const mapped = Object.values(tools).map((tool) => {
    if (isCallableToolDefinition(tool)) {
      return {
        type: "function",
        name: tool.name,
        ...(tool.description ? { description: tool.description } : {}),
        parameters: toGeminiSchema(toolInputJsonSchema(tool.schema))
      };
    }
    return mapInteractionHostedTool(tool);
  });

  return mapped.length ? mapped : undefined;
};

const mapToolConfig = (
  toolChoice: ModelGenerateInput["toolChoice"],
  tools: ModelGenerateInput["tools"],
  messages: ModelMessage[]
) => {
  const latestMessage = messages.at(-1);
  if (latestMessage?.role === "tool" && toolChoice !== "none") {
    return undefined;
  }

  if (!toolChoice || toolChoice === "auto") {
    return undefined;
  }

  if (toolChoice === "none") {
    return {
      functionCallingConfig: {
        mode: "NONE"
      }
    };
  }

  if (toolChoice === "required") {
    return {
      functionCallingConfig: {
        mode: "ANY"
      }
    };
  }

  const selectedTool = tools?.[toolChoice.toolName];
  if (selectedTool && isHostedToolDefinition(selectedTool)) {
    throw new UnsupportedFeatureError('Provider "gemini" does not support selecting a hosted tool by name.');
  }

  return {
    functionCallingConfig: {
      mode: "ANY",
      allowedFunctionNames: [toolChoice.toolName]
    }
  };
};

const mapRealtimeProviderOptions = (providerOptions: Record<string, unknown> | undefined) =>
  providerOptions
    ? Object.fromEntries(
        Object.entries(providerOptions).filter(
          ([key]) =>
            ![
              "headers",
              "realtime_url",
              "realtime_query",
              "access_token",
              "accessToken",
              "apiVersion",
              "api_version",
              "translationConfig"
            ].includes(key)
        )
      )
    : {};

const isGemini38LiveModel = (modelId: string) => /^gemini-3\.8-live(?:-extended-thinking)?$/i.test(modelId.trim());
const isGemini38ThinkingModel = (modelId: string) => modelId.trim().toLowerCase() === "gemini-3.8-live-extended-thinking";

const isGemini31FlashLiveModel = (modelId: string) => /^gemini-3\.1-flash-live(?:-preview)?$/i.test(modelId.trim());

const geminiRealtimeURL = (baseURL: string, apiKey: string, providerOptions?: Record<string, unknown>) => {
  const override = providerOptions?.realtime_url;
  if (typeof override === "string" && override) {
    return override;
  }

  const url = new URL(baseURL);
  url.protocol = url.protocol === "https:" ? "wss:" : url.protocol === "http:" ? "ws:" : url.protocol;
  const apiVersion = providerOptions?.apiVersion ?? providerOptions?.api_version ?? "v1beta";
  url.pathname = `/ws/google.ai.generativelanguage.${String(apiVersion)}.GenerativeService.BidiGenerateContent`;
  const extraQuery = providerOptions?.realtime_query;
  if (extraQuery && typeof extraQuery === "object" && !Array.isArray(extraQuery)) {
    for (const [key, value] of Object.entries(extraQuery as Record<string, unknown>)) {
      if (value != null) {
        url.searchParams.set(key, String(value));
      }
    }
  }
  const accessToken = providerOptions?.access_token ?? providerOptions?.accessToken;
  if (typeof accessToken === "string" && accessToken) {
    url.searchParams.set("access_token", accessToken);
  } else {
    url.searchParams.set("key", apiKey);
  }
  return url.toString();
};

const geminiRealtimeHeaders = (providerOptions?: Record<string, unknown>) =>
  typeof providerOptions?.headers === "object" && providerOptions.headers && !Array.isArray(providerOptions.headers)
    ? Object.fromEntries(
        Object.entries(providerOptions.headers as Record<string, unknown>).map(([key, value]) => [key, String(value)])
      )
    : {};

const mapRealtimeTranscriptionConfig = (value: boolean | Record<string, unknown> | undefined) => {
  if (value === true) {
    return {};
  }
  return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
};

const isGemini4LiveBackgroundReasoning = (modelId: string, config: RealtimeSessionConfig) =>
  isGemini4LiveModel(modelId) && ["low", "medium", "high"].some((effort) => effort === config.reasoning?.effort);

const mapRealtimeThinkingConfig = (config: RealtimeSessionConfig, modelId: string) => {
  if (!config.reasoning) {
    return undefined;
  }

  const thinkingConfig = {
    ...(config.reasoning.effort ? { thinkingLevel: isGemini4LiveModel(modelId) ? config.reasoning.effort.toUpperCase() : config.reasoning.effort } : {}),
    ...(config.reasoning.budgetTokens !== undefined ? { thinkingBudget: config.reasoning.budgetTokens } : {}),
    ...(config.reasoning.includeThoughts !== undefined ? { includeThoughts: config.reasoning.includeThoughts } : {})
  };
  return Object.keys(thinkingConfig).length ? thinkingConfig : undefined;
};

const isGemini4LiveTranslateModel = (modelId: string) => modelId.trim().toLowerCase() === "gemini-4-live-translate";

const mapRealtimeTranslationConfig = (config: RealtimeSessionConfig, modelId: string) => {
  const providerTranslationConfig =
    config.providerOptions &&
    typeof config.providerOptions.translationConfig === "object" &&
    config.providerOptions.translationConfig &&
    !Array.isArray(config.providerOptions.translationConfig)
      ? (config.providerOptions.translationConfig as Record<string, unknown>)
      : {};

  const translationConfig = {
    ...providerTranslationConfig,
    ...(config.translation?.targetLanguage ? { targetLanguageCode: config.translation.targetLanguage } : {}),
    ...(!isGemini4LiveTranslateModel(modelId) && config.translation?.sourceLanguage ? { sourceLanguageCode: config.translation.sourceLanguage } : {})
  };

  return Object.keys(translationConfig).length ? translationConfig : undefined;
};

const assertGeminiRealtimeTranslateConfig = (config: RealtimeSessionConfig, modelId: string) => {
  if (!isGeminiLiveTranslateModel(modelId)) {
    return;
  }

  if (config.mode && config.mode !== "translation") {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" only supports realtime translation mode.`
    );
  }

  if (!config.translation?.targetLanguage) {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" requires "translation.targetLanguage".`
    );
  }

  const tools = toToolSet(config.tools);
  if (tools && Object.keys(tools).length > 0) {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" does not support realtime tools.`
    );
  }

  if (config.reasoning) {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" does not support realtime reasoning.`
    );
  }

  if (isGemini4LiveTranslateModel(modelId)) {
    const raw = config.providerOptions;
    if (config.translation?.sourceLanguage) {
      throw new UnsupportedFeatureError("Gemini 4 Live Translate detects the source language automatically.");
    }
    if (raw?.tools !== undefined || raw?.generationConfig !== undefined || raw?.generation_config !== undefined) {
      throw new UnsupportedFeatureError("Configure Gemini 4 Live Translate through the shared session fields.");
    }
  } else if (config.instructions || config.translation?.instructions) {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" does not support realtime system instructions.`
    );
  }
};

const assertGeminiRealtimeTranscribeConfig = (config: RealtimeSessionConfig, modelId: string) => {
  if (!isGeminiLiveTranscribeModel(modelId)) {
    return;
  }

  if (config.mode && config.mode !== "transcription") {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" only supports realtime transcription mode.`
    );
  }
  if (config.voice || config.outputAudioTranscription) {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" produces text transcripts and does not support audio output.`
    );
  }
  if (config.translation) {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" does not support realtime translation.`
    );
  }
  const tools = toToolSet(config.tools);
  if (tools && Object.keys(tools).length > 0) {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" does not support realtime tools.`
    );
  }
  if (config.reasoning || config.instructions) {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" does not support reasoning or system instructions.`
    );
  }
};

const rejectObjectVoice = (voice: unknown) => {
  if (voice !== undefined && typeof voice !== "string") {
    throw new UnsupportedFeatureError('Provider "gemini" accepts string voice names only.');
  }
};

const assertGeminiRealtimeConfig = (config: RealtimeSessionConfig, modelId: string) => {
  rejectObjectVoice(config.voice);
  assertGeminiRealtimeTranslateConfig(config, modelId);
  assertGeminiRealtimeTranscribeConfig(config, modelId);

  if (config.toolChoice !== undefined && !["auto", "none"].includes(String(config.toolChoice))) {
    throw new UnsupportedFeatureError(
      "Gemini Live supports automatic tool selection or tool disabling, but not required or named tool choice."
    );
  }

  if (isGemini4LiveModel(modelId)) {
    const { effort, budgetTokens, includeThoughts } = config.reasoning ?? {};
    if ((effort !== undefined && !["minimal", "low", "medium", "high"].includes(effort)) || budgetTokens !== undefined) {
      throw new UnsupportedFeatureError("Gemini 4 Live supports minimal, low, medium, or high effort, not thinking budgets.");
    }
    if (includeThoughts === true && !isGemini4LiveBackgroundReasoning(modelId, config)) {
      throw new UnsupportedFeatureError("Gemini 4 Live thought summaries require low, medium, or high effort.");
    }
    const raw = config.providerOptions;
    if (raw?.tools !== undefined || raw?.generationConfig !== undefined || raw?.generation_config !== undefined) {
      throw new UnsupportedFeatureError("Configure Gemini 4 Live tools and reasoning through the shared session fields.");
    }
  }

  if (isGemini38LiveModel(modelId)) {
    const raw = config.providerOptions as Record<string, any> | undefined;
    const reasoning = config.reasoning;
    const level = reasoning?.effort ?? raw?.generationConfig?.thinkingConfig?.thinkingLevel;
    const budget = reasoning?.budgetTokens ?? raw?.generationConfig?.thinkingConfig?.thinkingBudget;
    if (budget !== undefined || (level !== undefined &&
      (!isGemini38ThinkingModel(modelId) || !["low", "medium", "high"].includes(level)))) {
      throw new UnsupportedFeatureError("Gemini 3.8 Live does not accept thinking budgets; only Extended Thinking accepts low, medium, or high effort.");
    }
    if (raw?.tools !== undefined || raw?.generationConfig !== undefined || raw?.generation_config !== undefined) {
      throw new UnsupportedFeatureError("Configure Gemini 3.8 Live tools and reasoning through the shared session fields.");
    }
  }
  if (!isGemini31FlashLiveModel(modelId)) {
    return;
  }

  if (config.affectiveDialog !== undefined) {
    throw new UnsupportedFeatureError(
      'Model "gemini/gemini-3.1-flash-live-preview" does not support realtime affectiveDialog.'
    );
  }

  if (config.proactiveAudio !== undefined) {
    throw new UnsupportedFeatureError(
      'Model "gemini/gemini-3.1-flash-live-preview" does not support realtime proactiveAudio.'
    );
  }
};

const mapLiveTools = (config: RealtimeSessionConfig, modelId: string) => {
  const tools = mapTools(toToolSet(config.tools));
  if (!isGemini38LiveModel(modelId) && !isGemini4LiveBackgroundReasoning(modelId, config)) return tools;
  return tools?.map((entry) => "functionDeclarations" in entry ? {
    ...entry,
    functionDeclarations: (entry.functionDeclarations as Record<string, unknown>[]).map((declaration) => ({
      ...declaration, behavior: "NON_BLOCKING"
    }))
  } : entry);
};

const geminiRealtimeSetup = (config: RealtimeSessionConfig, modelId: string) => {
  const translationConfig = mapRealtimeTranslationConfig(config, modelId);
  const thinkingConfig = mapRealtimeThinkingConfig(config, modelId);
  const translate4 = isGemini4LiveTranslateModel(modelId);
  const instructions = translate4 ? config.translation?.instructions ?? config.instructions : config.instructions;
  return {
    setup: {
      model: `models/${modelId}`,
      generationConfig: {
        responseModalities: [isGeminiLiveTranscribeModel(modelId) ? "TEXT" : "AUDIO"],
        ...(config.voice
          ? {
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: config.voice
                  }
                }
              }
            }
          : {}),
        ...(thinkingConfig ? { thinkingConfig } : {}),
        ...(translate4 && translationConfig ? { translationConfig } : {})
      },
      ...(!translate4 && translationConfig ? { translationConfig } : {}),
      ...(mapRealtimeTranscriptionConfig(
        config.inputAudioTranscription ??
          (config.inputTranscription || isGeminiLiveTranscribeModel(modelId) ? true : undefined)
      )
        ? {
            inputAudioTranscription: mapRealtimeTranscriptionConfig(
              config.inputAudioTranscription ??
                (config.inputTranscription || isGeminiLiveTranscribeModel(modelId) ? true : undefined)
            )
          }
        : {}),
      ...(mapRealtimeTranscriptionConfig(config.outputAudioTranscription)
        ? { outputAudioTranscription: mapRealtimeTranscriptionConfig(config.outputAudioTranscription) }
        : {}),
      ...(config.mediaResolution ? { mediaResolution: config.mediaResolution } : {}),
      ...(config.affectiveDialog !== undefined ? { enableAffectiveDialog: config.affectiveDialog } : {}),
      ...(config.proactiveAudio !== undefined ? { proactivity: { proactiveAudio: config.proactiveAudio } } : {}),
      ...(instructions
        ? {
            systemInstruction: {
              parts: [{ text: instructions }]
            }
          }
        : {}),
      ...(config.toolChoice !== "none" && mapLiveTools(config, modelId)
        ? { tools: mapLiveTools(config, modelId) }
        : {}),
      ...mapRealtimeProviderOptions(config.providerOptions as Record<string, unknown> | undefined)
    }
  };
};

const parseGeminiRealtimeEvent = (payload: Record<string, unknown>): RealtimeEvent[] => {
  if ("setupComplete" in payload) {
    return [];
  }
  const providerMetadata = sanitizeMediaResponse(payload) as Record<string, JsonValue>;

  const serverContent =
    typeof payload.serverContent === "object" && payload.serverContent
      ? (payload.serverContent as Record<string, unknown>)
      : typeof payload.server_content === "object" && payload.server_content
        ? (payload.server_content as Record<string, unknown>)
        : undefined;
  if (serverContent) {
    const modelTurn =
      typeof serverContent.modelTurn === "object" && serverContent.modelTurn
        ? (serverContent.modelTurn as Record<string, unknown>)
        : typeof serverContent.model_turn === "object" && serverContent.model_turn
          ? (serverContent.model_turn as Record<string, unknown>)
          : {};
    const parts = Array.isArray(modelTurn.parts) ? modelTurn.parts : [];
    const events = [];

    for (const part of parts) {
      if (!part || typeof part !== "object") {
        continue;
      }
      const typedPart = part as Record<string, unknown>;
      if (typedPart.thought === true && typeof typedPart.text === "string") {
        events.push({ type: "realtime-provider-data" as const, provider: "gemini", data: { thought: typedPart.text } });
      } else if (typeof typedPart.text === "string" && typedPart.text) {
        events.push({
          type: "realtime-text-delta" as const,
          textDelta: typedPart.text,
          providerMetadata
        });
      }
      const inline =
        typeof typedPart.inlineData === "object" && typedPart.inlineData
          ? (typedPart.inlineData as Record<string, unknown>)
          : typeof typedPart.inline_data === "object" && typedPart.inline_data
            ? (typedPart.inline_data as Record<string, unknown>)
            : undefined;
      if (inline && typeof inline.data === "string" && inline.data && typedPart.thought !== true) {
        const mediaType = typeof inline.mimeType === "string" ? inline.mimeType : typeof inline.mime_type === "string" ? inline.mime_type : "audio/pcm";
        const rate = /;\s*rate=(\d+)(?:;|$)/i.exec(mediaType)?.[1];
        events.push({
          type: "realtime-audio-output" as const,
          audio: decodeMedia(inline.data, "realtime"),
          mediaType,
          ...(rate ? { sampleRateHz: Number(rate) } : {}),
          providerMetadata
        });
      }
      if (typedPart.functionCall && typeof typedPart.functionCall === "object") {
        const call = typedPart.functionCall as Record<string, unknown>;
        events.push({
          type: "realtime-tool-call" as const,
          toolCall: {
            id: typeof call.id === "string" ? call.id : `${String(call.name ?? "")}-0`,
            name: String(call.name ?? ""),
            input: (call.args ?? {}) as JsonValue
          }
        });
      }
    }

    const inputTranscription =
      typeof serverContent.inputTranscription === "object" && serverContent.inputTranscription
        ? (serverContent.inputTranscription as Record<string, unknown>)
        : typeof serverContent.input_transcription === "object" && serverContent.input_transcription
          ? (serverContent.input_transcription as Record<string, unknown>)
          : undefined;
    if (inputTranscription && typeof inputTranscription.text === "string" && inputTranscription.text) {
      events.push({
        type: "realtime-transcript" as const,
        text: inputTranscription.text,
        role: "user" as const,
        isFinal: Boolean(inputTranscription.finished ?? serverContent.turnComplete ?? serverContent.turn_complete),
        providerMetadata
      });
    }

    const outputTranscription =
      typeof serverContent.outputTranscription === "object" && serverContent.outputTranscription
        ? (serverContent.outputTranscription as Record<string, unknown>)
        : typeof serverContent.output_transcription === "object" && serverContent.output_transcription
          ? (serverContent.output_transcription as Record<string, unknown>)
          : undefined;
    if (outputTranscription && typeof outputTranscription.text === "string") {
      events.push({
        type: "realtime-transcript" as const,
        text: outputTranscription.text,
        role: "assistant" as const,
        isFinal: Boolean(outputTranscription.finished ?? serverContent.turnComplete ?? serverContent.turn_complete),
        providerMetadata
      });
    }

    if (serverContent.generationComplete || serverContent.generation_complete) {
      events.push({
        type: "realtime-response-complete" as const,
        reason: "generation-complete",
        providerMetadata
      });
    }
    if (serverContent.turnComplete || serverContent.turn_complete) {
      events.push({
        type: "realtime-response-complete" as const,
        reason: "turn-complete",
        providerMetadata
      });
    }

    return events;
  }

  const toolCall =
    typeof payload.toolCall === "object" && payload.toolCall
      ? (payload.toolCall as Record<string, unknown>)
      : typeof payload.tool_call === "object" && payload.tool_call
        ? (payload.tool_call as Record<string, unknown>)
        : undefined;
  if (toolCall) {
    const calls = Array.isArray(toolCall.functionCalls)
      ? toolCall.functionCalls
      : Array.isArray(toolCall.function_calls)
        ? toolCall.function_calls
        : [toolCall];
    return calls
      .filter((call): call is Record<string, unknown> => Boolean(call && typeof call === "object"))
      .map((call) => ({
        type: "realtime-tool-call" as const,
        toolCall: {
          id: typeof call.id === "string" ? call.id : `${String(call.name ?? "")}-0`,
          name: String(call.name ?? ""),
          input: (call.args ?? {}) as JsonValue
        }
      }));
  }

  const sessionResumption =
    typeof payload.sessionResumptionUpdate === "object" && payload.sessionResumptionUpdate
      ? (payload.sessionResumptionUpdate as Record<string, unknown>)
      : typeof payload.session_resumption_update === "object" && payload.session_resumption_update
        ? (payload.session_resumption_update as Record<string, unknown>)
        : undefined;
  if (sessionResumption) {
    return [
      {
        type: "realtime-session-resumption" as const,
        handle:
          typeof sessionResumption.newHandle === "string"
            ? sessionResumption.newHandle
            : typeof sessionResumption.new_handle === "string"
              ? sessionResumption.new_handle
              : undefined,
        resumable: typeof sessionResumption.resumable === "boolean" ? sessionResumption.resumable : undefined,
        providerMetadata
      }
    ];
  }

  const goAway =
    typeof payload.goAway === "object" && payload.goAway
      ? (payload.goAway as Record<string, unknown>)
      : typeof payload.go_away === "object" && payload.go_away
        ? (payload.go_away as Record<string, unknown>)
        : undefined;
  if (goAway) {
    return [
      {
        type: "realtime-go-away" as const,
        timeLeftMs:
          typeof goAway.timeLeftMs === "number"
            ? goAway.timeLeftMs
            : typeof goAway.time_left_ms === "number"
              ? goAway.time_left_ms
              : undefined,
        providerMetadata
      }
    ];
  }

  if (payload.error && typeof payload.error === "object") {
    return [
      {
        type: "realtime-end" as const,
        reason: "error",
        providerMetadata
      }
    ];
  }

  return [];
};

const createGeminiRealtimeEventParser = (backgroundReasoning: () => boolean) => {
  let interactionStatus: unknown;
  let outputTranscript = "";

  return (payload: Record<string, unknown>): RealtimeEvent[] => {
    const events: RealtimeEvent[] = [];
    const content = (payload.serverContent ?? payload.server_content) as Record<string, unknown> | undefined;
    const status = content?.interactionStatus ?? content?.interaction_status ?? payload.interactionStatus ?? payload.interaction_status;
    if (status !== undefined) {
      interactionStatus = status;
      events.push({ type: "realtime-provider-data", provider: "gemini", data: { interactionStatus: status as JsonValue } });
    }
    const parsed = parseGeminiRealtimeEvent(payload);
    // A server frame may contain both content and a sibling tool call.
    if (content && (payload.toolCall || payload.tool_call)) {
      parsed.push(...parseGeminiRealtimeEvent({ toolCall: payload.toolCall ?? payload.tool_call }));
    }
    if (backgroundReasoning() && status === "IDLE" &&
      !parsed.some((event) => event.type === "realtime-response-complete")) {
      parsed.push({ type: "realtime-response-complete", reason: "interaction-idle" });
    }
    for (const event of parsed) {
      // Extended Thinking may finish a spoken fragment while work continues.
      if (backgroundReasoning() && event.type === "realtime-response-complete" && interactionStatus !== "IDLE") continue;
      if (event.type === "realtime-transcript" && event.role === "assistant") {
        if (event.isFinal) {
          const completeText = event.text.startsWith(outputTranscript)
            ? event.text
            : `${outputTranscript}${event.text}`;
          outputTranscript = "";
          events.push({ ...event, text: completeText });
        } else {
          outputTranscript += event.text;
          events.push(event);
        }
        continue;
      }
      if (
        event.type === "realtime-response-complete" &&
        event.reason === "turn-complete" &&
        outputTranscript
      ) {
        events.push({
          type: "realtime-transcript",
          text: outputTranscript,
          role: "assistant",
          isFinal: true,
          providerMetadata: event.providerMetadata
        });
        outputTranscript = "";
      }
      events.push(event);
    }
    return events;
  };
};

const parseAssistantMessage = (candidate: any, longDecode = false, keepThoughts = false): ModelMessage => ({
  role: "assistant",
  parts:
    mapResponseParts(candidate?.content?.parts, { provider: "gemini", longDecode, keepThoughts }, (part: any, index: number): ModelMessage["parts"][number] => {
      if (part.text) {
        return { type: "text", text: part.text,
          ...(longDecode && typeof part.thoughtSignature === "string"
            ? { providerMetadata: { geminiThoughtSignature: part.thoughtSignature } } : {})
        } as const;
      }
      if (part.functionCall) {
        return {
          type: "tool-call" as const,
          toolCall: {
            id: part.functionCall.id ?? `${part.functionCall.name}-${index}`,
            name: part.functionCall.name,
            input: part.functionCall.args ?? {},
            ...(typeof part.thoughtSignature === "string"
              ? { providerMetadata: { geminiThoughtSignature: part.thoughtSignature } }
              : {})
          }
        };
      }
      if (part.inlineData?.data && String(part.inlineData.mimeType ?? "").startsWith("image/")) {
        return { type: "image", image: part.inlineData.data, mediaType: part.inlineData.mimeType } as const;
      }
      return { type: "text", text: JSON.stringify(part) } as const;
    })
});

const extractGroundingSources = (candidate: any): GroundedGenerateResult["sources"] =>
  (candidate?.groundingMetadata?.groundingChunks ?? [])
    .map((chunk: any) => ({
      title: chunk.web?.title,
      url: chunk.web?.uri,
      snippet: chunk.web?.snippet,
      providerMetadata: chunk
    }))
    .filter((source: GroundedGenerateResult["sources"][number]) => typeof source.url === "string");

class GeminiFilesClient implements FilesClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly allowUnsafeEndpoints = false
  ) {}

  private url(path: string, query: Record<string, string | number | undefined> = {}) {
    return appendQuery(`${this.baseURL}/${path}`, { key: this.apiKey, ...query });
  }

  private uploadUrl(path: string) {
    return appendQuery(`${geminiUploadBaseURL(this.baseURL)}/${path}`, { key: this.apiKey });
  }

  async upload(input: FileUploadInput): Promise<UploadedFile> {
    const { signal, cleanup } = withTimeoutSignal(input);

    try {
      const uploaded = await uploadBody(input.data);
      const startResponse = await withRetry(
        () =>
          this.fetcher(this.uploadUrl("files"), {
            method: "POST",
            redirect: "error",
            headers: {
              "content-type": "application/json",
              "x-goog-upload-protocol": "resumable",
              "x-goog-upload-command": "start",
              "x-goog-upload-header-content-length": String(uploaded.byteLength),
              "x-goog-upload-header-content-type": input.mediaType
            },
            signal,
            body: JSON.stringify({
              file: {
                ...(input.displayName ? { displayName: input.displayName } : {}),
                ...(input.name ? { name: input.name } : {}),
                ...(input.providerOptions ?? {})
              }
            })
          }),
        input
      );
      if (!startResponse.ok) {
        await parseJson(startResponse);
      }
      const resumableUrl = startResponse.headers.get("x-goog-upload-url");
      if (!resumableUrl) {
        throw new ProviderHTTPError('Gemini file upload did not return "x-goog-upload-url".', 500);
      }

      const trustedUploadURL = assertTrustedEndpoint(resumableUrl, {
        label: "Gemini resumable upload URL",
        protocols: ["https"],
        allowedHosts: [new URL(this.baseURL).hostname],
        allowedHostSuffixes: ["googleapis.com"],
        allowUnsafe: this.allowUnsafeEndpoints
      }).toString();
      const uploadResponse = await withRetry(
        () =>
          this.fetcher(trustedUploadURL, {
            method: "POST",
            redirect: "error",
            headers: {
              "content-type": input.mediaType,
              "x-goog-upload-command": "upload, finalize",
              "x-goog-upload-offset": "0"
            },
            signal,
            body: uploaded.body
          }),
        input
      );
      return normalizeUploadedFile(await parseJson(uploadResponse));
    } finally {
      cleanup();
    }
  }

  async get(input: FileGetInput): Promise<UploadedFile> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(() => this.fetcher(this.url(encodeGeminiResourceName(input.name, "Gemini file name")), { method: "GET", signal }), input);
      return normalizeUploadedFile(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async list(input: FileListInput = {}) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () => this.fetcher(this.url("files", { pageSize: input.pageSize, pageToken: input.pageToken }), { method: "GET", signal }),
        input
      );
      const json = await parseJson(response);
      return {
        files: (json.files ?? []).map(normalizeUploadedFile),
        nextPageToken: json.nextPageToken,
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }

  async delete(input: FileDeleteInput) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(() => this.fetcher(this.url(encodeGeminiResourceName(input.name, "Gemini file name")), { method: "DELETE", signal }), input);
      const json = await parseJson(response);
      return { name: input.name, rawResponse: json };
    } finally {
      cleanup();
    }
  }
}

class GeminiFileSearchStoresClient implements FileSearchStoresClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly allowUnsafeEndpoints = false
  ) {}

  private url(path: string, query: Record<string, string | number | undefined> = {}) {
    return appendQuery(`${this.baseURL}/${path}`, { key: this.apiKey, ...query });
  }

  private uploadUrl(path: string) {
    return appendQuery(`${geminiUploadBaseURL(this.baseURL)}/${path}`, { key: this.apiKey });
  }

  async create(input: FileSearchStoreCreateInput = {}): Promise<FileSearchStore> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(this.url("fileSearchStores"), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              ...(input.displayName ? { displayName: input.displayName } : {}),
              ...(input.providerOptions ?? {})
            })
          }),
        input
      );
      return normalizeFileSearchStore(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async upload(input: FileSearchStoreUploadInput): Promise<PredictionOperation> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const uploaded = await uploadBody(input.data);
      const startResponse = await withRetry(
        () =>
          this.fetcher(
            this.uploadUrl(
              `${encodeGeminiResourceName(input.storeName, "Gemini file search store name")}:uploadToFileSearchStore`
            ),
            {
            method: "POST",
            redirect: "error",
            headers: {
              "content-type": "application/json",
              "x-goog-upload-protocol": "resumable",
              "x-goog-upload-command": "start",
              "x-goog-upload-header-content-length": String(uploaded.byteLength),
              "x-goog-upload-header-content-type": input.mediaType
            },
            signal,
            body: JSON.stringify({
              file: {
                ...(input.displayName ? { displayName: input.displayName } : {}),
                ...(input.filename ? { name: input.filename } : {})
              },
              ...(input.providerOptions ?? {})
            })
            }
          ),
        input
      );
      if (!startResponse.ok) {
        await parseJson(startResponse);
      }
      const resumableUrl = startResponse.headers.get("x-goog-upload-url");
      if (!resumableUrl) {
        throw new ProviderHTTPError('Gemini file search upload did not return "x-goog-upload-url".', 500);
      }
      const trustedUploadURL = assertTrustedEndpoint(resumableUrl, {
        label: "Gemini file search resumable upload URL",
        protocols: ["https"],
        allowedHosts: [new URL(this.baseURL).hostname],
        allowedHostSuffixes: ["googleapis.com"],
        allowUnsafe: this.allowUnsafeEndpoints
      }).toString();
      const uploadResponse = await withRetry(
        () =>
          this.fetcher(trustedUploadURL, {
            method: "POST",
            redirect: "error",
            headers: {
              "content-type": input.mediaType,
              "x-goog-upload-command": "upload, finalize",
              "x-goog-upload-offset": "0"
            },
            signal,
            body: uploaded.body
          }),
        input
      );
      return pollGeminiOperation(normalizeOperation(await parseJson(uploadResponse)), this.baseURL, this.apiKey, this.fetcher, {
        ...input,
        abortSignal: signal
      });
    } finally {
      cleanup();
    }
  }

  async importFile(input: FileSearchStoreImportInput): Promise<PredictionOperation> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(this.url(`${encodeGeminiResourceName(input.storeName, "Gemini file search store name")}:importFile`), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              fileName: input.fileName,
              ...(input.providerOptions ?? {})
            })
          }),
        input
      );
      return pollGeminiOperation(normalizeOperation(await parseJson(response)), this.baseURL, this.apiKey, this.fetcher, {
        ...input,
        abortSignal: signal
      });
    } finally {
      cleanup();
    }
  }

  async get(input: FileSearchStoreGetInput): Promise<FileSearchStore> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(() => this.fetcher(this.url(encodeGeminiResourceName(input.name, "Gemini file search store name")), { method: "GET", signal }), input);
      return normalizeFileSearchStore(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async list(input: FileSearchStoreListInput = {}) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () => this.fetcher(this.url("fileSearchStores", { pageSize: input.pageSize, pageToken: input.pageToken }), { method: "GET", signal }),
        input
      );
      const json = await parseJson(response);
      return {
        stores: (json.fileSearchStores ?? json.file_search_stores ?? []).map(normalizeFileSearchStore),
        nextPageToken: json.nextPageToken,
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }

  async delete(input: FileSearchStoreDeleteInput) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(() => this.fetcher(this.url(encodeGeminiResourceName(input.name, "Gemini file search store name")), { method: "DELETE", signal }), input);
      const json = await parseJson(response);
      return { name: input.name, rawResponse: json };
    } finally {
      cleanup();
    }
  }
}

class GeminiContextCachesClient implements ContextCachesClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  private url(path: string, query: Record<string, string | number | undefined> = {}) {
    return appendQuery(`${this.baseURL}/${path}`, { key: this.apiKey, ...query });
  }

  async create(input: ContextCacheCreateInput): Promise<CachedContent> {
    const effectiveModel = input.providerOptions?.model ?? input.modelId;
    if (typeof effectiveModel === "string" && requiresImplicitCaching(effectiveModel.replace(/^models\//, ""))) {
      throw new UnsupportedFeatureError(`Model "${effectiveModel}" supports implicit caching only.`);
    }
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(this.url("cachedContents"), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              model: input.modelId.startsWith("models/") ? input.modelId : `models/${input.modelId}`,
              contents: mapMessages(input.contents),
              ...(input.system ? { systemInstruction: { parts: [{ text: input.system }] } } : { systemInstruction: systemInstruction(input.contents) }),
              ...(input.tools ? { tools: mapTools(toToolSet(input.tools)) } : {}),
              ...(input.displayName ? { displayName: input.displayName } : {}),
              ...(input.ttl ? { ttl: input.ttl } : {}),
              ...(input.expireTime ? { expireTime: input.expireTime } : {}),
              ...(input.providerOptions ?? {})
            })
          }),
        input
      );
      return normalizeCachedContent(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async get(input: ContextCacheGetInput): Promise<CachedContent> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(() => this.fetcher(this.url(encodeGeminiResourceName(input.name, "Gemini cache name")), { method: "GET", signal }), input);
      return normalizeCachedContent(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async list(input: ContextCacheListInput = {}) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () => this.fetcher(this.url("cachedContents", { pageSize: input.pageSize, pageToken: input.pageToken }), { method: "GET", signal }),
        input
      );
      const json = await parseJson(response);
      return {
        caches: (json.cachedContents ?? json.cached_contents ?? []).map(normalizeCachedContent),
        nextPageToken: json.nextPageToken,
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }

  async delete(input: ContextCacheDeleteInput) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(() => this.fetcher(this.url(encodeGeminiResourceName(input.name, "Gemini cache name")), { method: "DELETE", signal }), input);
      const json = await parseJson(response);
      return { name: input.name, rawResponse: json };
    } finally {
      cleanup();
    }
  }
}

/** Batch stores are controlled by each nested GenerateContentRequest, not by the batch envelope. */
const withGeminiBatchLogging = (batch: Record<string, unknown>) => {
  if (batch.store !== undefined) throw new ConfigurationError("Gemini batch logging requires request.store on each GenerateContentRequest, not batch.store.");
  const result = { ...batch };
  for (const key of ["inputConfig", "input_config"]) {
    const config = batch[key] as Record<string, unknown> | undefined;
    const requests = config?.requests as { requests?: Array<{ request: unknown; metadata?: Record<string, unknown> }> } | undefined;
    if (!Array.isArray(requests?.requests)) continue;
    result[key] = { ...config, requests: { ...requests, requests: requests.requests.map(item => {
      if (!item.request || typeof item.request !== "object" || Array.isArray(item.request)) throw new ConfigurationError("Gemini inline batch request must be a GenerateContentRequest object.");
      const request = item.request as Record<string, unknown>;
      return { ...item, request: { ...request, store: generateContentStorage(request) } };
    }) } };
  }
  return result;
};

class GeminiBatchesClient implements BatchesClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  private url(path: string, query: Record<string, string | number | undefined> = {}) {
    return appendQuery(`${this.baseURL}/${path}`, { key: this.apiKey, ...query });
  }

  async create(input: BatchCreateInput): Promise<BatchJob> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(this.url(`models/${encodeGeminiPathSegment(input.modelId, "Gemini model ID")}:batchGenerateContent`), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              batch: withGeminiBatchLogging({
                ...(input.displayName ? { displayName: input.displayName } : {}),
                inputConfig: input.fileName
                  ? { fileName: input.fileName }
                  : {
                      requests: {
                        requests: input.requests ?? []
                      }
                    },
                ...(input.providerOptions ?? {})
              })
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
      const response = await withRetry(() => this.fetcher(this.url(encodeGeminiResourceName(input.name, "Gemini batch name")), { method: "GET", signal }), input);
      return normalizeBatchJob(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async list(input: BatchListInput = {}) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () => this.fetcher(this.url("batches", { pageSize: input.pageSize, pageToken: input.pageToken }), { method: "GET", signal }),
        input
      );
      const json = await parseJson(response);
      return {
        batches: (json.batches ?? []).map(normalizeBatchJob),
        nextPageToken: json.nextPageToken,
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }

  async cancel(input: BatchCancelInput): Promise<BatchJob> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(this.url(`${encodeGeminiResourceName(input.name, "Gemini batch name")}:cancel`), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify(input.providerOptions ?? {})
          }),
        input
      );
      return normalizeBatchJob(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async delete(input: BatchDeleteInput) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(() => this.fetcher(this.url(`${encodeGeminiResourceName(input.name, "Gemini batch name")}:delete`), { method: "POST", signal }), input);
      const json = await parseJson(response);
      return { name: input.name, rawResponse: json };
    } finally {
      cleanup();
    }
  }
}

class GeminiInteractionsClient implements InteractionsClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  private url(path: string, query: Record<string, string | number | undefined> = {}) {
    return appendQuery(`${this.baseURL}/${path}`, { key: this.apiKey, ...query });
  }

  private body(input: InteractionCreateInput, stream = false) {
    assertNeonInteraction(input);
    const tools = input.tools ? toToolSet(input.tools) : undefined;
    const body = {
      ...(input.modelId ? { model: input.modelId } : {}),
      ...(input.agent ? { agent: input.agent } : {}),
      input: input.input,
      ...(input.previousInteractionId ? { previous_interaction_id: input.previousInteractionId } : {}),
      ...(tools ? { tools: mapInteractionTools(tools) } : {}),
      ...(input.systemInstruction ? { system_instruction: input.systemInstruction } : {}),
      ...(input.responseFormat !== undefined ? { response_format: input.responseFormat } : {}),
      ...(input.generationConfig !== undefined ? { generation_config: input.generationConfig } : {}),
      ...(input.agentConfig !== undefined ? { agent_config: input.agentConfig } : {}),
      ...(input.environment !== undefined ? { environment: input.environment } : {}),
      ...(input.labels !== undefined ? { labels: input.labels } : {}),
      ...(input.background !== undefined ? { background: input.background } : {}),
      ...(input.store !== undefined ? { store: input.store } : {}),
      ...(stream ? { stream: true } : {}),
      ...(input.providerOptions ?? {}),
      ...(input.continuationToken !== undefined ? { continuation_token: input.continuationToken } : {})
    };
    if (input.providerOptions?.max_tool_calls !== undefined) throw new UnsupportedFeatureError("Gemini Interactions max_tool_calls is not verified as an effective hosted-tool limit.");
    assertCurrentGeminiInteractionBody(body);
    return body;
  }

  async create(input: InteractionCreateInput) {
    const { signal, cleanup } = withTimeoutSignal(input);
    const send = async (segment: InteractionCreateInput) => {
      const body = JSON.stringify(this.body(segment));
      const response = await withRetry(
        () => this.fetcher(this.url("interactions"), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(segment.modelId === "lyria-4" ? { "Api-Revision": "2026-05-20" } : {})
          },
          signal,
          body
        }),
        { ...input, abortSignal: signal }
      );
      return normalizeInteraction(await parseJson(response));
    };
    try {
      return shouldContinueNeonInteraction(input) ? await createNeonInteraction(input, send, signal) : await send(input);
    } finally {
      cleanup();
    }
  }

  async get(input: InteractionGetInput) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(() => this.fetcher(this.url(`interactions/${encodeGeminiPathSegment(input.id, "Gemini interaction ID")}`), { method: "GET", signal }), input);
      return normalizeInteraction(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async cancel(input: InteractionCancelInput) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(this.url(`interactions/${encodeGeminiPathSegment(input.id, "Gemini interaction ID")}/cancel`), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal
          }),
        input
      );
      return normalizeInteraction(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async delete(input: InteractionDeleteInput) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () => this.fetcher(this.url(`interactions/${encodeGeminiPathSegment(input.id, "Gemini interaction ID")}`), { method: "DELETE", signal }),
        input
      );
      if (!response.ok) {
        await parseJson(response);
      }
      const bytes = await readBodyWithLimit(response, {
        maxBytes: MAX_JSON_RESPONSE_BYTES,
        provider: "gemini",
        endpoint: "interactions/delete"
      });
      const text = new TextDecoder().decode(bytes);
      return {
        id: input.id,
        rawResponse: text ? JSON.parse(text) : undefined
      };
    } finally {
      cleanup();
    }
  }

  private async requestInteractionStream(
    input: InteractionCreateInput | InteractionResumeInput
  ): Promise<AsyncIterable<StreamEvent>> {
    const { signal, cleanup } = withTimeoutSignal(input);
    const resumeInput = "id" in input ? input : undefined;
    const response = await withRetry(
      () =>
        resumeInput
          ? this.fetcher(
              this.url(`interactions/${encodeGeminiPathSegment(resumeInput.id, "Gemini interaction ID")}`, {
                stream: "true",
                last_event_id: resumeInput.lastEventId
              }),
              {
                method: "GET",
                headers: { accept: "text/event-stream" },
                signal
              }
            )
          : this.fetcher(this.url("interactions"), {
              method: "POST",
              headers: {
                accept: "text/event-stream",
                "content-type": "application/json"
              },
              signal,
              body: JSON.stringify(this.body(input as InteractionCreateInput, true))
            }),
      { ...input, abortSignal: signal }
    ).catch((error) => { cleanup(); throw error; });

    return (async function* () {
      const functionCalls = new Map<
        number,
        { id?: string; name?: string; arguments?: JsonValue; partialArguments: string }
      >();
      let finished = false;
      try {
        for await (const event of streamSSE(response)) {
          signal.throwIfAborted();
          if (event.data === "[DONE]") break;
          const json = JSON.parse(event.data);
          const eventType = json.event_type ?? json.type ?? event.event;
          if (eventType === "error") {
            const providerError = json.error;
            const providerMessage = typeof providerError?.message === "string" ? providerError.message : undefined;
            const providerStatus = typeof providerError?.code === "number" && providerError.code >= 400 && providerError.code <= 599
              ? providerError.code
              : 500;
            throw new ProviderHTTPError(
              providerMessage
                ? `Gemini Interactions stream failed: ${providerMessage}`
                : "Gemini Interactions stream failed.",
              providerStatus,
              { responseBody: JSON.stringify(json) }
            );
          }
          const index = typeof json.index === "number" ? json.index : -1;
          let normalized = false;

          if (eventType === "step.start") {
            const step = json.step;
            if (step?.type === "function_call" && index >= 0) {
              functionCalls.set(index, {
                id: step.id,
                name: step.name,
                arguments: step.arguments,
                partialArguments: ""
              });
            }
            for (const content of interactionContent(step)) {
              if (content.type === "text" && typeof content.text === "string" && content.text) {
                yield { type: "text-delta", textDelta: content.text } satisfies StreamEvent;
                normalized = true;
              }
            }
          } else if (eventType === "step.delta") {
            const delta = json.delta;
            if (delta?.type === "text" && typeof delta.text === "string" && delta.text) {
              yield { type: "text-delta", textDelta: delta.text } satisfies StreamEvent;
              normalized = true;
            } else if (delta?.type === "arguments" && index >= 0) {
              const call = functionCalls.get(index);
              if (call && typeof delta.partial_arguments === "string") {
                call.partialArguments += delta.partial_arguments;
              }
            }
          } else if (eventType === "step.stop" && index >= 0) {
            const call = functionCalls.get(index);
            if (call?.name) {
              let argumentsValue = call.arguments;
              if (argumentsValue === undefined && call.partialArguments) {
                try {
                  argumentsValue = JSON.parse(call.partialArguments) as JsonValue;
                } catch {
                  // Preserve malformed or partial provider arguments as provider data below.
                }
              }
              if (argumentsValue !== undefined) {
                yield {
                  type: "tool-call",
                  toolCall: {
                    id: call.id ?? `interaction-step-${index}`,
                    name: call.name,
                    input: argumentsValue,
                    providerMetadata: { interactionStepIndex: index }
                  }
                } satisfies StreamEvent;
                normalized = true;
              }
              functionCalls.delete(index);
            }
          }

          if (!normalized && !["step.start", "step.delta", "step.stop"].includes(eventType ?? "")) {
            const legacyText =
              json.text ??
              json.delta?.text ??
              json.output?.text ??
              (Array.isArray(json.outputs)
                ? json.outputs.find((output: any) => typeof output.text === "string")?.text
                : undefined);
            if (typeof legacyText === "string" && legacyText) {
              yield { type: "text-delta", textDelta: legacyText } satisfies StreamEvent;
              normalized = true;
            }
          }

          const emittedProviderEvent = typeof json.event_id === "string" && json.event_id.length > 0;
          if (emittedProviderEvent) {
            yield { type: "provider-data", provider: "gemini", data: json } satisfies StreamEvent;
          }

          if (!normalized && !emittedProviderEvent) {
            yield { type: "provider-data", provider: "gemini", data: json } satisfies StreamEvent;
          }

          const status = json.interaction?.status ?? json.status;
          const terminalStatus = eventType === "interaction.completed" ? status ?? "completed"
            : eventType === "interaction.requires_continuation" ? "requires_continuation" : status;
          const isStatusEvent = eventType === "interaction.status_update" || eventType === "interaction.requires_action";
          const isLegacyTerminalStatus = !eventType && [
            "requires_action",
            "requires_continuation",
            "completed",
            "failed",
            "cancelled",
            "incomplete",
            "budget_exceeded"
          ].includes(status);
          if (!finished && (eventType === "interaction.completed" || eventType === "interaction.requires_continuation" || isStatusEvent || isLegacyTerminalStatus || json.done)) {
            if (terminalStatus === "requires_continuation" && eventType === "interaction.status_update") continue;
            const finishReason = terminalStatus === "requires_action"
              ? "tool-calls"
              : terminalStatus === "incomplete" || terminalStatus === "budget_exceeded" || terminalStatus === "requires_continuation"
                ? "length"
                : terminalStatus === "failed" || terminalStatus === "cancelled"
                  ? "error"
                  : terminalStatus === "completed" || json.done
                    ? "stop"
                    : undefined;
            if (finishReason) {
              finished = true;
              yield {
                type: "finish",
                finishReason,
                providerFinishReason: terminalStatus,
                usage: normalizeInteractionUsage(json.interaction?.usage ?? json.metadata?.total_usage ?? json.usage)
              } satisfies StreamEvent;
            }
          }
        }
      } finally {
        await response.body?.cancel().catch(() => {});
        cleanup();
      }
    })();
  }

  async stream(input: InteractionCreateInput): Promise<AsyncIterable<StreamEvent>> {
    if (!shouldContinueNeonInteraction(input)) return this.requestInteractionStream(input);
    const { signal, cleanup } = withTimeoutSignal(input);
    const send = (segment: InteractionCreateInput) => this.requestInteractionStream({
      ...segment, timeoutMs: undefined, abortSignal: signal
    });
    const first = await send(input).catch((error) => { cleanup(); throw error; });
    return (async function* () {
      try {
        yield* streamNeonInteraction(input, first, send, signal);
      } finally {
        cleanup();
      }
    })();
  }

  async resume(input: InteractionResumeInput): Promise<AsyncIterable<StreamEvent>> {
    return this.requestInteractionStream(input);
  }
}

class GeminiPredictionModel implements PredictionModel {
  readonly provider = "gemini";
  readonly capabilities: ModelCapabilities = {
    ...capabilities,
    rawPrediction: true
  };

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  private url(action: string) {
    return `${this.baseURL}/models/${encodeGeminiPathSegment(this.modelId, "Gemini model ID")}:${action}?key=${this.apiKey}`;
  }

  private body(input: PredictionModelInput) {
    return input.body ?? {
      ...(input.instances ? { instances: input.instances } : {}),
      ...(input.parameters ? { parameters: input.parameters } : {}),
      ...(input.providerOptions ?? {})
    };
  }

  async predictRaw(input: PredictionModelInput): Promise<PredictionResult> {
    const action = typeof input.providerOptions?.action === "string" ? input.providerOptions.action : "predict";
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(this.url(action), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify(this.body(input))
          }),
        input
      );
      return normalizePredictionResult(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async rawPredict(input: PredictionModelInput): Promise<PredictionResult> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(this.url("rawPredict"), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify(this.body(input))
          }),
        input
      );
      return normalizePredictionResult(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async invoke(input: PredictionModelInput): Promise<PredictionResult> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(this.url("invoke"), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify(this.body(input))
          }),
        input
      );
      return normalizePredictionResult(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async predictLongRunning(input: PredictionModelInput): Promise<PredictionOperation> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(this.url("predictLongRunning"), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify(this.body(input))
          }),
        input
      );
      return normalizeOperation(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async fetchPredictionOperation(input: PredictionOperationInput): Promise<PredictionOperation> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(`${this.baseURL}/${encodeGeminiResourceName(input.name, "Gemini operation name")}?key=${this.apiKey}`, {
            method: "GET",
            signal
          }),
        input
      );
      return normalizeOperation(await parseJson(response));
    } finally {
      cleanup();
    }
  }
}

// GenerateContent reports a normal stop for tool calls. Keep truncation and filtering reasons intact.
const toolAwareFinishReason = (reason: string | undefined, hasToolCalls: boolean) => {
  const normalized = normalizeFinishReason(reason);
  return hasToolCalls && normalized === "stop" ? "tool-calls" as const : normalized;
};

class GeminiLanguageModel implements LanguageModel<GeminiLanguageModelOptions> {
  readonly provider = "gemini";
  readonly capabilities: ModelCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {
    this.capabilities = { ...modelCapabilities(modelId), hostedTools: [
      { route: "generate-content", tool: "google_search", limit: "unverified", metering: "derived" },
      { route: "interactions", tool: "google_search", limit: "unverified", metering: "unverified" }
    ] };
  }

  private url(action: string) {
    const separator = action.includes("?") ? "&" : "?";
    return `${this.baseURL}/models/${encodeGeminiPathSegment(this.modelId, "Gemini model ID")}:${action}${separator}key=${this.apiKey}`;
  }

  private request(input: ModelGenerateInput, action: string, signal: AbortSignal, continuationToken?: string) {
    return withResponseRetry(
      () => this.fetcher(this.url(action), {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal,
        body: JSON.stringify({
          ...input.providerOptions,
          store: generateContentStorage(input.providerOptions),
          contents: usesGeminiLongDecode(this.modelId) ? mapNeonContent(input.messages) : mapMessages(input.messages),
          systemInstruction: systemInstruction(input.messages),
          tools: mapTools(input.tools),
          toolConfig: mapToolConfig(input.toolChoice, input.tools, input.messages),
          generationConfig: generationConfig(this.modelId, input),
          ...(continuationToken !== undefined ? { continuationToken } : {})
        })
      }),
      { ...input, abortSignal: signal },
      "Gemini"
    );
  }

  async generate(input: ModelGenerateInput): Promise<GenerateResult> {
    assertCurrentGeminiGenerateInput("gemini", this.modelId, input);
    const { signal, cleanup } = withTimeoutSignal(input);

    try {
      const send = (token?: string) => this.request(input, "generateContent", signal, token).then(parseJson);
      const longDecode = usesGeminiLongDecode(this.modelId);
      const { json, segments } = longDecode ? await generateNeonContent(send, signal) : { json: await send(), segments: [] };
      const candidate = json.candidates?.[0];
      const assistantMessage = parseAssistantMessage(candidate, longDecode, requestsThoughts(input));
      const searchEnabled = Object.values(input.tools ?? {}).some(t => isHostedToolDefinition(t) && ["googleSearch", "google_search"].includes(t.type));
      for (const segment of longDecode ? segments : [json]) {
        if (searchEnabled || segment.candidates?.[0]?.groundingMetadata !== undefined) {
          assistantMessage.parts.push({ type: "provider-data", provider: "gemini", data: createGeminiSearchUsage(this.modelId, randomUUID())(segment) });
        }
      }

      return {
        messages: [assistantMessage],
        text: assistantMessage.parts
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join(""),
        finishReason: toolAwareFinishReason(candidate?.finishReason, assistantMessage.parts.some((part) => part.type === "tool-call")),
        providerFinishReason: candidate?.finishReason,
        usage: normalizeGenerateContentUsage(json.usageMetadata ?? json.usage_metadata),
        ...(segments.length > 1 ? { providerRequestCount: segments.length } : {}),
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }

  async stream(input: ModelGenerateInput): Promise<AsyncIterable<StreamEvent>> {
    assertCurrentGeminiGenerateInput("gemini", this.modelId, input);
    const { signal, cleanup } = withTimeoutSignal(input);
    const send = (token?: string) => this.request(input, "streamGenerateContent?alt=sse", signal, token);
    const response = await send().catch((error) => { cleanup(); throw error; });
    const longDecode = usesGeminiLongDecode(this.modelId);
    const keepThoughts = requestsThoughts(input);
    const chunks = longDecode
      ? streamNeonContent(response, send, signal)
      : (async function* () {
          for await (const event of streamSSE(response)) yield JSON.parse(event.data);
        })();

    const searchEnabled = Object.values(input.tools ?? {}).some(t => isHostedToolDefinition(t) && ["googleSearch", "google_search"].includes(t.type));
    const modelId = this.modelId;
    let meter = createGeminiSearchUsage(modelId, randomUUID());
    return (async function* () {
      let previousUsage = "";
      let hasToolCalls = false;
      const collectGrounding = createGroundingCollector();
      try {
        if (searchEnabled) { const data = meter(); previousUsage = JSON.stringify(data); yield { type: "provider-data", provider: "gemini", data } satisfies StreamEvent; }
        for await (const json of chunks) {
          signal.throwIfAborted();
          if (longDecode && json.neonContinuationToken) {
            yield { type: "provider-data", provider: "gemini", data: {
              type: "generate-content-continuation", continuationToken: json.neonContinuationToken
            } } satisfies StreamEvent;
            continue;
          }
          if (longDecode && json.neonSegmentEnd) {
            const segment = json.neonSegmentEnd;
            if (searchEnabled || segment.candidates?.[0]?.groundingMetadata !== undefined) {
              yield { type: "provider-data", provider: "gemini", data: meter(segment) } satisfies StreamEvent;
            }
            meter = createGeminiSearchUsage(modelId, randomUUID());
            previousUsage = "";
            continue;
          }
          const candidate = json.candidates?.[0];
          const parts = candidate?.content?.parts ?? [];

          for (const [index, part] of parts.entries()) {
            if (part.thought) {
              if (keepThoughts && typeof part.text === "string" && part.text) yield thoughtPart("gemini", part.text);
            } else if (part.text) {
              yield { type: "text-delta", textDelta: part.text,
                ...(longDecode && typeof part.thoughtSignature === "string"
                  ? { providerMetadata: { geminiThoughtSignature: part.thoughtSignature } } : {})
              } satisfies StreamEvent;
            }

            if (part.functionCall) {
              hasToolCalls = true;
              yield {
                type: "tool-call",
                toolCall: {
                  id: part.functionCall.id ?? `${part.functionCall.name}-${index}`,
                  name: part.functionCall.name,
                  input: part.functionCall.args ?? {},
                  ...(typeof part.thoughtSignature === "string"
                    ? { providerMetadata: { geminiThoughtSignature: part.thoughtSignature } }
                    : {})
                }
              } satisfies StreamEvent;
            }
          }

          if (searchEnabled || candidate?.groundingMetadata !== undefined) {
            const data = meter(json);
            const key = JSON.stringify(data);
            if (key !== previousUsage) { previousUsage = key; yield { type: "provider-data", provider: "gemini", data } satisfies StreamEvent; }
          }
          signal.throwIfAborted();
          const grounding = collectGrounding(candidate?.groundingMetadata, candidate?.index ?? 0);
          if (grounding) yield { type: "provider-data", provider: "gemini", data: grounding } satisfies StreamEvent;

          if (candidate?.finishReason) {
            signal.throwIfAborted();
            yield {
              type: "finish",
              finishReason: toolAwareFinishReason(candidate.finishReason, hasToolCalls),
              providerFinishReason: candidate.finishReason,
              usage: normalizeGenerateContentUsage(json.usageMetadata ?? json.usage_metadata),
              ...(longDecode && json.segmentCount > 1 ? { providerRequestCount: json.segmentCount } : {})
            } satisfies StreamEvent;
          }
        }
      } finally {
        cleanup();
      }
    })();
  }
}

class GeminiEmbeddingModel implements EmbeddingModel {
  readonly provider = "gemini";
  readonly capabilities = capabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  async embed(input: EmbedInput & { abortSignal?: AbortSignal; timeoutMs?: number; maxRetries?: number; retryBackoffMs?: number }): Promise<EmbedResult> {
    const { signal, cleanup } = withTimeoutSignal(input);

    try {
      const embeddings = await Promise.all(
        input.values.map(async (value) => {
          const part = embeddingValueToPart(value, this.modelId);
          const response = await withRetry(
            () =>
              this.fetcher(`${this.baseURL}/models/${encodeGeminiPathSegment(this.modelId, "Gemini model ID")}:embedContent?key=${this.apiKey}`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                signal,
                body: JSON.stringify({
                  content: { parts: [part] }
                })
              }),
            input
          );
          const json = await parseJson(response);
          return json.embedding.values;
        })
      );

      return {
        embeddings
      };
    } finally {
      cleanup();
    }
  }
}

class GeminiTranscriptionModel implements TranscriptionModel {
  readonly provider = "gemini";
  readonly capabilities = transcriptionCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly allowUnsafeEndpoints = false
  ) {}

  private isDedicatedTranscriptionModel() {
    return /^gemini-(?:3\.5-transcribe|transcribe-1)$/i.test(this.modelId.trim());
  }

  private async transcribeDedicated(input: {
    audio: AudioInput;
    prompt?: string;
    language?: string;
    abortSignal?: AbortSignal;
    timeoutMs?: number;
    maxRetries?: number;
    retryBackoffMs?: number;
    providerOptions?: Record<string, unknown>;
  }): Promise<TranscriptionResult> {
    if (input.prompt) {
      throw new UnsupportedFeatureError(
        `Model "gemini/${this.modelId}" does not support a free-form transcription prompt. Use providerOptions.custom_vocabulary for terminology hints.`
      );
    }

    const audioBytes =
      typeof input.audio.data === "string"
        ? Buffer.from(input.audio.data, "base64")
        : input.audio.data instanceof Uint8Array
          ? input.audio.data
          : new Uint8Array(input.audio.data);
    const requestOptions = {
      abortSignal: input.abortSignal,
      timeoutMs: input.timeoutMs,
      maxRetries: input.maxRetries,
      retryBackoffMs: input.retryBackoffMs
    };
    const files = new GeminiFilesClient(
      this.apiKey,
      this.baseURL,
      this.fetcher,
      this.allowUnsafeEndpoints
    );
    const uploaded = await files.upload({
      ...requestOptions,
      data: audioBytes,
      mediaType: input.audio.mediaType,
      displayName: input.audio.filename
    });
    if (!uploaded.name) {
      throw new ProviderHTTPError(
        'Gemini Files API did not return a name for the transcription upload.',
        500
      );
    }

    try {
      if (!uploaded.uri) {
        throw new ProviderHTTPError(
          'Gemini Files API did not return a URI for the transcription upload.',
          500
        );
      }

      const interaction = await new GeminiInteractionsClient(
        this.apiKey,
        this.baseURL,
        this.fetcher
      ).create({
        ...requestOptions,
        modelId: this.modelId,
        input: [
          {
            type: "audio",
            uri: uploaded.uri,
            mime_type: uploaded.mimeType ?? input.audio.mediaType
          }
        ],
        generationConfig: {
          transcription_config: {
            ...(input.providerOptions ?? {}),
            ...(input.language ? { language_codes: [input.language] } : {})
          }
        },
        store: false
      });

      return {
        text: interaction.outputText ?? "",
        rawResponse: interaction.rawResponse
      };
    } finally {
      await files.delete({
        name: uploaded.name,
        timeoutMs: input.timeoutMs,
        maxRetries: input.maxRetries,
        retryBackoffMs: input.retryBackoffMs
      });
    }
  }

  async transcribe(input: {
    audio: AudioInput;
    prompt?: string;
    language?: string;
    abortSignal?: AbortSignal;
    timeoutMs?: number;
    maxRetries?: number;
    retryBackoffMs?: number;
    providerOptions?: Record<string, unknown>;
  }): Promise<TranscriptionResult> {
    if (this.isDedicatedTranscriptionModel()) {
      return this.transcribeDedicated(input);
    }

    const { signal, cleanup } = withTimeoutSignal(input);

    try {
      const response = await withRetry(
        () =>
          this.fetcher(`${this.baseURL}/models/${encodeGeminiPathSegment(this.modelId, "Gemini model ID")}:generateContent?key=${this.apiKey}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              contents: [
                {
                  role: "user",
                  parts: [
                    {
                      inlineData: {
                        mimeType: input.audio.mediaType,
                        data: toBase64(input.audio.data)
                      }
                    },
                    {
                      text:
                        input.prompt ??
                        `Transcribe this audio${input.language ? ` in ${input.language}` : ""}. Return only the transcript.`
                    }
                  ]
                }
              ],
              ...input.providerOptions,
            store: generateContentStorage(input.providerOptions)
            })
          }),
        input
      );

      const json = await parseJson(response);
      const candidate = json.candidates?.[0];
      const text = candidate?.content?.parts?.find((part: any) => typeof part.text === "string" && !part.thought)?.text ?? "";
      return {
        text,
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }
}

class GeminiSpeechModel implements SpeechModel {
  readonly provider = "gemini";
  readonly capabilities = speechCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  async generateSpeech(input: {
    input: string;
    voice?: string;
    abortSignal?: AbortSignal;
    timeoutMs?: number;
    maxRetries?: number;
    retryBackoffMs?: number;
    providerOptions?: Record<string, unknown>;
  }): Promise<SpeechResult> {
    rejectObjectVoice(input.voice);
    const { signal, cleanup } = withTimeoutSignal(input);

    try {
      const response = await withRetry(
        () =>
          this.fetcher(`${this.baseURL}/models/${encodeGeminiPathSegment(this.modelId, "Gemini model ID")}:generateContent?key=${this.apiKey}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: input.input }] }],
              generationConfig: {
                responseModalities: ["AUDIO"],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: {
                      voiceName: input.voice ?? "Kore"
                    }
                  }
                }
              },
              ...input.providerOptions,
            store: generateContentStorage(input.providerOptions)
            })
          }),
        input
      );

      const json = await parseJson(response);
      const audioPart = json.candidates?.[0]?.content?.parts?.find((part: any) => part.inlineData?.data && !part.thought);
      return {
        audio: decodeMedia(audioPart?.inlineData?.data ?? "", "models.generateContent"),
        mediaType: audioPart?.inlineData?.mimeType ?? "audio/wav",
        rawResponse: sanitizeMediaResponse(json)
      };
    } finally {
      cleanup();
    }
  }

  async streamSpeech(input: {
    input: string;
    voice?: string;
    abortSignal?: AbortSignal;
    timeoutMs?: number;
    maxRetries?: number;
    retryBackoffMs?: number;
    providerOptions?: Record<string, unknown>;
  }): Promise<AsyncIterable<SpeechResult>> {
    rejectObjectVoice(input.voice);
    const { signal, cleanup } = withTimeoutSignal(input);
    const response = await withRetry(
      () =>
        this.fetcher(`${this.baseURL}/models/${encodeGeminiPathSegment(this.modelId, "Gemini model ID")}:streamGenerateContent?alt=sse&key=${this.apiKey}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          signal,
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: input.input }] }],
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: input.voice ?? "Kore"
                  }
                }
              }
            },
            ...input.providerOptions,
            store: generateContentStorage(input.providerOptions)
          })
        }),
      input
    );

    return (async function* () {
      try {
        for await (const event of streamSSE(response)) {
          if (event.data === "[DONE]") {
            continue;
          }
          const json = JSON.parse(event.data);
          const parts = json.candidates?.[0]?.content?.parts ?? [];
          for (const part of parts) {
            if (typeof part.inlineData?.data !== "string" || part.thought) {
              continue;
            }
            yield {
              audio: decodeMedia(part.inlineData.data, "models.streamGenerateContent"),
              mediaType: part.inlineData.mimeType ?? "audio/pcm",
              rawResponse: sanitizeMediaResponse(json)
            } satisfies SpeechResult;
          }
        }
      } finally {
        cleanup();
      }
    })();
  }
}

/** Build the shared generateContent image settings for Gemini and Vertex. */
export function geminiImageGenerationConfig(
  modelId: string,
  input: { count?: number; outputMimeType?: string; aspectRatio?: string; size?: string },
  config: Record<string, unknown>,
  host: "gemini" | "vertex" = "gemini"
) {
  const base = {
    responseModalities: ["TEXT", "IMAGE"],
    ...(input.count ? { candidateCount: input.count } : {})
  };
  const dimensions = {
    ...(input.aspectRatio ? { aspectRatio: input.aspectRatio } : {}),
    ...(input.size ? { imageSize: input.size } : {})
  };
  if (modelId !== "gemini-nano-banana-3") {
    return {
      ...base,
      ...(input.outputMimeType ? { responseMimeType: input.outputMimeType } : {}),
      ...(input.aspectRatio || input.size ? { imageConfig: dimensions } : {}),
      ...config
    };
  }
  for (const field of ["temperature", "topP", "topK", "seed", "logprobs", "responseLogprobs", "maxOutputTokens"]) {
    if (config[field] !== undefined) throw new UnsupportedFeatureError("Nano Banana 3 does not support " + field + ".");
  }
  const image = config.imageConfig as Record<string, unknown> | undefined;
  const output = image?.imageOutputOptions as Record<string, unknown> | undefined;
  if (config.responseMimeType !== undefined || (host === "gemini" && output !== undefined)) {
    throw new UnsupportedFeatureError("Nano Banana 3 uses imageConfig.background on Gemini and imageOutputOptions on Vertex.");
  }
  const mimeType = input.outputMimeType ?? output?.mimeType;
  if (image?.background === "TRANSPARENT" && mimeType !== undefined && mimeType !== "image/png") {
    throw new UnsupportedFeatureError("Transparent Nano Banana 3 images require PNG.");
  }
  // Gemini v1beta selects the format from the background. Only Vertex accepts imageOutputOptions.
  if (host === "gemini" && mimeType !== undefined &&
      !(image?.background === "TRANSPARENT" && mimeType === "image/png") &&
      !(image?.background === "OPAQUE" && mimeType === "image/jpeg")) {
    throw new UnsupportedFeatureError("Omit outputMimeType on Gemini or use TRANSPARENT for PNG and OPAQUE for JPEG.");
  }
  return {
    ...base, ...config,
    imageConfig: {
      ...image, ...dimensions,
      ...(host === "vertex" && mimeType ? { imageOutputOptions: { ...output, mimeType } } : {})
    }
  };
}

class GeminiImageGenerationModel implements ImageGenerationModel {
  readonly provider = "gemini";
  readonly capabilities = imageGenerationCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  async generateImage(input: {
    prompt: string;
    images?: MediaInput[];
    count?: number;
    aspectRatio?: string;
    size?: string;
    negativePrompt?: string;
    outputMimeType?: string;
    abortSignal?: AbortSignal;
    timeoutMs?: number;
    maxRetries?: number;
    retryBackoffMs?: number;
    providerOptions?: Record<string, unknown>;
  }): Promise<ImageGenerationResult> {
    const { signal, cleanup } = withTimeoutSignal(input);
    const { generationConfig, providerOptions } = splitGenerationConfig(input.providerOptions);

    try {
      const response = await withRetry(
        () =>
          this.fetcher(`${this.baseURL}/models/${encodeGeminiPathSegment(this.modelId, "Gemini model ID")}:generateContent?key=${this.apiKey}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              contents: [
                {
                  role: "user",
                  parts: [
                    { text: input.negativePrompt ? `${input.prompt}\n\nNegative prompt: ${input.negativePrompt}` : input.prompt },
                    ...(input.images ?? []).map(mediaInputToPart)
                  ]
                }
              ],
              ...providerOptions,
              generationConfig: geminiImageGenerationConfig(this.modelId, input, generationConfig)
            })
          }),
        input
      );

      const json = await parseJson(response);
      const { media, text } = collectInlineMedia(json, input.outputMimeType ?? "image/png", "models.generateContent");
      return {
        images: media,
        text,
        rawResponse: sanitizeMediaResponse(json)
      };
    } finally {
      cleanup();
    }
  }
}

class GeminiMusicGenerationModel implements MusicGenerationModel {
  readonly provider = "gemini";
  readonly capabilities: ModelCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {
    this.capabilities = modelId === "lyria-4"
      ? { ...musicGenerationCapabilities, vision: false, audioInput: true, audioOutput: true }
      : musicGenerationCapabilities;
  }

  async generateMusic(input: {
    prompt: string;
    images?: MediaInput[];
    negativePrompt?: string;
    outputMimeType?: string;
    abortSignal?: AbortSignal;
    timeoutMs?: number;
    maxRetries?: number;
    retryBackoffMs?: number;
    providerOptions?: Record<string, unknown>;
  }): Promise<MusicGenerationResult> {
    if (this.modelId === "lyria-4") {
      if (input.images?.length || input.negativePrompt || (input.outputMimeType && !["audio/wav", "audio/mpeg"].includes(input.outputMimeType))) {
        throw new UnsupportedFeatureError("Lyria 4 accepts text and an instrumental audio reference, with MP3 or WAV output.");
      }
      const reference = input.providerOptions?.referenceAudio as MediaInput | undefined;
      if (reference && (!["audio/wav", "audio/mpeg"].includes(reference.mediaType) || !reference.data && !reference.uri)) {
        throw new ConfigurationError("Lyria 4 requires an instrumental WAV or MP3 reference.");
      }
      const previous = input.providerOptions?.previousInteractionId;
      if (previous !== undefined && (typeof previous !== "string" || !previous)) throw new ConfigurationError("Invalid Lyria interaction ID.");
      const result = await new GeminiInteractionsClient(this.apiKey, this.baseURL, this.fetcher).create({
        modelId: this.modelId, input: reference ? [
          { type: "text", text: input.prompt },
          { type: "audio", mime_type: reference.mediaType, ...(reference.uri ? { uri: reference.uri } : { data: toBase64(reference.data!) }) }
        ] : input.prompt,
        previousInteractionId: previous, store: input.providerOptions?.store === true,
        responseFormat: input.outputMimeType ? { type: "audio", mime_type: input.outputMimeType === "audio/mpeg" ? "audio/mp3" : input.outputMimeType } : undefined,
        abortSignal: input.abortSignal, timeoutMs: input.timeoutMs, maxRetries: input.maxRetries, retryBackoffMs: input.retryBackoffMs
      });
      const audio = result.outputAudio;
      if (!audio || typeof audio.data !== "string" || !audio.data) throw new ProviderHTTPError("Lyria 4 returned no audio.", 502);
      const mimeType = typeof audio.mime_type === "string" ? audio.mime_type : input.outputMimeType ?? "audio/mpeg";
      return { audio: [{ data: decodeMedia(audio.data, "interactions"), mediaType: mimeType === "audio/mp3" ? "audio/mpeg" : mimeType,
        providerMetadata: { interactionId: result.id } }], text: result.outputText, rawResponse: sanitizeMediaResponse(result.rawResponse) };
    }
    const { signal, cleanup } = withTimeoutSignal(input);
    const { generationConfig, providerOptions } = splitGenerationConfig(input.providerOptions);

    try {
      const response = await withRetry(
        () =>
          this.fetcher(`${this.baseURL}/models/${encodeGeminiPathSegment(this.modelId, "Gemini model ID")}:generateContent?key=${this.apiKey}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              contents: [
                {
                  role: "user",
                  parts: [
                    { text: input.negativePrompt ? `${input.prompt}\n\nNegative prompt: ${input.negativePrompt}` : input.prompt },
                    ...(input.images ?? []).map(mediaInputToPart)
                  ]
                }
              ],
              ...providerOptions,
              generationConfig: {
                responseModalities: ["AUDIO", "TEXT"],
                ...(input.outputMimeType ? { responseMimeType: input.outputMimeType } : {}),
                ...generationConfig
              }
            })
          }),
        input
      );

      const json = await parseJson(response);
      const { media, text } = collectInlineMedia(json, input.outputMimeType ?? "audio/mpeg", "models.generateContent");
      return {
        audio: media,
        text,
        rawResponse: sanitizeMediaResponse(json)
      };
    } finally {
      cleanup();
    }
  }
}

class GeminiVideoGenerationModel implements VideoGenerationModel {
  readonly provider = "gemini";
  readonly capabilities = videoGenerationCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  async generateVideo(input: {
    prompt: string;
    image?: MediaInput;
    count?: number;
    aspectRatio?: string;
    negativePrompt?: string;
    durationSeconds?: number;
    outputStorageUri?: string;
    pollIntervalMs?: number;
    abortSignal?: AbortSignal;
    timeoutMs?: number;
    maxRetries?: number;
    retryBackoffMs?: number;
    providerOptions?: Record<string, unknown>;
  }): Promise<VideoGenerationResult> {
    const timeoutMs = input.timeoutMs ?? 600_000;
    const { signal, cleanup } = withTimeoutSignal({ ...input, timeoutMs });
    const startedAt = Date.now();

    try {
      const response = await withRetry(
        () =>
          this.fetcher(`${this.baseURL}/models/${encodeGeminiPathSegment(this.modelId, "Gemini model ID")}:predictLongRunning?key=${this.apiKey}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              instances: [
                {
                  prompt: input.prompt,
                  ...(input.image ? { image: mediaInputToVeoImage(input.image) } : {})
                }
              ],
              parameters: {
                ...(input.count ? { sampleCount: input.count } : {}),
                ...(input.aspectRatio ? { aspectRatio: input.aspectRatio } : {}),
                ...(input.negativePrompt ? { negativePrompt: input.negativePrompt } : {}),
                ...(input.durationSeconds ? { durationSeconds: input.durationSeconds } : {}),
                ...(input.outputStorageUri ? { storageUri: input.outputStorageUri } : {}),
                ...input.providerOptions
              }
            })
          }),
        input
      );

      let operation = await parseJson(response);
      const operationName = operation.name;
      const pollIntervalMs = input.pollIntervalMs ?? 10_000;

      while (!operation.done) {
        if (Date.now() - startedAt >= timeoutMs) {
          throw new Error(`Gemini video generation timed out after ${timeoutMs}ms.`);
        }
        await sleep(pollIntervalMs, signal);
        const pollResponse = await withRetry(
          () =>
            this.fetcher(`${this.baseURL}/${encodeGeminiResourceName(operationName, "Gemini operation name")}?key=${this.apiKey}`, {
              method: "GET",
              signal
            }),
          input
        );
        operation = await parseJson(pollResponse);
      }

      return {
        videos: collectVideos(operation, "models.predictLongRunning"),
        operationName,
        rawResponse: sanitizeMediaResponse(operation)
      };
    } finally {
      cleanup();
    }
  }
}

class GeminiGroundedLanguageModel implements GroundedLanguageModel {
  readonly provider = "gemini";
  readonly capabilities: ModelCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {
    this.capabilities = modelCapabilities(modelId, groundedCapabilities);
  }

  async generate(input: {
    messages: ModelMessage[];
    temperature?: number;
    maxTokens?: number;
    reasoning?: ModelGenerateInput["reasoning"];
    abortSignal?: AbortSignal;
    timeoutMs?: number;
    maxRetries?: number;
    retryBackoffMs?: number;
    providerOptions?: Record<string, unknown>;
  }): Promise<GroundedGenerateResult> {
    assertCurrentGeminiGenerateInput("gemini", this.modelId, input as ModelGenerateInput);
    const { signal, cleanup } = withTimeoutSignal(input);

    try {
      const send = (continuationToken?: string) => withRetry(
        () =>
          this.fetcher(`${this.baseURL}/models/${encodeGeminiPathSegment(this.modelId, "Gemini model ID")}:generateContent?key=${this.apiKey}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              ...input.providerOptions,
              store: generateContentStorage(input.providerOptions),
              contents: usesGeminiLongDecode(this.modelId) ? mapNeonContent(input.messages) : mapMessages(input.messages),
              systemInstruction: systemInstruction(input.messages),
              tools: [{ googleSearch: {} }],
              ...(continuationToken !== undefined ? { continuationToken } : {}),
              generationConfig: generationConfig(this.modelId, {
                messages: input.messages,
                temperature: input.temperature,
                maxTokens: input.maxTokens,
                // Grounded results have no place for separate reasoning.
                reasoning: input.reasoning?.includeThoughts ? { ...input.reasoning, includeThoughts: undefined } : input.reasoning
              } as ModelGenerateInput)
            })
          }),
        { ...input, abortSignal: signal }
      ).then(parseJson);

      const { json, segments } = usesGeminiLongDecode(this.modelId)
        ? await generateNeonContent(send, signal) : { json: await send(), segments: [] };
      const candidate = json.candidates?.[0];
      const assistantMessage = parseAssistantMessage(candidate, usesGeminiLongDecode(this.modelId));
      return {
        text: assistantMessage.parts
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join(""),
        sources: segments.length ? segments.flatMap((segment) => extractGroundingSources(segment.candidates?.[0])) : extractGroundingSources(candidate),
        finishReason: normalizeFinishReason(candidate?.finishReason),
        providerFinishReason: candidate?.finishReason,
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }
}

class GeminiRealtimeModel implements RealtimeModel {
  readonly provider = "gemini";
  readonly capabilities: ModelCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly connectionFactory?: RealtimeConnectionFactory,
    private readonly realtimeURL?: string,
    private readonly browserTokenURL?: string,
    private readonly allowUnsafeEndpoints = false
  ) {
    this.capabilities = realtimeCapabilities(modelId);
  }

  async connect(config: RealtimeSessionConfig = {}, options?: RealtimeConnectOptions) {
    if (this.modelId === duplexId) {
      const callbacks = duplexCallbacks(config);
      const url = new URL(this.baseURL + "/interactions/live");
      url.protocol = "wss:";
      url.searchParams.set("key", this.apiKey);
      const connection = await (this.connectionFactory ?? openWebSocketConnection)(this.realtimeURL ?? url.toString(), {}, options);
      const session = new CallbackRealtimeSession({
        provider: this.provider, modelId: this.modelId, capabilities: this.capabilities,
        config, connection, initializationTimeoutMs: options?.timeoutMs, callbacks
      });
      await session.initialize();
      return session;
    }
    assertGeminiRealtimeConfig(config, this.modelId);

    const providerOptions = (config.providerOptions ?? {}) as Record<string, unknown>;
    const expectedRealtimeURL = this.realtimeURL ?? geminiRealtimeURL(this.baseURL, this.apiKey);
    const realtimeEndpoint = assertTrustedEndpoint(
      this.realtimeURL ?? geminiRealtimeURL(this.baseURL, this.apiKey, providerOptions),
      {
        label: "Gemini realtime endpoint",
        protocols: ["wss"],
        allowedHosts: [new URL(expectedRealtimeURL).hostname],
        allowUnsafe: this.allowUnsafeEndpoints
      }
    ).toString();
    const connection = await (this.connectionFactory ?? openWebSocketConnection)(
      realtimeEndpoint,
      geminiRealtimeHeaders(providerOptions),
      options
    );
    let sessionConfig = config;
    const session = new CallbackRealtimeSession({
      provider: this.provider,
      modelId: this.modelId,
      capabilities: this.capabilities,
      config,
      connection,
      initializationTimeoutMs: options?.timeoutMs,
      callbacks: {
        parseEvent: createGeminiRealtimeEventParser(() =>
          isGemini38ThinkingModel(this.modelId) || isGemini4LiveBackgroundReasoning(this.modelId, sessionConfig)
        ),
        isReadyPayload: (payload) => "setupComplete" in payload || "setup_complete" in payload,
        buildAudioPayloads: (frame) => [
          {
            realtimeInput: {
              audio: {
                mimeType: frame.mediaType,
                data: encodeAudioFrame(frame)
              }
            }
          }
        ],
        buildMediaPayloads: (frame) => {
          if (isGeminiLiveTranslateModel(this.modelId) || isGeminiLiveTranscribeModel(this.modelId)) {
            throw new UnsupportedFeatureError(
              `Model "gemini/${this.modelId}" only supports audio input.`
            );
          }

          return [
            {
              realtimeInput: {
                media: {
                  mimeType: frame.mediaType,
                  data: encodeMediaFrame(frame)
                }
              }
            }
          ];
        },
        buildTextPayloads: (text) => {
          if (isGeminiLiveTranslateModel(this.modelId) || isGeminiLiveTranscribeModel(this.modelId)) {
            throw new UnsupportedFeatureError(
              `Model "gemini/${this.modelId}" only supports audio input.`
            );
          }

          return [
            {
              clientContent: {
                turns: [
                  {
                    role: "user",
                    parts: [{ text }]
                  }
                ],
                turnComplete: true
              }
            }
          ];
        },
        buildToolResultPayloads: (result) => {
          if (isGeminiLiveTranslateModel(this.modelId) || isGeminiLiveTranscribeModel(this.modelId)) {
            throw new UnsupportedFeatureError(`Model "gemini/${this.modelId}" does not support realtime tools.`);
          }
          return [{ toolResponse: { functionResponses: [{
            id: result.toolCallId,
            name: result.toolName,
            response: toolResultPayload(result)
          }] } }];
        },
        buildUpdatePayloads: (nextConfig) => {
          if (isGemini4LiveTranslateModel(this.modelId)) {
            throw new UnsupportedFeatureError("Gemini 4 Live Translate session settings can only be configured on connect.");
          }
          assertGeminiRealtimeConfig(nextConfig, this.modelId);
          sessionConfig = nextConfig;
          return [geminiRealtimeSetup(nextConfig, this.modelId)];
        },
        buildInitialPayloads: (sessionConfig) => {
          assertGeminiRealtimeConfig(sessionConfig, this.modelId);
          return [geminiRealtimeSetup(sessionConfig, this.modelId)];
        }
      }
    });
    await session.initialize();
    return session;
  }

  async createBrowserToken(config: RealtimeSessionConfig = {}, options?: RealtimeConnectOptions): Promise<RealtimeTokenResult> {
    const providerOptions = (config.providerOptions ?? {}) as Record<string, unknown>;
    if (this.modelId === duplexId) return unsupportedBrowserToken();
    const url =
      this.browserTokenURL ??
      `${this.baseURL.replace(/\/v1beta\/?$/, "")}/v1alpha/authTokens?key=${encodeURIComponent(this.apiKey)}`;
    const { signal, cleanup } = withTimeoutSignal({
      abortSignal: options?.signal,
      timeoutMs: options?.timeoutMs
    });
    try {
      const response = await withRetry(
        () =>
          this.fetcher(url, {
            method: "POST",
            redirect: "error",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              authToken: {
                ...(providerOptions.expireTime || providerOptions.expire_time
                  ? { expireTime: providerOptions.expireTime ?? providerOptions.expire_time }
                  : {}),
                ...(providerOptions.newSessionExpireTime || providerOptions.new_session_expire_time
                  ? { newSessionExpireTime: providerOptions.newSessionExpireTime ?? providerOptions.new_session_expire_time }
                  : {}),
                ...(providerOptions.uses ? { uses: providerOptions.uses } : {})
              }
            })
          })
      );
      const body = await parseJson(response);
    const authToken =
      typeof body.authToken === "object" && body.authToken ? (body.authToken as Record<string, unknown>) : (body as Record<string, unknown>);
    const value =
      typeof authToken.name === "string"
        ? authToken.name
        : typeof authToken.token === "string"
          ? authToken.token
          : typeof authToken.accessToken === "string"
            ? authToken.accessToken
            : "";
    if (!value) {
      throw new ProviderHTTPError('Provider "gemini" did not return a valid ephemeral token.', 500);
    }
      return {
        value,
        expiresAtMs:
          typeof authToken.expireTime === "string" ? Date.parse(authToken.expireTime) : typeof authToken.expire_time === "string" ? Date.parse(authToken.expire_time) : undefined,
        rawResponse: body
      };
    } finally {
      cleanup();
    }
  }
}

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
    languageModel: withModelCapabilityPolicy(options, isKnownModel, (modelId) => new GeminiLanguageModel(modelId, apiKey, baseURL, fetcher)),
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

export { usesGeminiThinkingLevel };
export const geminiMcpTools = createMcpToolSet;
export {
  googleCodeExecutionTool,
  googleComputerUseTool,
  googleFileSearchTool,
  googleMapsTool,
  googleSearchTool,
  googleUrlContextTool
} from "@zhivex-ai/core/provider-google";
