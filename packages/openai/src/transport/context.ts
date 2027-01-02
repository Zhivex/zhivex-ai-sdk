import {
  ConfigurationError,
  ProviderHTTPError,
  ProviderToolCallError,
  UnsupportedFeatureError,
  isCallableToolDefinition,
  isHostedToolDefinition,
  readErrorBodyWithLimit,
  readJsonWithLimit,
  withRetry,
  withTimeoutSignal,
  type GenerateResult,
  type ModelCapabilities,
  type ModelGenerateInput,
  type ProviderToolCallErrorReason,
  type RetryOptions,
  type StreamEvent,
  type TokenUsage,
  type ToolDefinition
} from "@zhivex-ai/core/provider";
import type {
  OpenAIChatCompletionsPolicy,
  ResponsesLimits,
  ResponsesModelOptions,
  ResponsesPolicy,
  TransportModel,
  TransportRequest,
  TransportSend
} from "./types.js";

const MIB = 1024 * 1024;
export const DEFAULT_HOSTED_IMAGE_EVENT_BYTES = 32 * MIB;
export const DEFAULT_HOSTED_IMAGE_TOTAL_BYTES = 128 * MIB;
export const DEFAULT_TOOL_CALL_ARGUMENT_CHARS = MIB;
export const HOSTED_IMAGE_EVENT_JSON_OVERHEAD_CHARS = MIB;
const JSON_RESPONSE_MAX_BYTES = 128 * MIB;

export const RESPONSES_TOOL_CALL_ERROR_CODE = "OPENAI_RESPONSES_TOOL_CALL_INVALID" as const;

export const RESERVED_HEADERS = new Set([
  "authorization",
  "content-type",
  "content-length",
  "host",
  "connection",
  "transfer-encoding"
]);

export type BodyOptions = Record<string, any>;

export const normalizeResponseLimit = (value: number | undefined, fallback: number, name: string) => {
  const resolved = value ?? fallback;
  if (!Number.isSafeInteger(resolved) || resolved <= 0) {
    throw new ConfigurationError(`The "${name}" response limit must be a positive safe integer.`);
  }
  return resolved;
};

export const resolveResponsesLimits = (limits: ResponsesLimits = {}): Required<ResponsesLimits> => ({
  hostedImageEventBytes: normalizeResponseLimit(limits.hostedImageEventBytes, DEFAULT_HOSTED_IMAGE_EVENT_BYTES, "hostedImageEventBytes"),
  hostedImageTotalBytes: normalizeResponseLimit(limits.hostedImageTotalBytes, DEFAULT_HOSTED_IMAGE_TOTAL_BYTES, "hostedImageTotalBytes"),
  toolCallArgumentChars: normalizeResponseLimit(limits.toolCallArgumentChars, DEFAULT_TOOL_CALL_ARGUMENT_CHARS, "toolCallArgumentChars")
});

const record = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

export const toolMetadata = (namespace = "openai") => ({
  type: (tool: ToolDefinition) => {
    const type = tool.metadata?.[`${namespace}.responses_tool_type`];
    return typeof type === "string" ? type : undefined;
  },
  config: (tool: ToolDefinition) => record(tool.metadata?.[`${namespace}.responses_tool_config`]),
  functionConfig: (tool: ToolDefinition) => record(tool.metadata?.[`${namespace}.responses_function_config`])
});

export type ToolMetadata = ReturnType<typeof toolMetadata>;

export const hasResponsesOnlyTools = (tools: ModelGenerateInput["tools"], metadata: ToolMetadata) =>
  Object.values(tools ?? {}).some((tool) => isHostedToolDefinition(tool) || (isCallableToolDefinition(tool) && metadata.type(tool)));

type EnginePolicy = ResponsesPolicy & OpenAIChatCompletionsPolicy;

/** Resolved, per-instance view of the host configuration. */
export interface TransportContext {
  provider: string;
  label: string;
  modelId: string;
  policy: EnginePolicy;
  metadata: ToolMetadata;
  limits: Required<ResponsesLimits>;
  extensions: { computerCalls: boolean; hostedImages: boolean; programmaticToolCalling: boolean; multiAgent: boolean };
  checks: "all" | "tools" | "none";
  ownsHistory(provider: string): boolean;
  ownsTool(provider: string | undefined): boolean;
  assertToolProvider(provider: string | undefined): void;
  warn(option: string, detail?: string): void;
  toolCallError(reason: ProviderToolCallErrorReason, effectsPossible?: boolean): ProviderToolCallError;
}

