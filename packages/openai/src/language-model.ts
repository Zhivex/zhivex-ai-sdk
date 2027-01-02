import { jsonHeaders, parseJson } from "./http.js";
import {
  groundedCapabilities,
  supportsOpenAIModernResponses,
  isOpenAIGpt63AstraModel,
  requiresChatCompletionTokenLimit,
  assertOpenAIModelRequestSupported,
  resolveOpenAIModelProfile,
  modelCapabilities
} from "./capabilities.js";
import {
  ValidationError,
  UnsupportedFeatureError,
  normalizeFinishReason,
  withRetry,
  withResponseRetry,
  withTimeoutSignal,
  type GenerateResult,
  type GroundedGenerateResult,
  type GroundedLanguageModel,
  type LanguageModel,
  type ModelCapabilities,
  type ModelGenerateInput,
  type ModelMessage,
  type StreamEvent
} from "@zhivex-ai/core/provider";
import { assertChatSupported, createChatEngine } from "./transport/chat.js";
import {
  createContext,
  createTransportModel,
  hasResponsesOnlyTools,
  prepareRequest,
  splitRequestOptions,
  withEncryptedReasoning,
  type TransportContext
} from "./transport/context.js";
import { createResponsesEngine } from "./transport/responses.js";
import { parseResponsesAssistantMessage } from "./transport/responses-output.js";
import { mapResponsesReasoning, toResponsesInput } from "./transport/responses-request.js";
import { extractMessageText, inferAudioFormat, mapResponsesUsage, toBase64 } from "./transport/shared.js";
import type { ResponsesMediaPart, TransportSend } from "./transport/types.js";
import type {
  ResolvedOpenAIResponseLimits,
  OpenAIProviderOptions,
  OpenAILanguageModelOptions
} from "./types.js";

const openAIWarnings = new Set<string>();

const warnOnce = (message: string) => {
  if (openAIWarnings.has(message)) return;
  openAIWarnings.add(message);
  console.warn(message);
};

/** Model profiles that already reject sampling. `topP` still throws in assertOpenAIModelRequestSupported. */
const openAISamplingRejected = (
  modelId: string,
  input: ModelGenerateInput,
  bodyOptions: Record<string, any>
) => {
  const profile = resolveOpenAIModelProfile(modelId);
  if (profile.sampling === "allowed") return null;
  const effort = input.reasoning?.effort ?? bodyOptions.reasoning?.effort ?? bodyOptions.reasoning_effort;
  return profile.sampling === "unsupported" || effort !== "none" ? profile.label : null;
};

const resolveOpenAILanguageRequestOptions = (providerOptions: Record<string, unknown> | undefined, apiKey: string) => {
  const options = splitRequestOptions(providerOptions);
  return {
    apiMode: options.apiMode,
    bodyOptions: options.bodyOptions as OpenAILanguageModelOptions,
    multiAgentEnabled: options.multiAgentEnabled,
    headers: { ...jsonHeaders(apiKey), ...options.headers }
  };
};

const openAIResponsesBodyOptions = (
  options: OpenAILanguageModelOptions,
  modelId: string
): OpenAILanguageModelOptions =>
  supportsOpenAIModernResponses(modelId) ? withEncryptedReasoning(options) : options;

const astraAudioInput = (part: ResponsesMediaPart) => {
  const explicit = part.type === "audio" ? part.format?.trim().toLowerCase() : undefined;
  const format = inferAudioFormat(explicit ? `audio/${explicit}` : part.mediaType);
  const mime = format === "mp3" ? "audio/mpeg" : format === "pcm16" ? "audio/pcm" : `audio/${format}`;
  if (!["wav", "mp3", "mp4", "webm", "ogg", "pcm16"].includes(format)) {
    throw new UnsupportedFeatureError("Unsupported GPT-6.3 Astra audio format.");
  }
  const sampleRate = part.providerMetadata?.sampleRate;
  if (format === "pcm16" && (typeof sampleRate !== "number" || !Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 48000)) {
    throw new ValidationError("Raw PCM requires providerMetadata.sampleRate between 8000 and 48000 Hz.");
  }
  return {
    type: "input_audio",
    ...(part.type === "file" ? { file_id: part.data } : { audio_url: `data:${mime};base64,${toBase64(part.data)}` }),
    ...(format === "pcm16" ? { format: { type: mime, sample_rate: sampleRate } } : {})
  };
};

/** GPT-6.3 Astra accepts audio and server-side video references on Responses. */
const openAIMediaEncoder = (modelId: string) => {
  const astra63 = isOpenAIGpt63AstraModel(modelId);
  return (part: ResponsesMediaPart): Record<string, unknown> | undefined => {
    if (part.type === "audio") {
      if (!astra63) throw new UnsupportedFeatureError("Audio input on Responses requires GPT-6.3 Astra.");
      return astraAudioInput(part);
    }
    if (!astra63) return undefined;
    const mime = part.mediaType.toLowerCase();
    if (mime.startsWith("audio/")) return astraAudioInput(part);
    if (mime.startsWith("video/")) return { type: "input_video_reference", execution: "server", file_id: part.data };
    return undefined;
  };
};

