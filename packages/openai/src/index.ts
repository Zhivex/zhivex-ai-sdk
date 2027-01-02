import { createOpenAIDecisionModel } from "./decision.js";
export { openAIComputerTool, OpenAIComputerExecutionError } from "./computer.js";
export type { OpenAIComputerExecutionContext, OpenAIComputerAction, OpenAIComputerSafetyCheck, OpenAIComputerCallInput, OpenAIComputerScreenshotOutput, OpenAIComputerToolConfig } from "./computer.js";
import { jsonHeaders, parseJson } from "./http.js";
import { OpenAIRealtimeModel, openAIRealtimeMcpMetadataKey, resolveOpenAIRealtimeHeaders } from "./realtime.js";
export { OpenAIRealtimeModel, openAIRealtimeMcpMetadataKey } from "./realtime.js";
import { OpenAIEmbeddingModel, OpenAITranscriptionModel, OpenAISpeechModel } from "./resource-models.js";
export { OpenAISpeechModel } from "./resource-models.js";
export type { OpenAICustomVoice, OpenAIRealtimeSession, OpenAIRealtimeSessionConfig, OpenAIRealtimeSessionFor, OpenAIVoice } from "./voice.js";
import { OpenAIAgentsClient } from "./agents.js";
export { OpenAIAgentsClient } from "./agents.js";
export type { OpenAIAgentSessionInput, OpenAIAgentSession, OpenAIAgentEvent, OpenAIAgentsPage, OpenAIAgentsRequestOptions } from "./agents.js";
import { z } from "zod";
import { OpenAILiveModel, isOpenAILiveModel } from "./live.js";
export { OpenAILiveModel } from "./live.js";

import { createOpenAIImageGenerationModel } from "./image-generation.js";
import {
  capabilities,
  groundedCapabilities,
  supportsOpenAIModernResponses,
  isOpenAIGpt63AstraModel,
  requiresChatCompletionTokenLimit,
  assertOpenAIModelRequestSupported,
  resolveOpenAIModelProfile,
  modelCapabilities
} from "./capabilities.js";

import {
  ConfigurationError,
  ValidationError,
  assertTrustedEndpoint,
  resolveAudioResponseLimits,
  openWebSocketConnection,
  hostedTool,
  providerDataPart,
  UnsupportedFeatureError,
  createProviderAdapter,
  toolInputJsonSchema,
  normalizeFinishReason,
  withManualRedirect,
  withRetry,
  withResponseRetry,
  withTimeoutSignal,
  type AudioResponseLimits,
  type CallableProviderAdapter,
  type GenerateResult,
  type GroundedGenerateResult,
  type GroundedLanguageModel,
  type JsonValue,
  type LanguageModel,
  type ModelCapabilities,
  type ModelGenerateInput,
  type ModelMessage,
  type RealtimeConnectionFactory,
  type StreamEvent,
  type ToolDefinition,
  type ToolExecutionResult
} from "@zhivex-ai/core/provider";
import { assertChatSupported, createChatEngine } from "./transport/chat.js";
import {
  RESPONSES_TOOL_CALL_ERROR_CODE,
  createContext,
  createTransportModel,
  hasResponsesOnlyTools,
  prepareRequest,
  resolveResponsesLimits,
  splitRequestOptions,
  withEncryptedReasoning,
  type TransportContext
} from "./transport/context.js";
import { createResponsesEngine } from "./transport/responses.js";
import { parseResponsesAssistantMessage } from "./transport/responses-output.js";
import { mapResponsesReasoning, toResponsesInput } from "./transport/responses-request.js";
import { extractMessageText, inferAudioFormat, mapResponsesUsage, toBase64 } from "./transport/shared.js";
import type { ResponsesMediaPart, TransportSend } from "./transport/types.js";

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

export const OPENAI_RESPONSES_TOOL_CALL_ERROR_CODE = RESPONSES_TOOL_CALL_ERROR_CODE;

