import type {
  GenerateResult,
  LanguageModel,
  ModelCapabilities,
  ModelGenerateInput,
  ModelMessage,
  ProviderOptions,
  ProviderToolCallErrorReason,
  RetryOptions,
  StreamEvent,
  TokenUsage
} from "@zhivex-ai/core/provider";

/** One encoded request. The host adds credentials, chooses the endpoint and owns retries. */
export interface TransportRequest {
  /** JSON body for the protocol endpoint. */
  body: Record<string, unknown>;
  /** Aborts on caller cancellation or `timeoutMs`. The transport owns its lifetime. */
  signal: AbortSignal;
  stream: boolean;
  /**
   * Per-call headers from `providerOptions.headers` and `betas`, without credential or
   * framing headers. Hosts add their own authentication after these.
   */
  headers: Record<string, string>;
  /** Retry settings for this request. `maxRetries` is 0 when a replay would be unsafe. */
  retry: RetryOptions;
}

/**
 * Sends a request and resolves with the final response after any retries.
 * Throw a `ProviderHTTPError` (for example through `withResponseRetry`) to classify failures.
 */
export type TransportSend = (request: TransportRequest) => Promise<Response>;

export interface TransportModel<TProviderOptions extends ProviderOptions = ProviderOptions>
  extends LanguageModel<TProviderOptions> {
  generate(input: ModelGenerateInput<TProviderOptions>): Promise<GenerateResult>;
  stream(input: ModelGenerateInput<TProviderOptions>): Promise<AsyncIterable<StreamEvent>>;
}

export interface TransportPolicy<TProviderOptions extends ProviderOptions = ProviderOptions> {
  /** Host name used in error messages such as `OpenAI model "x" has no declared tool support.` Defaults to `provider`. */
  providerLabel?: string;
  /** Other provider identities whose hosted tools this host accepts. */
  acceptedHostedToolProviders?: readonly string[];
  /** Other provider identities whose `provider-data` history this host reads. */
  acceptedHistoryProviders?: readonly string[];
  /** Prefix of the `<prefix>.responses_tool_type` tool metadata keys. Defaults to `"openai"`. */
  toolMetadataNamespace?: string;
  /**
   * Checks enforced against `capabilities`. `"all"` (default) covers input features and
   * Responses tools, `"tools"` only Responses tools, and `"none"` leaves both to the host.
   */
  capabilityChecks?: "all" | "tools" | "none";
  /**
   * Applies host rules after the input capability checks and returns the body options to send.
   * Throw to reject the request. `bodyOptions` is a copy without `apiMode`, `headers` and `betas`.
   */
  prepareRequest?(input: ModelGenerateInput<TProviderOptions>, bodyOptions: Record<string, unknown>): Record<string, unknown>;
  /** Receives notices about ignored options. By default each notice is logged once per model instance. */
  onWarning?(message: string): void;
}

interface TransportModelOptions<TProviderOptions extends ProviderOptions> {
  /** Identity written to `provider-data`, stream events and errors. */
  provider: string;
  /** Model ID sent in the request body. */
  modelId: string;
  capabilities: ModelCapabilities;
  /** Per-call capabilities, for hosts whose request can select another underlying model. */
  resolveCapabilities?(input: Pick<ModelGenerateInput<TProviderOptions>, "providerOptions">): ModelCapabilities;
  send: TransportSend;
}

export interface ResponsesLimits {
  /** Maximum decoded bytes in one hosted image partial or final SSE event. Defaults to 32 MiB. */
  hostedImageEventBytes?: number;
  /** Maximum decoded hosted image bytes across one Responses SSE stream. Defaults to 128 MiB. */
  hostedImageTotalBytes?: number;
  /** Maximum assembled characters for one Responses function call. Defaults to 1 MiB. */
  toolCallArgumentChars?: number;
}

export type ResponsesMediaPart = Extract<ModelMessage["parts"][number], { type: "audio" | "file" }>;

/** Protocol extensions. Each defaults to `true`; tool and Multi-agent requests still need their capability. */
export interface ResponsesExtensions {
  /** Decode `computer_call` items as executable tool calls. When off they stay `provider-data`. */
  computerCalls?: boolean;
  /** Decode hosted image generation items as media. When off they stay `provider-data`. */
  hostedImages?: boolean;
  /** Allow Programmatic Tool Calling and its continuation loop. */
  programmaticToolCalling?: boolean;
  /** Allow `providerOptions.multi_agent`. */
  multiAgent?: boolean;
}