const openAITransportContext = (modelId: string, limits?: ResolvedOpenAIResponseLimits): TransportContext =>
  createContext({
    provider: "openai",
    modelId,
    limits,
    policy: {
      providerLabel: "OpenAI",
      includeEncryptedReasoning: supportsOpenAIModernResponses(modelId),
      encodeMediaInput: openAIMediaEncoder(modelId),
      onWarning: warnOnce,
      useMaxCompletionTokens: requiresChatCompletionTokenLimit(modelId),
      samplingRejection: (input, bodyOptions) => openAISamplingRejected(modelId, input, bodyOptions)
    }
  });

const extractSources = (value: any): GroundedGenerateResult["sources"] => {
  const sources: GroundedGenerateResult["sources"] = [];
  const visit = (node: any) => {
    if (!node || typeof node !== "object") {
      return;
    }

    if (typeof node.url === "string") {
      sources.push({
        title: typeof node.title === "string" ? node.title : undefined,
        url: node.url,
        snippet: typeof node.snippet === "string" ? node.snippet : undefined,
        providerMetadata: node
      });
    }

    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        value.forEach(visit);
      } else if (value && typeof value === "object") {
        visit(value);
      }
    }
  };

  visit(value);
  return sources.filter(
    (source, index, list) => list.findIndex((candidate) => candidate.url === source.url) === index
  );
};

export class OpenAILanguageModel implements LanguageModel<OpenAILanguageModelOptions> {
  readonly provider = "openai";
  readonly capabilities: ModelCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly responseLimits: ResolvedOpenAIResponseLimits,
    capabilityOptions: Pick<OpenAIProviderOptions, "unknownModelCapabilities" | "modelCapabilities">
  ) {
    const base = modelCapabilities(modelId, capabilityOptions.unknownModelCapabilities);
    const override = (capabilityOptions.modelCapabilities && Object.hasOwn(capabilityOptions.modelCapabilities, modelId) ? capabilityOptions.modelCapabilities[modelId] : undefined);
    this.capabilities = { ...base, ...override,
      agentCapabilities: { ...base.agentCapabilities!, ...override?.agentCapabilities }, toolHistory: "json" };
  }

  private transport(): LanguageModel {
    const { modelId, capabilities } = this;
    const send = (path: string): TransportSend => ({ body, signal, headers, retry }) => withResponseRetry(
      () => this.fetcher(`${this.baseURL}/${path}`, {
        method: "POST",
        headers: { ...jsonHeaders(this.apiKey), ...headers },
        signal,
        body: JSON.stringify(body)
      }),
      retry,
      "OpenAI"
    );
    const ctx = openAITransportContext(modelId, this.responseLimits);
    return createTransportModel(this, (input) => {
      const options = splitRequestOptions(input.providerOptions);
      const request = prepareRequest(ctx, input, capabilities, options);
      assertOpenAIModelRequestSupported(modelId, input, options);
      if (options.apiMode === "chat") {
        assertChatSupported(ctx, request);
        return { engine: createChatEngine(ctx, send("chat/completions")), request };
      }
      const useResponses = options.apiMode === "responses" || hasResponsesOnlyTools(input.tools, ctx.metadata) ||
        options.multiAgentEnabled || resolveOpenAIModelProfile(modelId).defaultApi === "responses";
      const engine = useResponses ? createResponsesEngine(ctx, send("responses")) : createChatEngine(ctx, send("chat/completions"));
      return { engine, request };
    });
  }

  generate(input: ModelGenerateInput): Promise<GenerateResult> {
    return this.transport().generate(input);
  }

  stream(input: ModelGenerateInput): Promise<AsyncIterable<StreamEvent>> {
    return this.transport().stream!(input);
  }
}

export class OpenAIGroundedLanguageModel implements GroundedLanguageModel {
  readonly provider = "openai";
  readonly capabilities: ModelCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {
    this.capabilities = isOpenAIGpt63AstraModel(modelId) ? modelCapabilities(modelId) : groundedCapabilities;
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
    const { signal, cleanup } = withTimeoutSignal(input);
    const options = resolveOpenAILanguageRequestOptions(input.providerOptions, this.apiKey);
    const responseBodyOptions = openAIResponsesBodyOptions(options.bodyOptions, this.modelId);
    const transport = openAITransportContext(this.modelId);

    try {
      const astra63 = isOpenAIGpt63AstraModel(this.modelId);
      if (astra63) assertOpenAIModelRequestSupported(this.modelId, input, options);
      const response = await withRetry(
        () =>
          this.fetcher(`${this.baseURL}/responses`, {
            method: "POST",
            headers: options.headers,
            signal,
            body: JSON.stringify({
              ...responseBodyOptions,
              model: this.modelId,
              input: toResponsesInput(transport, input.messages),
              tools: [{ type: astra63 ? "web_search" : "web_search_preview" }],
              temperature: input.temperature,
              max_output_tokens: input.maxTokens,
              ...mapResponsesReasoning(transport, input as ModelGenerateInput, responseBodyOptions.reasoning)
            })
          }),
        input
      );

      const json = await parseJson(response);
      return {
        text: json.output_text ?? (astra63 ? extractMessageText(parseResponsesAssistantMessage(transport, json)) : ""),
        sources: extractSources(json),
        usage: mapResponsesUsage(json.usage),
        finishReason: normalizeFinishReason(json.status),
        providerFinishReason: json.status,
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }
}