export interface OpenAIResponseLimits extends AudioResponseLimits {
  /** Maximum decoded bytes in one hosted image partial or final SSE event. Defaults to 32 MiB. */
  hostedImageEventBytes?: number;
  /** Maximum decoded hosted image bytes across one Responses SSE stream. Defaults to 128 MiB. */
  hostedImageTotalBytes?: number;
  /** Maximum assembled characters for one Responses function call. Defaults to 1 MiB. */
  toolCallArgumentChars?: number;
}

type ResolvedOpenAIResponseLimits = ReturnType<typeof resolveAudioResponseLimits> & ReturnType<typeof resolveResponsesLimits>;

const resolveOpenAIResponseLimits = (limits: OpenAIResponseLimits = {}): ResolvedOpenAIResponseLimits => ({
  ...resolveAudioResponseLimits(limits),
  ...resolveResponsesLimits(limits)
});

export interface OpenAIProviderOptions {
  apiKey?: string;
  /** Conservative defaults for unrecognized IDs; legacy restores historical capability assumptions. */
  unknownModelCapabilities?: "conservative" | "legacy";
  /** Explicit capability declarations keyed by model ID, for private deployments or new models. */
  modelCapabilities?: Record<string, Omit<Partial<ModelCapabilities>, "agentCapabilities"> & {
    agentCapabilities?: Partial<NonNullable<ModelCapabilities["agentCapabilities"]>>;
  }>;
  baseURL?: string;
  fetch?: typeof globalThis.fetch;
  realtimeURL?: string;
  browserTokenURL?: string;
  realtimeConnectionFactory?: RealtimeConnectionFactory;
  responseLimits?: OpenAIResponseLimits;
  /** Allow non-HTTPS/private or cross-origin credentialed endpoint overrides. Server-side only. */
  allowUnsafeEndpoints?: boolean;
}