export const createContext = (options: {
  provider: string;
  modelId: string;
  limits?: ResponsesLimits;
  policy?: EnginePolicy;
}): TransportContext => {
  const { provider, modelId } = options;
  const policy = options.policy ?? {};
  const history = new Set([provider, ...(policy.acceptedHistoryProviders ?? [])]);
  const tools = new Set([provider, ...(policy.acceptedHostedToolProviders ?? [])]);
  const warned = new Set<string>();
  const notify = policy.onWarning ?? ((message: string) => {
    if (warned.has(message)) return;
    warned.add(message);
    console.warn(message);
  });
  const code = policy.toolCallDiagnosticCode ?? RESPONSES_TOOL_CALL_ERROR_CODE;
  return {
    provider,
    label: policy.providerLabel ?? provider,
    modelId,
    policy,
    metadata: toolMetadata(policy.toolMetadataNamespace),
    limits: resolveResponsesLimits(options.limits),
    extensions: {
      computerCalls: policy.extensions?.computerCalls ?? true,
      hostedImages: policy.extensions?.hostedImages ?? true,
      programmaticToolCalling: policy.extensions?.programmaticToolCalling ?? true,
      multiAgent: policy.extensions?.multiAgent ?? true
    },
    checks: policy.capabilityChecks ?? "all",
    ownsHistory: (candidate) => history.has(candidate),
    ownsTool: (candidate) => candidate !== undefined && tools.has(candidate),
    assertToolProvider: (candidate) => {
      if (candidate && !tools.has(candidate)) {
        throw new UnsupportedFeatureError(
          `Provider "${provider}" does not support hosted tools declared for provider "${candidate}".`
        );
      }
    },
    warn: (option, detail) =>
      notify(`Provider "${provider}" does not support ${option}.${detail ? ` ${detail}` : ""} The option was ignored.`),
    toolCallError: (reason, effectsPossible = false) => new ProviderToolCallError({
      provider,
      transport: "responses",
      diagnosticCode: typeof code === "function" ? code(reason) : code,
      reason,
      retryable: !effectsPossible && policy.retryableToolCallErrors !== false,
      effectsPossible
    })
  };
};

export interface PreparedRequest {
  input: ModelGenerateInput;
  capabilities: ModelCapabilities;
  bodyOptions: BodyOptions;
  headers: Record<string, string>;
  multiAgentEnabled: boolean;
}

/** Separates per-call headers from body options. */
export const splitRequestOptions = (providerOptions: Record<string, unknown> | undefined, multiAgent = true) => {
  const bodyOptions = { ...(providerOptions ?? {}) } as BodyOptions;
  const apiMode = bodyOptions.apiMode ?? "auto";
  const headers: Record<string, string> = { ...(bodyOptions.headers ?? {}) };
  const betaValues = new Set<string>(bodyOptions.betas ?? []);
  const multiAgentEnabled = multiAgent && bodyOptions.multi_agent?.enabled === true;
  if (multiAgentEnabled) {
    betaValues.add("responses_multi_agent=v1");
  }

  const existingBetaHeaderKey = Object.keys(headers).find((key) => key.toLowerCase() === "openai-beta");
  if (existingBetaHeaderKey) {
    for (const value of headers[existingBetaHeaderKey]?.split(",") ?? []) {
      if (value.trim()) {
        betaValues.add(value.trim());
      }
    }
    delete headers[existingBetaHeaderKey];
  }
  for (const key of Object.keys(headers)) {
    if (RESERVED_HEADERS.has(key.toLowerCase())) {
      delete headers[key];
    }
  }

  delete bodyOptions.apiMode;
  delete bodyOptions.headers;
  delete bodyOptions.betas;

  return {
    apiMode: apiMode as string,
    bodyOptions,
    multiAgentEnabled,
    headers: {
      ...headers,
      ...(betaValues.size ? { "OpenAI-Beta": [...betaValues].join(",") } : {})
    }
  };
};