export interface ResponsesStreamFailure {
  /**
   * `truncated`: the stream ended without a terminal event.
   * `error-event`: the server sent an `error` event.
   * `invalid-json`: an event was not JSON.
   * `interrupted`: reading the stream failed.
   */
  kind: "truncated" | "error-event" | "invalid-json" | "interrupted";
  /** Whether tool calls were pending or already emitted. */
  pendingToolCalls: boolean;
  effectsPossible: boolean;
  cause?: unknown;
  /** The decoded `error` event. */
  event?: Record<string, unknown>;
}

export interface ResponsesStreamPolicy {
  /**
   * On a `failed` response, emit `finish` and then throw a `response_failed` error.
   * On an `incomplete` response, drop pending tool calls and emit `finish`.
   */
  finishBeforeFailure?: boolean;
  /** Stop reading and cancel the body after the terminal event. */
  endAtTerminalEvent?: boolean;
  /** Mark errors as having possible effects once a hosted item has been emitted. */
  hostedItemsImplyEffects?: boolean;
  /**
   * Overrides the error for a stream failure. Return `undefined` to keep the default,
   * which ignores truncation without pending tool calls and rethrows read failures.
   */
  error?(failure: ResponsesStreamFailure): Error | undefined;
}

export interface ResponsesPolicy<TProviderOptions extends ProviderOptions = ProviderOptions>
  extends TransportPolicy<TProviderOptions> {
  extensions?: ResponsesExtensions;
  /** Add `reasoning.encrypted_content` to `include` when `store` is `false`. */
  includeEncryptedReasoning?: boolean;
  /**
   * Encodes an audio or file part. Return `undefined` for the default, which sends files
   * as `input_file` and rejects audio.
   */
  encodeMediaInput?(part: ResponsesMediaPart): Record<string, unknown> | undefined;
  /**
   * Read tool calls named `shell` or `apply_patch` without metadata as those Responses tools.
   * Calls stored with `responses_output`, and names declared as ordinary functions, are excluded.
   */
  inferToolTypeFromName?: boolean;
  /**
   * Encoding of assistant text rebuilt without its original output item. `"output_text"` (default)
   * sends content parts; `"string"` sends the easy input message form with string content.
   */
  assistantTextFormat?: "output_text" | "string";
  /**
   * Send `shell_call_output` with the `max_output_length` of its call when the call has one,
   * and omit `exit_code` from timeout outcomes.
   */
  normalizeShellOutput?: boolean;
  /** Replaces the default usage mapping. */
  mapUsage?(usage: Record<string, any> | undefined): TokenUsage | undefined;
  /** Map `incomplete_details.reason` to `length` or `content-filter`. */
  mapIncompleteDetails?: boolean;
  /** `diagnosticCode` of tool call errors. Defaults to `OPENAI_RESPONSES_TOOL_CALL_INVALID`. */
  toolCallDiagnosticCode?: string | ((reason: ProviderToolCallErrorReason) => string);
  /** Set to `false` to mark every tool call error as not retryable. */
  retryableToolCallErrors?: boolean;
  stream?: ResponsesStreamPolicy;
}

export interface ResponsesModelOptions<TProviderOptions extends ProviderOptions = ProviderOptions>
  extends TransportModelOptions<TProviderOptions> {
  limits?: ResponsesLimits;
  policy?: ResponsesPolicy<TProviderOptions>;
}

export interface ResponsesInputOptions {
  provider: string;
  modelId?: string;
  policy?: Pick<ResponsesPolicy,
    "providerLabel" | "acceptedHistoryProviders" | "toolMetadataNamespace" | "extensions" | "encodeMediaInput" |
    "inferToolTypeFromName" | "assistantTextFormat" | "normalizeShellOutput">;
  toolResultFormat?: ModelGenerateInput["toolResultFormat"];
  /** Tools of the request, used to tell ordinary functions from legacy shell and apply patch calls. */
  tools?: ModelGenerateInput["tools"];
}

export interface OpenAIChatCompletionsPolicy<TProviderOptions extends ProviderOptions = ProviderOptions>
  extends TransportPolicy<TProviderOptions> {
  /** Always send `maxTokens` as `max_completion_tokens`. By default only requests with reasoning use it. */
  useMaxCompletionTokens?: boolean;
  /** Return a model label to ignore `seed` and `stopSequences` for this request. */
  samplingRejection?(input: ModelGenerateInput<TProviderOptions>, bodyOptions: Record<string, unknown>): string | null | undefined;
}

export interface OpenAIChatCompletionsModelOptions<TProviderOptions extends ProviderOptions = ProviderOptions>
  extends TransportModelOptions<TProviderOptions> {
  policy?: OpenAIChatCompletionsPolicy<TProviderOptions>;
}