export interface OpenAIRealtimeProviderOptions {
  /** Additional headers for the Realtime connection or client-secret request. */
  headers?: Record<string, string>;
  /** Stable, privacy-preserving end-user identifier sent as OpenAI-Safety-Identifier. */
  safety_identifier?: string;
  /** Override the WebSocket URL for this session. */
  realtime_url?: string;
  /** Additional query parameters for the Realtime WebSocket URL. */
  realtime_query?: Record<string, string | number | boolean>;
  /** Client-secret expiration settings passed at the request top level. */
  expires_after?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface OpenAIWebSearchToolConfig {
  type?: "web_search" | "web_search_2025_08_26";
  search_context_size?: "small" | "medium" | "large" | "low" | "high";
  user_location?: {
    type: "approximate";
    city?: string;
    region?: string;
    country?: string;
    timezone?: string;
  };
  filters?: {
    allowed_domains?: string[];
    blocked_domains?: string[];
  };
  external_web_access?: boolean;
}

export interface OpenAIFileSearchToolConfig {
  vector_store_ids?: string[];
  max_num_results?: number;
  ranking_options?: Record<string, unknown>;
  filters?: Record<string, unknown>;
}

export interface OpenAIMcpToolFilter {
  read_only?: boolean;
  tool_names?: string[];
}

export type OpenAIMcpAllowedTools = string[] | OpenAIMcpToolFilter;
export type OpenAIMcpRequireApproval =
  | "never"
  | "always"
  | {
      always?: OpenAIMcpToolFilter;
      never?: OpenAIMcpToolFilter;
    };

export type OpenAIConnectorId =
  | "connector_dropbox"
  | "connector_gmail"
  | "connector_googlecalendar"
  | "connector_googledrive"
  | "connector_microsoftteams"
  | "connector_outlookcalendar"
  | "connector_outlookemail"
  | "connector_sharepoint";

type OpenAIRemoteMcpToolSharedConfig = {
  server_label?: string;
  server_description?: string;
  headers?: Record<string, string>;
  authorization?: string;
  require_approval?: OpenAIMcpRequireApproval;
  allowed_tools?: OpenAIMcpAllowedTools;
  allowed_callers?: OpenAIProgrammaticToolCaller[];
};

export type OpenAIRemoteMcpToolConfig =
  | (OpenAIRemoteMcpToolSharedConfig & {
      server_url: string;
      connector_id?: never;
    })
  | (OpenAIRemoteMcpToolSharedConfig & {
      server_url?: never;
      connector_id: OpenAIConnectorId;
    });

export interface OpenAIComputerUseToolConfig {
  environment: "browser" | "mac" | "windows" | "linux" | "ubuntu";
  display_width?: number;
  display_height?: number;
}

export interface OpenAICodeInterpreterToolConfig {
  container:
    | string
    | {
        type: "auto";
        memory_limit?: "1g" | "4g" | "16g" | "64g";
        file_ids?: string[];
      };
  allowed_callers?: OpenAIProgrammaticToolCaller[];
}

export interface OpenAIShellToolConfig {
  name?: string;
  cwd?: string;
  rootDir?: string;
  timeoutMs?: number;
  maxOutputLength?: number;
  allowedCallers?: OpenAIProgrammaticToolCaller[];
  environment?: OpenAILocalShellEnvironment;
  execute?: (
    input: OpenAIShellToolInput
  ) => Promise<OpenAIShellToolOutput | OpenAIShellToolOutput[]> | OpenAIShellToolOutput | OpenAIShellToolOutput[];
}

export type OpenAIHostedShellEnvironment =
  | {
      type: "container_auto";
      skills?: Array<{ type: "skill_reference"; skill_id: string; version?: number | "latest" }>;
      network_policy?: OpenAIHostedShellNetworkPolicy;
    }
  | {
      type: "container_reference";
      container_id: string;
      skills?: Array<{ type: "skill_reference"; skill_id: string; version?: number | "latest" }>;
      network_policy?: OpenAIHostedShellNetworkPolicy;
    };

export interface OpenAIHostedShellNetworkPolicy {
  type: "allowlist";
  allowed_domains: string[];
  domain_secrets?: Array<{ domain: string; name: string; value: string }>;
}

export interface OpenAILocalShellEnvironment {
  type: "local";
  skills?: Array<{ name: string; description?: string; path: string }>;
}

export type OpenAIShellEnvironment = OpenAIHostedShellEnvironment | OpenAILocalShellEnvironment;

export interface OpenAIHostedShellToolConfig {
  environment: OpenAIHostedShellEnvironment;
  allowedCallers?: OpenAIProgrammaticToolCaller[];
}

export interface OpenAIShellToolInput {
  command?: string;
  action?: {
    command?: string;
    commands?: string[];
    timeout_ms?: number;
    max_output_length?: number;
    maxOutputLength?: number;
  };
  maxOutputLength?: number;
  max_output_length?: number;
}

export interface OpenAIShellToolOutput {
  stdout: string;
  stderr: string;
  outcome: {
    type: "exit" | "timeout";
    exitCode?: number;
    exit_code?: number;
  };
  maxOutputLength?: number;
}

export interface OpenAIApplyPatchOperation {
  type: "create_file" | "update_file" | "delete_file";
  path: string;
  diff?: string;
}

export interface OpenAIApplyPatchToolConfig {
  name?: string;
  rootDir?: string;
  allowedCallers?: OpenAIProgrammaticToolCaller[];
  applyOperation: (operation: OpenAIApplyPatchOperation) => Promise<OpenAIApplyPatchToolOutput> | OpenAIApplyPatchToolOutput;
}

export interface OpenAIApplyPatchToolInput {
  operation: OpenAIApplyPatchOperation;
}

export interface OpenAIApplyPatchToolOutput {
  status: "completed" | "failed";
  output?: string;
}

export interface OpenAIToolSearchToolConfig {
  [key: string]: unknown;
}

export type OpenAIProgrammaticToolCaller = "direct" | "programmatic";

export interface OpenAIProgrammaticToolOptions {
  allowedCallers?: OpenAIProgrammaticToolCaller[];
  outputSchema?: z.ZodTypeAny;
}

/**
 * Responses `prompt_cache_options.ttl`.
 * `"30m"` is the provider default. `"12h"` is the 12-hour minimum for GPT-5.6 and later on Responses.
 * Chat Completions ignore `"12h"` and leave the provider default in place.
 * Omitting `ttl` does not send a lifetime and leaves that default in place.
 * @see https://developers.openai.com/api/docs/guides/prompt-caching
 */
export type OpenAIPromptCacheTtl = "30m" | "12h";

export interface OpenAIPromptCacheOptions {
  mode?: "implicit" | "explicit";
  ttl?: OpenAIPromptCacheTtl;
}

export interface OpenAIMultiAgentOptions {
  enabled: boolean;
  max_concurrent_subagents?: number;
}

const openAIResponsesToolMetadataKey = "openai.responses_tool_type";
const openAIResponsesFunctionConfigMetadataKey = "openai.responses_function_config";

const assertOpenAIToolPathInsideRoot = async (rootDir: string | undefined, targetPath: string, label: string) => {
  if (!rootDir) {
    return targetPath;
  }

  const path = await import("node:path");
  const fs = await import("node:fs/promises");
  const root = path.resolve(rootDir);
  const lexical = path.resolve(root, targetPath);
  const lexicalRelative = path.relative(root, lexical);
  const escapes = (relative: string) => path.isAbsolute(relative) || relative.split(path.sep).includes("..");
  if (escapes(lexicalRelative)) {
    throw new Error(`OpenAI ${label} path escapes rootDir.`);
  }

  let rootReal: string;
  try {
    const rootStat = await fs.lstat(root);
    if (rootStat.isSymbolicLink()) {
      throw new Error(`OpenAI ${label} path escapes rootDir.`);
    }
    rootReal = await fs.realpath(root);
  } catch (error) {
    if (error instanceof Error && error.message.includes("escapes rootDir")) throw error;
    throw new Error(`OpenAI ${label} rootDir is not an accessible directory.`);
  }

  const missing: string[] = [];
  let current = lexical;
  let resolvedExisting = rootReal;
  while (true) {
    try {
      resolvedExisting = await fs.realpath(current);
      break;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") throw new Error(`OpenAI ${label} path escapes rootDir.`);
      const parent = path.dirname(current);
      if (parent === current) throw new Error(`OpenAI ${label} path escapes rootDir.`);
      missing.push(path.basename(current));
      current = parent;
    }
  }
  const resolved = missing.length === 0 ? resolvedExisting : path.resolve(resolvedExisting, ...missing.reverse());
  const relative = path.relative(rootReal, resolved);
  if (
    escapes(relative) ||
    (resolved !== rootReal && !resolved.startsWith(`${rootReal}${path.sep}`))
  ) {
    throw new Error(`OpenAI ${label} path escapes rootDir.`);
  }
  return resolved;
};

export interface OpenAIMcpApprovalRequest {
  type: "mcp_approval_request";
  id: string;
  arguments: string;
  name: string;
  server_label: string;
}

export interface OpenAIMcpApprovalResponse {
  type: "mcp_approval_response";
  approval_request_id: string;
  approve: boolean;
  id?: string;
  reason?: string;
}

export interface OpenAIMcpCall {
  type: "mcp_call";
  id: string;
  arguments: string;
  name: string;
  server_label: string;
  approval_request_id?: string;
  error?: string;
  output?: string;
  status?: "in_progress" | "completed" | "incomplete" | "calling" | "failed";
}

export interface OpenAIMcpListTools {
  type: "mcp_list_tools";
  id?: string;
  server_label?: string;
  tools?: JsonValue;
}

export interface OpenAIRealtimeMcpMetadata {
  type: "mcp_list_tools" | "mcp_approval_request" | "mcp_approval_response" | "mcp_call";
  status:
    | "in_progress"
    | "completed"
    | "failed"
    | "approval_required"
    | "approved"
    | "rejected"
    | "arguments_delta"
    | "arguments_done";
  item_id?: string;
  approval_request_id?: string;
  server_label?: string;
  name?: string;
  approve?: boolean;
  reason?: string;
  arguments?: JsonValue;
  delta?: JsonValue;
  tools?: JsonValue;
  output?: JsonValue;
  error?: JsonValue;
  raw_event?: JsonValue;
}

export interface OpenAIRealtimeMcpApprovalResultOptions {
  approvalRequestId: string;
  name: string;
  approve: boolean;
  reason?: string;
  itemId?: string;
}

export interface OpenAIPromptCacheBreakpointData {
  type: "prompt_cache_breakpoint";
  mode: "explicit";
  /** Overrides the request `prompt_cache_options.ttl` for this explicit breakpoint. */
  ttl?: OpenAIPromptCacheTtl;
}

export interface OpenAIResponsesOutputData {
  type: "responses_output";
  items: JsonValue[];
}

export type OpenAIProviderData =
  | { responseId: string }
  | OpenAIMcpApprovalRequest
  | OpenAIMcpApprovalResponse
  | OpenAIMcpCall
  | OpenAIMcpListTools
  | OpenAIPromptCacheBreakpointData
  | OpenAIResponsesOutputData;

/**
 * Processing tier forwarded as `service_tier`.
 * Chat and Responses document `auto`, `default`, `flex`, `scale`, `fast`, and `priority`.
 * `ultrafast` is a Responses tier supported by GPT-6.2 Astra and Sol, GPT-6.1 Sol, and GPT-6 Astra.
 * @see https://developers.openai.com/api/docs/changelog
 * @see https://developers.openai.com/api/docs/guides/ultrafast-mode
 */
export type OpenAIServiceTier =
  | "auto"
  | "default"
  | "flex"
  | "scale"
  | "fast"
  | "priority"
  | "ultrafast";

export interface OpenAILanguageModelOptions {
  apiMode?: "auto" | "chat" | "responses";
  headers?: Record<string, string>;
  betas?: string[];
  /** Forwarded on Chat Completions and Responses. Untyped provider options still pass through. */
  service_tier?: OpenAIServiceTier;
  top_p?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  stop?: string | string[];
  seed?: number;
  user?: string;
  safety_identifier?: string;
  /**
   * Responses Daybreak selector. GPT-6-Cyber accepts only `daybreak_red`.
   * The adapter does not fill this when it is omitted.
   */
  access_programs?: {
    cyber?: "standard" | "daybreak_blue" | "daybreak_red";
  };
  prompt_cache_key?: string;
  prompt_cache_options?: OpenAIPromptCacheOptions;
  prompt_cache_retention?: "in_memory" | "24h";
  multi_agent?: OpenAIMultiAgentOptions;
  include?: string[];
  store?: boolean;
  tool_choice?:
    | "none"
    | "auto"
    | "required"
    | { type: "function"; function: { name: string } }
    | { type: "function"; name: string }
    | { type: "image_generation" };
  [key: string]: unknown;
}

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

const normalizeWebSearchConfig = (config: OpenAIWebSearchToolConfig = {}) => ({
  ...config,
  ...(config.search_context_size === "small" ? { search_context_size: "low" } : {}),
  ...(config.search_context_size === "large" ? { search_context_size: "high" } : {})
});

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

class OpenAILanguageModel implements LanguageModel<OpenAILanguageModelOptions> {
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

class OpenAIGroundedLanguageModel implements GroundedLanguageModel {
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

export interface OpenAIProvider extends CallableProviderAdapter<LanguageModel<OpenAILanguageModelOptions>> {
  rawFetch: typeof globalThis.fetch;
  agents: OpenAIAgentsClient;
  /** GA Decisions API. `experimentalDecisionModel` remains a deprecated alias. */
  decisionModel(modelId?: string): import("@zhivex-ai/core").DecisionModel;
  /** @deprecated Decisions is generally available. Use `decisionModel`. */
  experimentalDecisionModel(modelId?: string): import("@zhivex-ai/core").DecisionModel;
  speechModel(modelId: string): OpenAISpeechModel;
  realtimeModel(modelId: string): OpenAIRealtimeModel | OpenAILiveModel;
}

export const createOpenAI = (
  options: OpenAIProviderOptions = {}
): OpenAIProvider => {
  const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new ConfigurationError("Missing OpenAI API key.");
  }