export const assertCapabilities = (ctx: TransportContext, capabilities: ModelCapabilities, input: ModelGenerateInput, bodyOptions: BodyOptions) => {
  if (ctx.checks !== "all") return;
  const unsupported = (feature: string) =>
    new UnsupportedFeatureError(`${ctx.label} model "${ctx.modelId}" has no declared ${feature} support.`);
  if (!capabilities.tools && (Object.keys(input.tools ?? {}).length || input.messages.some(message => message.parts.some(part => part.type === "tool-call" || part.type === "tool-result")))) {
    throw unsupported("tool");
  }
  if (!capabilities.vision && input.messages.some(message => message.parts.some(part => part.type === "image"))) {
    throw unsupported("vision");
  }
  if (!capabilities.audioInput && input.messages.some(message => message.parts.some(part => part.type === "audio"))) {
    throw unsupported("audio input");
  }
  // No OpenAI language model advertises video input unless inputMediaTypes says so.
  const acceptsVideo = capabilities.inputMediaTypes?.some((type) => {
    const normalized = type.toLowerCase();
    return normalized === "*/*" || normalized === "video/*" || normalized.startsWith("video/");
  }) === true;
  if (!acceptsVideo && input.messages.some(message => message.parts.some(part => part.type === "file" && part.mediaType.toLowerCase().startsWith("video/")))) {
    throw unsupported("video input");
  }
  const rawFormat = bodyOptions.response_format as { type?: unknown } | undefined;
  const rawText = bodyOptions.text as { format?: { type?: unknown } } | undefined;
  const formatTypes = [rawFormat?.type, rawText?.format?.type];
  if (!capabilities.structuredOutput && (input.structuredOutput?.mode === "native" || formatTypes.includes("json_schema"))) {
    throw unsupported("native structured output");
  }
  if (!capabilities.jsonMode && formatTypes.includes("json_object")) {
    throw unsupported("JSON mode");
  }
  if (!capabilities.parallelToolCalls && bodyOptions.parallel_tool_calls === true) {
    throw unsupported("parallel tool calling");
  }
  if (!capabilities.reasoning && (input.reasoning || bodyOptions.reasoning || bodyOptions.reasoning_effort)) {
    throw unsupported("reasoning");
  }
  if (!capabilities.toolChoice && (input.toolChoice !== undefined || bodyOptions.tool_choice !== undefined)) {
    throw unsupported("tool choice");
  }
};

export const prepareRequest = (
  ctx: TransportContext,
  input: ModelGenerateInput,
  capabilities: ModelCapabilities,
  split = splitRequestOptions(input.providerOptions, ctx.extensions.multiAgent)
): PreparedRequest => {
  assertCapabilities(ctx, capabilities, input, split.bodyOptions);
  return {
    input,
    capabilities,
    bodyOptions: ctx.policy.prepareRequest ? ctx.policy.prepareRequest(input, split.bodyOptions) : split.bodyOptions,
    headers: split.headers,
    multiAgentEnabled: split.multiAgentEnabled
  };
};

export const retryOptions = (input: ModelGenerateInput, signal: AbortSignal, disable = false): RetryOptions => ({
  abortSignal: signal,
  ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
  ...(disable ? { maxRetries: 0 } : input.maxRetries !== undefined ? { maxRetries: input.maxRetries } : {}),
  ...(input.retryBackoffMs !== undefined ? { retryBackoffMs: input.retryBackoffMs } : {})
});

/** Encodes the body and hands it to the host. Invalid retry settings and cancellation take precedence over encoding errors. */
export const dispatch = async (
  send: TransportSend,
  request: Omit<TransportRequest, "body">,
  encode: () => Record<string, unknown>
): Promise<Response> => {
  let body: Record<string, unknown>;
  try {
    body = encode();
  } catch (error) {
    return withRetry(async () => { throw error; }, request.retry);
  }
  return send({ ...request, body });
};

export const readJson = async (ctx: TransportContext, response: Response) => {
  if (!response.ok) {
    const body = await readErrorBodyWithLimit(response);
    throw new ProviderHTTPError(`${ctx.label} request failed with status ${response.status}.`, response.status, {
      responseBody: body
    });
  }
  return readJsonWithLimit<any>(response, { maxBytes: JSON_RESPONSE_MAX_BYTES, provider: ctx.provider });
};

export const withEncryptedReasoning = (options: BodyOptions): BodyOptions =>
  options.store === false
    ? { ...options, include: [...new Set([...(options.include ?? []), "reasoning.encrypted_content"])] }
    : options;

export const attachTerminalUsage = (error: ProviderToolCallError, usage: TokenUsage | undefined) => new ProviderToolCallError({
  provider: error.provider,
  transport: error.transport,
  diagnosticCode: error.diagnosticCode,
  reason: error.reason,
  retryable: error.retryable,
  effectsPossible: error.effectsPossible,
  cause: error.cause,
  usage
});

export interface Engine {
  generate(request: PreparedRequest, signal: AbortSignal): Promise<GenerateResult>;
  /** Validates before the timeout starts, then opens the stream. */
  stream(request: PreparedRequest): Promise<AsyncIterable<StreamEvent>>;
}

/** Generation validates the timeout first; streaming validates the request first. */
export const createTransportModel = (
  options: Pick<ResponsesModelOptions, "provider" | "modelId" | "capabilities" | "resolveCapabilities">,
  select: (input: ModelGenerateInput) => { engine: Engine; request: PreparedRequest }
): TransportModel => ({
  provider: options.provider,
  modelId: options.modelId,
  capabilities: options.capabilities,
  ...(options.resolveCapabilities
    ? { resolveCapabilities: (input: Pick<ModelGenerateInput, "providerOptions">) => options.resolveCapabilities!(input) }
    : {}),
  async generate(input) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const { engine, request } = select(input);
      return await engine.generate(request, signal);
    } finally {
      cleanup();
    }
  },
  async stream(input) {
    const { engine, request } = select(input);
    return engine.stream(request);
  }
});