  const baseURL = assertTrustedEndpoint(options.baseURL ?? "https://api.openai.com/v1", {
    label: "OpenAI baseURL",
    protocols: ["https"],
    allowUnsafe: options.allowUnsafeEndpoints
  }).toString().replace(/\/+$/, "");
  const trustedHost = new URL(baseURL).hostname;
  const realtimeURL = options.realtimeURL
    ? assertTrustedEndpoint(options.realtimeURL, {
        label: "OpenAI realtimeURL",
        protocols: ["wss"],
        allowedHosts: [trustedHost],
        allowUnsafe: options.allowUnsafeEndpoints
      }).toString()
    : undefined;
  const browserTokenURL = options.browserTokenURL
    ? assertTrustedEndpoint(options.browserTokenURL, {
        label: "OpenAI browserTokenURL",
        protocols: ["https"],
        allowedHosts: [trustedHost],
        allowUnsafe: options.allowUnsafeEndpoints
      }).toString()
    : undefined;
  const rawFetch = options.fetch ?? globalThis.fetch;
  const fetcher = withManualRedirect(rawFetch);
  const responseLimits = resolveOpenAIResponseLimits(options.responseLimits);

  return createProviderAdapter({
    name: "openai",
    decisionModel: (modelId = "gpt-6-luna") => createOpenAIDecisionModel(modelId, { apiKey, baseURL, fetch: fetcher, allowUnsafeEndpoints: options.allowUnsafeEndpoints }),
    experimentalDecisionModel: (modelId = "gpt-6-luna") => createOpenAIDecisionModel(modelId, { apiKey, baseURL, fetch: fetcher, allowUnsafeEndpoints: options.allowUnsafeEndpoints }),
    languageModel: (modelId) => {
      if (modelId.startsWith("gpt-live-")) throw new UnsupportedFeatureError("GPT-Live is a voice model; use openai.realtimeModel(modelId).");
      return new OpenAILanguageModel(modelId, apiKey, baseURL, fetcher, responseLimits, options);
    },
    embeddingModel: (modelId) => new OpenAIEmbeddingModel(modelId, apiKey, baseURL, fetcher),
    transcriptionModel: (modelId) => new OpenAITranscriptionModel(modelId, apiKey, baseURL, fetcher, responseLimits),
    speechModel: (modelId) => new OpenAISpeechModel(modelId, apiKey, baseURL, fetcher, responseLimits),
    imageGenerationModel: (modelId) =>
      createOpenAIImageGenerationModel({
        modelId,
        apiKey,
        baseURL,
        fetch: fetcher,
        allowUnsafeEndpoints: options.allowUnsafeEndpoints
      }),
    realtimeModel: (modelId) => {
      if (modelId.startsWith("gpt-live-") && !isOpenAILiveModel(modelId)) {
        throw new UnsupportedFeatureError(`Unsupported GPT-Live model "${modelId}". Use gpt-live-1, its dated snapshot, gpt-live-1.1 or gpt-live-1.2.`);
      }
      return isOpenAILiveModel(modelId) ? new OpenAILiveModel(
        modelId, baseURL, (providerOptions) => resolveOpenAIRealtimeHeaders(apiKey, providerOptions),
        options.realtimeConnectionFactory ?? openWebSocketConnection, realtimeURL, options.allowUnsafeEndpoints
      ) : new OpenAIRealtimeModel(
        modelId,
        apiKey,
        baseURL,
        fetcher,
        options.realtimeConnectionFactory,
        realtimeURL,
        browserTokenURL,
        options.allowUnsafeEndpoints
      );
    },
    groundedLanguageModel: (modelId) => new OpenAIGroundedLanguageModel(modelId, apiKey, baseURL, fetcher),
    rawFetch,
    agents: new OpenAIAgentsClient(baseURL, apiKey, fetcher, options.allowUnsafeEndpoints)
  });
};

export const openAIWebSearchTool = (config: OpenAIWebSearchToolConfig = {}) =>
  hostedTool({
    name: "web_search",
    provider: "openai",
    type: config.type ?? "web_search",
    toolClass: "web-search",
    config: normalizeWebSearchConfig(config) as unknown as JsonValue
  });

export const openAIFileSearchTool = (config: OpenAIFileSearchToolConfig = {}) =>
  hostedTool({
    name: "file_search",
    provider: "openai",
    type: "file_search",
    toolClass: "file-search",
    config: config as unknown as JsonValue
  });

export const openAICodeInterpreterTool = (config: OpenAICodeInterpreterToolConfig) =>
  hostedTool({
    name: "code_interpreter",
    provider: "openai",
    type: "code_interpreter",
    toolClass: "code-execution",
    config: config as unknown as JsonValue
  });

export const openAIToolSearchTool = (config: OpenAIToolSearchToolConfig = {}) =>
  hostedTool({
    name: "tool_search",
    provider: "openai",
    type: "tool_search",
    toolClass: "tool-search",
    config: config as unknown as JsonValue
  });

export const openAIProgrammaticToolCallingTool = () =>
  hostedTool({
    name: "programmatic_tool_calling",
    provider: "openai",
    type: "programmatic_tool_calling",
    toolClass: "code-execution"
  });

export const openAIProgrammaticTool = <TSchema extends z.ZodTypeAny, TResult>(
  definition: ToolDefinition<TSchema, TResult>,
  options: OpenAIProgrammaticToolOptions = {}
): ToolDefinition<TSchema, TResult> => ({
  ...definition,
  metadata: {
    ...definition.metadata,
    [openAIResponsesFunctionConfigMetadataKey]: {
      allowed_callers: options.allowedCallers ?? ["programmatic"],
      ...(options.outputSchema ? { output_schema: toolInputJsonSchema(options.outputSchema) } : {})
    } as unknown as JsonValue
  }
});

export const openAIRemoteMcpTool = (config: OpenAIRemoteMcpToolConfig) =>
  hostedTool({
    name: config.server_label ?? "mcp",
    provider: "openai",
    type: "mcp",
    toolClass: "remote-mcp",
    requiresApproval: config.require_approval !== "never",
    config: config as unknown as JsonValue
  });

export const openAIMcpApprovalResponse = (response: Omit<OpenAIMcpApprovalResponse, "type">) =>
  providerDataPart("openai", {
    type: "mcp_approval_response",
    ...response
  });

export const openAIRealtimeMcpApprovalResult = (
  response: OpenAIRealtimeMcpApprovalResultOptions
): ToolExecutionResult => ({
  toolCallId: response.approvalRequestId,
  toolName: response.name,
  output: {
    type: "mcp_approval_response",
    approve: response.approve,
    ...(response.reason ? { reason: response.reason } : {})
  },
  isError: false,
  providerMetadata: {
    [openAIRealtimeMcpMetadataKey]: {
      type: "mcp_approval_response",
      status: response.approve ? "approved" : "rejected",
      approval_request_id: response.approvalRequestId,
      approve: response.approve,
      ...(response.itemId ? { id: response.itemId } : {}),
      ...(response.reason ? { reason: response.reason } : {})
    }
  }
});

export const openAIPromptCacheBreakpoint = (breakpoint?: { ttl?: OpenAIPromptCacheTtl }) =>
  providerDataPart("openai", {
    type: "prompt_cache_breakpoint",
    mode: "explicit",
    ...(breakpoint?.ttl ? { ttl: breakpoint.ttl } : {})
  });

export const openAIComputerUseTool = (config: OpenAIComputerUseToolConfig) =>
  hostedTool({
    name: "computer",
    provider: "openai",
    type: "computer_use_preview",
    toolClass: "computer-use",
    config: config as unknown as JsonValue
  });

const runOpenAIShellCommand = async (
  input: OpenAIShellToolInput,
  config: OpenAIShellToolConfig
): Promise<OpenAIShellToolOutput[]> => {
  if (config.execute) {
    const result = await config.execute(input);
    return Array.isArray(result) ? result : [result];
  }

  const commands =
    input.action?.commands?.length
      ? input.action.commands
      : [input.command ?? input.action?.command].filter((command): command is string => Boolean(command));
  if (!commands.length) {
    throw new Error("OpenAI shell tool did not provide a command.");
  }

  const { exec } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const execAsync = promisify(exec);
  const maxBuffer = Math.max(
    1024,
    config.maxOutputLength ??
      input.maxOutputLength ??
      input.max_output_length ??
      input.action?.maxOutputLength ??
      input.action?.max_output_length ??
      20000
  );
  const cwd = config.rootDir
    ? await assertOpenAIToolPathInsideRoot(config.rootDir, config.cwd ?? ".", "shell cwd")
    : config.cwd;

  const output: OpenAIShellToolOutput[] = [];
  for (const command of commands) {
    try {
      const result = await execAsync(command, {
        cwd,
        timeout: config.timeoutMs ?? input.action?.timeout_ms,
        maxBuffer
      });
      output.push({
        stdout: result.stdout,
        stderr: result.stderr,
        outcome: { type: "exit", exit_code: 0 },
        maxOutputLength: maxBuffer
      });
    } catch (error) {
      const err = error as {
        stdout?: string;
        stderr?: string;
        code?: number;
        signal?: string;
        killed?: boolean;
        message?: string;
      };
      output.push({
        stdout: err.stdout ?? "",
        stderr: err.stderr ?? err.message ?? "",
        outcome: {
          type: err.killed || err.signal === "SIGTERM" ? "timeout" : "exit",
          exit_code: typeof err.code === "number" ? err.code : 1
        },
        maxOutputLength: maxBuffer
      });
    }
  }
  return output;
};

export const openAIHostedShellTool = (config: OpenAIHostedShellToolConfig) =>
  hostedTool({
    name: "shell",
    provider: "openai",
    type: "shell",
    toolClass: "shell",
    config: {
      environment: config.environment,
      ...(config.allowedCallers ? { allowed_callers: config.allowedCallers } : {})
    } as unknown as JsonValue
  });

export const openAIShellTool = (config: OpenAIShellToolConfig = {}): ToolDefinition<z.ZodType<OpenAIShellToolInput>, JsonValue> => ({
  name: config.name ?? "shell",
  description: "Run a shell command requested by the OpenAI Responses shell tool.",
  requiresApproval: true,
  metadata: {
    [openAIResponsesToolMetadataKey]: "shell",
    "openai.responses_tool_config": {
      environment: config.environment ?? { type: "local" },
      ...(config.allowedCallers ? { allowed_callers: config.allowedCallers } : {})
    } as unknown as JsonValue
  },
  schema: z.object({
    command: z.string().optional(),
    action: z
      .object({
        command: z.string().optional(),
        commands: z.array(z.string()).optional(),
        timeout_ms: z.number().optional(),
        max_output_length: z.number().optional(),
        maxOutputLength: z.number().optional()
      })
      .passthrough()
      .optional(),
    maxOutputLength: z.number().optional(),
    max_output_length: z.number().optional()
  }) as z.ZodType<OpenAIShellToolInput>,
  execute: async (input) => runOpenAIShellCommand(input, config) as unknown as JsonValue
});

const applyOpenAIPatchOperation = async (
  operation: OpenAIApplyPatchOperation,
  config: OpenAIApplyPatchToolConfig
) => {
  if (config.rootDir) {
    const safePath = await assertOpenAIToolPathInsideRoot(config.rootDir, operation.path, "apply_patch");
    return config.applyOperation({ ...operation, path: safePath });
  }

  return config.applyOperation(operation);
};

export const openAIApplyPatchTool = (
  config: OpenAIApplyPatchToolConfig
): ToolDefinition<z.ZodType<OpenAIApplyPatchToolInput>, JsonValue> => ({
  name: config.name ?? "apply_patch",
  description: "Apply a structured patch operation requested by the OpenAI Responses apply_patch tool.",
  requiresApproval: true,
  metadata: {
    [openAIResponsesToolMetadataKey]: "apply_patch",
    "openai.responses_tool_config": {
      ...(config.allowedCallers ? { allowed_callers: config.allowedCallers } : {})
    }
  },
  schema: z.object({
    operation: z
      .object({
        type: z.enum(["create_file", "update_file", "delete_file"]),
        path: z.string(),
        diff: z.string().optional()
      })
      .passthrough()
  }) as z.ZodType<OpenAIApplyPatchToolInput>,
  execute: async ({ operation }) => applyOpenAIPatchOperation(operation, config) as unknown as JsonValue
});

export * from "./image-generation.js";
