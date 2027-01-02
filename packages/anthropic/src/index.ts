import { type ModelCapabilityPolicyOptions, withModelCapabilityPolicy } from "./model-capability-policy.js";
import type Anthropic from "@anthropic-ai/sdk";
import { getAnthropicClient } from "#anthropic-client";
import type { defaultCredentials } from "@anthropic-ai/sdk/lib/credentials/credential-chain";
import type { TokenCache } from "@anthropic-ai/sdk/lib/credentials/token-cache";
import type { AccessTokenProvider, CredentialResult } from "@anthropic-ai/sdk/lib/credentials/types";
import type { AnthropicConfig } from "@anthropic-ai/sdk/core/credentials";

import {
  imageInputToDataUrl,
  ConfigurationError,
  ProviderHTTPError,
  UnsupportedFeatureError,
  ValidationError,
  assertTrustedEndpoint,
  createProviderAdapter,
  isCallableToolDefinition,
  toolInputJsonSchema,
  hostedTool,
  normalizeFinishReason,
  providerDataPart,
  readErrorBodyWithLimit,
  readJsonWithLimit,
  streamSSE,
  withResponseRetry,
  withTimeoutSignal,
  type CallableProviderAdapter,
  type GenerateResult,
  type JsonValue,
  type LanguageModel,
  type ModelCapabilities,
  type ModelGenerateInput,
  type ModelMessage,
  type StreamEvent
} from "@zhivex-ai/core/provider";

const ANTHROPIC_API_VERSION_2023_06_01 = "2023-06-01";
const ANTHROPIC_API_VERSION_2026_10_21 = "2026-10-21";

const anthropicSampling = (input: ModelGenerateInput): Record<string, unknown> => ({
  ...(input.topP !== undefined ? { top_p: input.topP } : {}),
  ...(input.stopSequences !== undefined ? { stop_sequences: [...input.stopSequences] } : {})
});

/**
 * Parameters removed by Messages API version 2026-10-21.
 * Any explicit value, including temperature=1 and top_p>=0.99, is a 400.
 */
const samplingParametersRemovedByApiVersion = (
  input: ModelGenerateInput,
  providerOptions: AnthropicLanguageModelOptions
) => {
  const names: string[] = [];
  if (input.temperature !== undefined) {
    names.push("temperature");
  }
  if (input.topP !== undefined || providerOptions.top_p !== undefined) {
    names.push("top_p");
  }
  if (providerOptions.top_k !== undefined) {
    names.push("top_k");
  }
  return names;
};

/** Families whose capabilities this adapter vouches for under the conservative policy. */
const isKnownModel = (modelId: string) => /^claude-(?:3(?:-[57])?-(?:opus|sonnet|haiku)|(?:opus|sonnet|haiku)-[45]|(?:fable|mythos)-5)(?:[-@]|$)/.test(normalizeModelId(modelId));

export interface AnthropicProviderOptions extends ModelCapabilityPolicyOptions {
  /** Static API key or an async provider invoked before every request. */
  apiKey?: string | AnthropicApiKeyProvider | null;
  /** Static OAuth/WIF bearer token. Defaults to ANTHROPIC_AUTH_TOKEN. */
  authToken?: string | null;
  /** Refreshable OAuth/WIF access-token provider. */
  credentials?: AnthropicAccessTokenProvider | null;
  /** Explicit Anthropic profile/WIF configuration. */
  config?: AnthropicCredentialConfig | null;
  /** Named profile from ANTHROPIC_CONFIG_DIR. */
  profile?: string | null;
  /** Workspace selected by a multi-workspace API key. */
  workspaceId?: string | null;
  baseURL?: string;
  /**
   * Messages API version sent as the `anthropic-version` header.
   * Defaults to `2023-06-01`. Set `2026-10-21` to opt into that version.
   * On `2026-10-21` the adapter rejects `temperature`, `top_p`, and `top_k`
   * (including defaults) and rejects direct assistant documents and non-empty
   * citations on user text blocks before the request.
   * @see https://platform.claude.com/docs/en/api/migration-2026-10-21
   */
  anthropicVersion?: string;
  fetch?: typeof globalThis.fetch;
  allowUnsafeEndpoints?: boolean;
}

export type AnthropicApiKeyProvider = () => Promise<string>;

export interface AnthropicAccessToken {
  token: string;
  /** Unix epoch seconds. null means the token does not expire. */
  expiresAt: number | null;
}

export type AnthropicAccessTokenProvider = (options?: {
  forceRefresh?: boolean;
}) => Promise<AnthropicAccessToken>;

export type AnthropicCredentialConfig = AnthropicConfig;

export interface AnthropicCompactionConfig {
  type: "summarize";
  instructions?: string;
}

/** Explicit server-side conversation storage; not ZDR or HIPAA eligible. */
export type AnthropicMessageThread = { type: "create" } | { type: "continue"; previous_message_id: string };
export const anthropicThreadCreate = (): AnthropicMessageThread => ({ type: "create" });
export const anthropicThreadContinue = (previousMessageId: string): AnthropicMessageThread => {
  if (typeof previousMessageId !== "string" || !previousMessageId.trim()) throw new ValidationError("Message threads require a previous message ID.");
  return { type: "continue", previous_message_id: previousMessageId };
};

export interface AnthropicLanguageModelOptions {
  /** Opt in to ephemeral server storage. Continue with new messages only; handle 404 by replaying explicitly. */
  thread?: AnthropicMessageThread;
  /** Request a signed summary without generating a conversation reply. */
  compaction?: AnthropicCompactionConfig;
  speed?: "standard" | "fast";
  top_p?: number;
  top_k?: number;
  stop_sequences?: string[];
  metadata?: Record<string, unknown>;
  tool_choice?: { type: "auto" | "none" | "any" | "tool"; name?: string };
  thinking?: AnthropicThinkingConfig;
  output_config?: AnthropicOutputConfig;
  fallbacks?: AnthropicFallbackConfig[] | "default";
  /** Additional Anthropic beta feature names to send through the anthropic-beta header. */
  betas?: string[];
  /**
   * Preserves prompt-cache prefixes when an application changes its tool list between turns.
   * Supported by Claude Opus 5, Sonnet 5.6 and Fable/Mythos 5.2.
   */
  midConversationToolChanges?: boolean;
  /**
   * End-customer profile ID, sent as the `anthropic-user-profile-id` header.
   * Omit it to leave the request unattributed. This is not a general header map.
   * @see https://platform.claude.com/docs/en/manage-claude/user-profiles
   */
  userProfileId?: string;
  [key: string]: unknown;
}

export interface AnthropicThinkingConfig {
  type: "adaptive" | "between_tools" | "disabled" | "enabled";
  budget_tokens?: number;
  display?: "omitted" | "summarized" | "updates" | "titles";
  block_binding?: { prefix_mismatch_behavior: "error" | "drop_block" };
}

export interface AnthropicOutputConfig {
  effort?: "high" | "low" | "max" | "medium" | "xhigh";
  format?: {
    type: "json_schema";
    schema: Record<string, unknown>;
  };
  task_budget?: {
    type: "tokens";
    total: number;
    remaining?: number;
  };
  [key: string]: unknown;
}

export interface AnthropicFallbackConfig {
  model: string;
  max_tokens?: number;
  thinking?: AnthropicThinkingConfig;
}

interface MappedAnthropicReasoning {
  thinking?: AnthropicThinkingConfig;
  output_config?: AnthropicOutputConfig;
}

const capabilities: ModelCapabilities = {
  streaming: true,
  tools: true,
  structuredOutput: false,
  jsonMode: false,
  toolChoice: true,
  parallelToolCalls: true,
  vision: true,
  files: true,
  audioInput: false,
  audioOutput: false,
  embeddings: false,
  reasoning: true,
  webSearch: true,
  sampling: { topP: true, seed: false, stopSequences: true },
  agentCapabilities: {
    supportTier: "tier-b",
    durableAgent: true,
    toolChoiceNone: true,
    approvalRequests: false,
    hostedWebSearch: true,
    hostedFileSearch: false,
    remoteMcp: false,
    computerUse: false,
    codeExecution: true,
    toolsets: true
  }
};

const normalizeModelId = (modelId: string) => modelId.trim().toLowerCase();
const FAST_MODE_BETA = "fast-mode-2026-02-01";
const TASK_BUDGETS_BETA = "task-budgets-2026-03-13";
const SERVER_SIDE_FALLBACK_LIST_BETA = "server-side-fallback-2026-06-01";
const SERVER_SIDE_FALLBACK_DEFAULT_BETA = "server-side-fallback-2026-07-01";
const MID_CONVERSATION_TOOL_CHANGES_BETA = "mid-conversation-tool-changes-2026-07-01";

const isClaudeOpus45Model = (modelId: string) => /^claude-opus-4-5(?:[-@]|$)/.test(normalizeModelId(modelId));

const isClaudeOpus46Model = (modelId: string) => /^claude-opus-4-6(?:[-@]|$)/.test(normalizeModelId(modelId));

const isClaudeSonnet46Model = (modelId: string) => /^claude-sonnet-4-6(?:[-@]|$)/.test(normalizeModelId(modelId));

const isClaudeSonnet5Model = (modelId: string) => /^claude-sonnet-5(?:[-@]|$)/.test(normalizeModelId(modelId));

const isClaudeOpus5Model = (modelId: string) => /^claude-opus-5(?:[-@]|$)/.test(normalizeModelId(modelId));

const isClaudeOpus47OrLaterModel = (modelId: string) =>
  /^(?:claude-opus-4-(?:7|8|9)|claude-opus-[5-9])(?:[-@]|$)/.test(normalizeModelId(modelId));

const isClaudeOpus48OrLaterModel = (modelId: string) =>
  /^(?:claude-opus-4-(?:8|9)|claude-opus-[5-9])(?:[-@]|$)/.test(normalizeModelId(modelId));

const isClaudeFable5Model = (modelId: string) => /^claude-fable-5(?:[-@]|$)/.test(normalizeModelId(modelId));

const isClaudeMythos5Model = (modelId: string) => /^claude-mythos-5(?:[-@]|$)/.test(normalizeModelId(modelId));

const isClaude52Model = (modelId: string) => /^claude-(?:fable|mythos)-5-2(?:[-@]|$)/.test(normalizeModelId(modelId));

const isClaude51Model = (modelId: string) => /^claude-(?:fable|mythos)-5-1(?:[-@]|$)/.test(normalizeModelId(modelId));

const isClaudeOpus55Model = (modelId: string) => /^claude-opus-5-5(?:[-@]|$)/.test(normalizeModelId(modelId));

const isClaudeSonnet55Model = (modelId: string) => /^claude-sonnet-5-5(?:[-@]|$)/.test(normalizeModelId(modelId));

const isClaudeHaiku55Model = (modelId: string) => /^claude-haiku-5-5(?:[-@]|$)/.test(normalizeModelId(modelId));

const isClaude56Model = (modelId: string) => /^claude-(?:opus|sonnet)-5-6(?:[-@]|$)/.test(normalizeModelId(modelId));

const usesComputerToolset = (modelId: string) =>
  isClaude56Model(modelId) || isClaudeOpus55Model(modelId) || isClaudeSonnet55Model(modelId) ||
  isClaudeHaiku55Model(modelId) || isClaude52Model(modelId);

const supportsBoundThinking = (modelId: string) => isClaude51Model(modelId) || usesComputerToolset(modelId);

const isClaudeMythosClass5Model = (modelId: string) => isClaudeFable5Model(modelId) || isClaudeMythos5Model(modelId);

const requiresAnthropicAdaptiveThinking = (modelId: string) => isClaudeMythosClass5Model(modelId) || isClaudeOpus55Model(modelId) || isClaude56Model(modelId);

const supportsAnthropicModernControls = (modelId: string) =>
  isClaudeOpus47OrLaterModel(modelId) ||
  isClaudeSonnet5Model(modelId) ||
  isClaudeHaiku55Model(modelId) ||
  isClaudeMythosClass5Model(modelId);

const supportsAnthropicFastMode = (modelId: string) =>
  isClaude52Model(modelId) ||
  /^(?:claude-opus-4-(?:7|8)|claude-opus-5)(?:[-@]|$)/.test(normalizeModelId(modelId));

const supportsAnthropicTaskBudgets = (modelId: string) =>
  /^(?:claude-opus-4-(?:7|8)|claude-opus-5)(?:[-@]|$)/.test(normalizeModelId(modelId)) ||
  isClaudeMythosClass5Model(modelId);

const supportsMidConversationSystemMessages = (modelId: string) =>
  isClaudeOpus48OrLaterModel(modelId) ||
  isClaudeSonnet5Model(modelId) ||
  isClaudeHaiku55Model(modelId) ||
  isClaudeMythosClass5Model(modelId);

const anthropicReasoningEfforts = (
  modelId: string
): NonNullable<ModelCapabilities["reasoningEfforts"]> | undefined => {
  if (requiresAnthropicAdaptiveThinking(modelId)) {
    return ["low", "medium", "high", "xhigh", "max"];
  }

  // Haiku 5.5 is adaptive with effort, but has no disabled/between_tools mode.
  if (isClaudeHaiku55Model(modelId)) {
    return ["low", "medium", "high", "xhigh", "max"];
  }

  if (isClaudeOpus47OrLaterModel(modelId) || isClaudeSonnet5Model(modelId)) {
    return ["none", "low", "medium", "high", "xhigh", "max"];
  }

  if (isClaudeOpus46Model(modelId) || isClaudeSonnet46Model(modelId)) {
    return ["none", "low", "medium", "high", "max"];
  }

  if (isClaudeOpus45Model(modelId)) {
    return ["none", "low", "medium", "high"];
  }

  return undefined;
};

const supportsAdaptiveThinking = (modelId: string) =>
  isClaudeOpus46Model(modelId) ||
  isClaudeSonnet46Model(modelId) ||
  isClaudeOpus47OrLaterModel(modelId) ||
  isClaudeSonnet5Model(modelId) ||
  isClaudeHaiku55Model(modelId) ||
  isClaudeMythosClass5Model(modelId);

const supportsAnthropicFiles = (modelId: string) => {
  const normalized = normalizeModelId(modelId);
  return (
    /^claude-3-[5-9](?:[-@]|$)/.test(normalized) ||
    /^claude-(?:opus|sonnet|haiku)-4(?:[-@]|$)/.test(normalized) ||
    /^claude-(?:opus|sonnet|haiku)-5(?:[-@]|$)/.test(normalized) ||
    isClaudeMythosClass5Model(normalized)
  );
};

const supportsAnthropicStructuredOutput = (modelId: string) => {
  const normalized = normalizeModelId(modelId);
  return (
    /^claude-opus-4-(?:1|[5-9])(?:[-@]|$)/.test(normalized) ||
    /^claude-sonnet-4-(?:5|6)(?:[-@]|$)/.test(normalized) ||
    /^claude-haiku-4-5(?:[-@]|$)/.test(normalized) ||
    /^claude-(?:opus|sonnet|haiku)-5(?:[-@]|$)/.test(normalized) ||
    isClaudeMythosClass5Model(normalized)
  );
};

const bedrockClaudeModelId = (modelId: string) => {
  const normalized = normalizeModelId(modelId);
  const arn = normalized.match(/(?:foundation-model|inference-profile)\/([^/]+)$/);
  const raw = arn?.[1] ?? normalized;
  return raw.replace(/^(?:global|us|eu|apac|jp|au|in)\./, "").replace(/^anthropic\./, "");
};

/** Bedrock exposes 2026-10-21 only for Claude 4.7 and later, not for Opus 4.6 and earlier. */
const bedrockAcceptsAnthropicApiVersion20261021 = (modelId: string) => {
  const id = bedrockClaudeModelId(modelId);
  return (
    /^claude-(?:opus|sonnet|haiku)-4-(?:[7-9]|[1-9]\d)(?:[-@]|$)/.test(id) ||
    /^claude-(?:opus|sonnet|haiku)-[5-9](?:[-@.]|$)/.test(id) ||
    /^claude-(?:fable|mythos)(?:-|$)/.test(id)
  );
};

const rejectsAssistantPrefill = (modelId: string) => {
  const normalized = normalizeModelId(modelId);
  return (
    /^(?:claude-opus-4-(?:[6-9])|claude-opus-[5-9])(?:[-@]|$)/.test(normalized) ||
    isClaudeSonnet46Model(normalized) ||
    isClaudeSonnet5Model(normalized) ||
    isClaudeHaiku55Model(normalized) ||
    isClaudeMythosClass5Model(normalized)
  );
};

const modelCapabilities = (modelId: string): ModelCapabilities => ({
  ...capabilities,
  agentCapabilities: {
    ...capabilities.agentCapabilities!,
    computerUse: isClaude56Model(modelId) || isClaudeSonnet55Model(modelId) || isClaudeHaiku55Model(modelId)
  },
  ...(isClaude56Model(modelId) ? { preserveStreamPartOrder: true } : {}),
  structuredOutput: supportsAnthropicStructuredOutput(modelId),
  files: supportsAnthropicFiles(modelId),
  reasoningEfforts: anthropicReasoningEfforts(modelId)
});

/**
 * Messages API 2026-10-21 rejects top_p. Shared capabilities model topP, not temperature or top_k.
 * Stop sequences and every other capability stay on the model profile.
 */
const capabilitiesForAnthropicVersion = (
  modelId: string,
  anthropicVersion: string,
  overrides: Partial<ModelCapabilities>
): ModelCapabilities => {
  const resolved = { ...modelCapabilities(modelId), ...overrides };
  if (anthropicVersion !== ANTHROPIC_API_VERSION_2026_10_21) {
    return resolved;
  }
  return {
    ...resolved,
    sampling: {
      ...resolved.sampling,
      topP: false
    }
  };
};

const isAnthropicFileId = (value: string) => /^file_[a-z0-9]+$/i.test(value);

const isHttpUrl = (value: string) => /^https?:\/\//i.test(value);

const mergeOptionalObjects = <T extends object>(base?: T, override?: T): T | undefined =>
  base || override ? ({ ...(base ?? {}), ...(override ?? {}) } as T) : undefined;

const mergeThinkingConfig = (
  base?: AnthropicThinkingConfig,
  override?: AnthropicThinkingConfig
): AnthropicThinkingConfig | undefined => {
  const merged = mergeOptionalObjects(base, override);
  if (merged && merged.type !== "enabled" && merged.type !== "between_tools") {
    delete merged.budget_tokens;
  }
  return merged;
};

const definedNumber = (value: unknown) => (typeof value === "number" ? value : undefined);

const mapAnthropicUsage = (usage: any): GenerateResult["usage"] | undefined => {
  if (!usage) {
    return undefined;
  }

  // Iterations include compaction billing; top-level counters omit it.
  if (Array.isArray(usage.iterations) && usage.iterations.length) {
    const totals: Record<string, number> = {};
    for (const iteration of usage.iterations) {
      for (const key of ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"]) {
        if (typeof iteration?.[key] === "number") totals[key] = (totals[key] ?? 0) + iteration[key];
      }
    }
    usage = { ...usage, ...totals };
  }
  const uncachedInputTokens = definedNumber(usage.input_tokens);
  const cachedInputTokens = definedNumber(usage.cache_read_input_tokens);
  const cacheWriteTokens = definedNumber(usage.cache_creation_input_tokens);
  const outputTokens = definedNumber(usage.output_tokens);
  const inputTokens =
    uncachedInputTokens === undefined &&
    cachedInputTokens === undefined &&
    cacheWriteTokens === undefined
      ? undefined
      : (uncachedInputTokens ?? 0) + (cachedInputTokens ?? 0) + (cacheWriteTokens ?? 0);

  return {
    inputTokens,
    cachedInputTokens,
    cacheWriteTokens,
    outputTokens,
    reasoningTokens: definedNumber(usage.output_tokens_details?.thinking_tokens),
    totalTokens:
      inputTokens === undefined && outputTokens === undefined
        ? undefined
        : (inputTokens ?? 0) + (outputTokens ?? 0),
    speed: usage.speed
  };
};

const mergeAnthropicUsage = (
  previous: GenerateResult["usage"],
  next: GenerateResult["usage"]
): GenerateResult["usage"] => {
  const merged = {
    ...(previous ?? {}),
    ...Object.fromEntries(Object.entries(next ?? {}).filter(([, value]) => value !== undefined))
  };

  return {
    ...merged,
    totalTokens:
      merged.inputTokens === undefined && merged.outputTokens === undefined
        ? undefined
        : (merged.inputTokens ?? 0) + (merged.outputTokens ?? 0)
  };
};

const parseJson = async (response: Response) => {
  if (!response.ok) {
    const body = await readErrorBodyWithLimit(response);
    throw new ProviderHTTPError(`Anthropic request failed with status ${response.status}.`, response.status, {
      responseBody: body
    });
  }
  return readJsonWithLimit<any>(response, {
    maxBytes: 128 * 1024 * 1024,
    provider: "anthropic",
    endpoint: response.url || undefined
  });
};

const rejectCredentialedRedirects = (fetcher: typeof globalThis.fetch): typeof globalThis.fetch =>
  ((input: RequestInfo | URL, init?: RequestInit) =>
    fetcher(input, {
      ...init,
      redirect: "error"
    })) as typeof globalThis.fetch;

const normalizeAnthropicBaseURL = (
  value: string,
  options: { allowUnsafeEndpoints?: boolean; appendApiVersion?: boolean; label: string }
) => {
  const url = assertTrustedEndpoint(value, {
    label: options.label,
    protocols: ["https"],
    allowUnsafe: options.allowUnsafeEndpoints
  });
  url.pathname = url.pathname.replace(/\/+$/, "");
  if (options.appendApiVersion && !url.pathname.endsWith("/v1")) {
    url.pathname = `${url.pathname}/v1`;
  }
  return url.toString().replace(/\/+$/, "");
};

const credentialBaseURLFromMessagesBaseURL = (messagesBaseURL: string) => {
  const url = new URL(messagesBaseURL);
  url.pathname = url.pathname.replace(/\/v1\/?$/, "").replace(/\/+$/, "");
  return url.toString().replace(/\/+$/, "");
};

interface ResolvedAnthropicAuth {
  headers: Record<string, string>;
  credential: string;
  refreshable: boolean;
  oauthBeta?: string;
  extraHeaders: Record<string, string>;
  messagesBaseURL: string;
}

class AnthropicAuthManager {
  private readonly apiKey: string | AnthropicApiKeyProvider | null;
  private readonly authToken: string | null;
  private readonly credentials: AnthropicAccessTokenProvider | null;
  private readonly config: AnthropicCredentialConfig | null;
  private readonly profile: string | null;
  private readonly workspaceId: string | null;
  private readonly resolverOptions: Parameters<typeof defaultCredentials>[0];
  private readonly baseURLIsExplicit: boolean;
  private readonly defaultMessagesBaseURL: string;
  private readonly allowUnsafeEndpoints?: boolean;
  private credentialResolution?: Promise<void>;
  private tokenCache?: TokenCache;
  private oauthBeta?: string;
  private tokenExtraHeaders: Record<string, string> = {};
  private credentialMessagesBaseURL?: string;

  constructor(
    options: AnthropicProviderOptions,
    settings: {
      credentialBaseURL: string;
      defaultMessagesBaseURL: string;
      baseURLIsExplicit: boolean;
      credentialFetcher: typeof globalThis.fetch;
    }
  ) {
    const credentialSourceCount = [options.profile, options.credentials, options.config].filter(
      (source) => source != null
    ).length;
    if (credentialSourceCount > 1) {
      throw new ConfigurationError('Pass at most one of "profile", "credentials", or "config" to createAnthropic().');
    }

    const hasExplicitAuthentication =
      options.apiKey !== undefined ||
      options.authToken !== undefined ||
      options.credentials !== undefined ||
      options.config !== undefined ||
      options.profile !== undefined;
    this.apiKey = hasExplicitAuthentication
      ? (options.apiKey ?? null)
      : (process.env.ANTHROPIC_API_KEY ?? null);
    this.authToken = hasExplicitAuthentication
      ? (options.authToken ?? null)
      : (process.env.ANTHROPIC_AUTH_TOKEN ?? null);
    this.credentials = options.credentials ?? null;
    this.config = options.config ?? null;
    this.profile = options.profile ?? null;
    this.workspaceId = options.workspaceId === undefined
      ? (process.env.ANTHROPIC_WORKSPACE_ID ?? null)
      : options.workspaceId;
    this.baseURLIsExplicit = settings.baseURLIsExplicit;
    this.defaultMessagesBaseURL = settings.defaultMessagesBaseURL;
    this.allowUnsafeEndpoints = options.allowUnsafeEndpoints;
    this.resolverOptions = {
      baseURL: settings.credentialBaseURL,
      fetch: settings.credentialFetcher,
      userAgent: "@zhivex-ai/anthropic"
    };
  }

  async resolve(): Promise<ResolvedAnthropicAuth> {
    if (this.apiKey != null) {
      const apiKey = await this.resolveApiKey(this.apiKey);
      return {
        headers: { "x-api-key": apiKey },
        credential: apiKey,
        refreshable: false,
        extraHeaders: this.workspaceId ? { "anthropic-workspace-id": this.workspaceId } : {},
        messagesBaseURL: this.defaultMessagesBaseURL
      };
    }

    if (this.authToken != null) {
      const authToken = this.requireNonEmptyCredential(this.authToken, "Anthropic auth token");
      return {
        headers: { Authorization: `Bearer ${authToken}` },
        credential: authToken,
        refreshable: false,
        extraHeaders: {},
        messagesBaseURL: this.defaultMessagesBaseURL
      };
    }

    await this.ensureTokenCredentials();
    const token = this.requireNonEmptyCredential(await this.tokenCache!.getToken(), "Anthropic access token");
    return {
      headers: { Authorization: `Bearer ${token}` },
      credential: token,
      refreshable: true,
      oauthBeta: this.oauthBeta,
      extraHeaders: this.tokenExtraHeaders,
      messagesBaseURL: this.credentialMessagesBaseURL ?? this.defaultMessagesBaseURL
    };
  }

  invalidateToken(): boolean {
    if (!this.tokenCache) {
      return false;
    }
    this.tokenCache.invalidate();
    return true;
  }

  private async resolveApiKey(source: string | AnthropicApiKeyProvider) {
    if (typeof source === "string") {
      return this.requireNonEmptyCredential(source, "Anthropic API key");
    }

    try {
      return this.requireNonEmptyCredential(await source(), "Anthropic API key provider result");
    } catch (error) {
      if (error instanceof ConfigurationError) {
        throw error;
      }
      throw new ConfigurationError("Anthropic API key provider failed.", { cause: error });
    }
  }

  private requireNonEmptyCredential(value: unknown, label: string): string {
    if (typeof value !== "string" || value.length === 0) {
      throw new ConfigurationError(`${label} must be a non-empty string.`);
    }
    return value;
  }

  private async ensureTokenCredentials() {
    if (this.tokenCache) {
      return;
    }
    this.credentialResolution ??= this.resolveTokenCredentials();
    await this.credentialResolution;
  }

  private async resolveTokenCredentials() {
    try {
      const { TokenCache } = await import("@anthropic-ai/sdk/lib/credentials/token-cache");
      const { OAUTH_API_BETA_HEADER } = await import("@anthropic-ai/sdk/lib/credentials/types");
      this.oauthBeta = OAUTH_API_BETA_HEADER;
      if (this.credentials) {
        this.tokenCache = new TokenCache(this.credentials as AccessTokenProvider);
        return;
      }

      const { resolveCredentialsFromConfig, defaultCredentials } =
        await import("@anthropic-ai/sdk/lib/credentials/credential-chain");
      const result = this.config
        ? resolveCredentialsFromConfig(this.config, this.resolverOptions)
        : await defaultCredentials(this.resolverOptions, this.profile ?? undefined);
      if (!result) {
        throw new ConfigurationError(
          "Could not resolve Anthropic credentials. Set apiKey, authToken, credentials, config, or an Anthropic profile/WIF environment."
        );
      }
      this.applyCredentialResult(result);
      this.tokenCache = new TokenCache(result.provider);
    } catch (error) {
      if (error instanceof ConfigurationError) {
        throw error;
      }
      throw new ConfigurationError("Could not resolve Anthropic credentials.", { cause: error });
    }
  }

  private applyCredentialResult(result: CredentialResult) {
    this.tokenExtraHeaders = { ...result.extraHeaders };
    if (!this.baseURLIsExplicit && result.baseURL) {
      this.credentialMessagesBaseURL = normalizeAnthropicBaseURL(result.baseURL, {
        label: "Anthropic profile base_url",
        allowUnsafeEndpoints: this.allowUnsafeEndpoints,
        appendApiVersion: true
      });
    }
  }
}

const mapFilePart = (modelId: string, part: Extract<ModelMessage["parts"][number], { type: "file" }>) => {
  if (!supportsAnthropicFiles(modelId)) {
    throw new UnsupportedFeatureError(`Model "anthropic/${modelId}" does not support file inputs.`);
  }

  if (part.mediaType === "application/pdf") {
    return {
      type: "document",
      source: isAnthropicFileId(part.data)
        ? {
            type: "file",
            file_id: part.data
          }
        : isHttpUrl(part.data)
          ? {
              type: "url",
              url: part.data
            }
          : {
              type: "base64",
              media_type: part.mediaType,
              data: part.data
            },
      ...(part.filename ? { title: part.filename } : {})
    };
  }

  if (part.mediaType === "text/plain") {
    return {
      type: "document",
      source: isAnthropicFileId(part.data)
        ? {
            type: "file",
            file_id: part.data
          }
        : isHttpUrl(part.data)
          ? (() => {
              throw new UnsupportedFeatureError(
                'Provider "anthropic" does not support URL-based "text/plain" document inputs.'
              );
            })()
          : {
              type: "text",
              media_type: part.mediaType,
              data: part.data
            },
      ...(part.filename ? { title: part.filename } : {})
    };
  }

  throw new UnsupportedFeatureError(
    `Provider "anthropic" only supports "application/pdf" and "text/plain" file inputs in the shared file mapping. Received "${part.mediaType}".`
  );
};

// The stream exposes progress immediately. Only complete signed blocks belong in a replay.
const replayThinking = (parts: ModelMessage["parts"]) => {
  const replay: ModelMessage["parts"] = [];
  let thinking: Record<string, JsonValue> | undefined;
  for (const part of parts) {
    const data = part.type === "provider-data" && part.provider === "anthropic" ? part.data : null;
    if (data && typeof data === "object" && !Array.isArray(data)) {
      if (data.type === "thinking") {
        thinking = { ...data };
        replay.push(providerDataPart("anthropic", thinking));
        continue;
      }
      if (thinking && data.type === "thinking_delta" && typeof data.thinking === "string") {
        thinking.thinking = String(thinking.thinking ?? "") + data.thinking;
        continue;
      }
      if (thinking && data.type === "signature_delta" && typeof data.signature === "string") {
        thinking.signature = String(thinking.signature ?? "") + data.signature;
        continue;
      }
      if (data.type === "stop_details" || data.type === "message-thread") continue;
    }
    thinking = undefined;
    replay.push(part);
  }
  return replay;
};

const mapBlockParts = (modelId: string, message: ModelMessage) =>
  (isClaude56Model(modelId) && message.role === "assistant" ? replayThinking(message.parts) : message.parts).map((part) => {
    switch (part.type) {
      case "text":
        return { type: "text", text: part.text };
      case "image": {
        const image = imageInputToDataUrl(part);
        if (/^https?:\/\//i.test(image)) {
          return { type: "image", source: { type: "url", url: image } };
        }
        const comma = image.indexOf(",");
        return {
          type: "image",
          source: {
            type: "base64",
            media_type: image.slice(5, image.indexOf(";")),
            data: image.slice(comma + 1)
          }
        };
      }
      case "file":
        return mapFilePart(modelId, part);
      case "tool-call":
        return {
          type: "tool_use",
          id: part.toolCall.id,
          name: part.toolCall.name,
          input: part.toolCall.input,
          ...(typeof part.toolCall.providerMetadata?.toolset_name === "string" ? { toolset_name: part.toolCall.providerMetadata.toolset_name } : {})
        };
      case "tool-result":
        return {
          type: "tool_result",
          tool_use_id: part.toolResult.toolCallId,
          content: !part.toolResult.isError && typeof part.toolResult.providerMetadata?.toolset_name === "string"
            && (typeof part.toolResult.output === "string" || Array.isArray(part.toolResult.output))
            ? part.toolResult.output : JSON.stringify(part.toolResult.isError ? part.toolResult.error : part.toolResult.output),
          ...(typeof part.toolResult.providerMetadata?.toolset_name === "string" ? { toolset_name: part.toolResult.providerMetadata.toolset_name } : {}),
          is_error: part.toolResult.isError
        };
      case "provider-data":
        if (
          part.provider === "anthropic" &&
          typeof part.data === "object" &&
          part.data !== null &&
          !Array.isArray(part.data)
        ) {
          return part.data;
        }
        return {
          type: "text",
          text: JSON.stringify(part)
        };
      default:
        return {
          type: "text",
          text: JSON.stringify(part)
        };
    }
  });

const textFromSystemMessage = (message: ModelMessage) =>
  message.parts
    .filter((part): part is Extract<ModelMessage["parts"][number], { type: "text" }> => part.type === "text")
    .map((part) => part.text)
    .join("\n");

const contentFromSystemMessage = (modelId: string, message: ModelMessage) =>
  message.parts.every((part) => part.type === "text")
    ? textFromSystemMessage(message)
    : mapBlockParts(modelId, message);

const leadingSystemMessages = (messages: ModelMessage[]) => {
  const firstNonSystemIndex = messages.findIndex((message) => message.role !== "system");
  return messages.slice(0, firstNonSystemIndex === -1 ? messages.length : firstNonSystemIndex);
};

const systemPromptFromMessages = (modelId: string, messages: ModelMessage[]) => {
  const systemMessages = supportsMidConversationSystemMessages(modelId)
    ? leadingSystemMessages(messages)
    : messages.filter((message) => message.role === "system");

  return systemMessages
    .flatMap((message) => message.parts)
    .filter((part): part is Extract<ModelMessage["parts"][number], { type: "text" }> => part.type === "text")
    .map((part) => part.text)
    .join("\n");
};

const mapMessages = (modelId: string, messages: ModelMessage[]) =>
  messages
    .filter((message, index) => {
      if (message.role !== "system") {
        return true;
      }

      if (!supportsMidConversationSystemMessages(modelId)) {
        return false;
      }

      const firstNonSystemIndex = messages.findIndex((candidate) => candidate.role !== "system");
      return firstNonSystemIndex !== -1 && index > firstNonSystemIndex;
    })
    .map((message, index, mappedMessages) => {
      if (message.role === "system") {
        const previousNonSystemMessage = mappedMessages
          .slice(0, index)
          .reverse()
          .find((candidate) => candidate.role !== "system");

        if (previousNonSystemMessage?.role !== "user") {
          throw new ValidationError(
            'Provider "anthropic" only supports mid-conversation system messages immediately after a user turn on Claude Opus 4.8 or later, Claude Sonnet 5, Claude Fable 5, or Claude Mythos 5.'
          );
        }

        return {
          role: "system",
          content: contentFromSystemMessage(modelId, message)
        };
      }

      if (message.role === "tool") {
        return {
          role: "user",
          content: mapBlockParts(modelId, message)
        };
      }

      return {
        role: message.role === "assistant" ? "assistant" : "user",
        content: mapBlockParts(modelId, message)
      };
    });

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Non-empty citations on a user text block, including text nested in search_result. */
const textBlockHasUserCitations = (block: unknown): boolean => {
  if (!isPlainRecord(block)) {
    return false;
  }
  if (block.type === "text" && Array.isArray(block.citations) && block.citations.length > 0) {
    return true;
  }
  if (block.type === "search_result" && Array.isArray(block.content)) {
    return block.content.some(textBlockHasUserCitations);
  }
  return false;
};

const assertAnthropic20261021Messages = (messages: Array<{ role: string; content: unknown }>) => {
  for (const message of messages) {
    if (!Array.isArray(message.content)) {
      continue;
    }
    if (
      message.role === "assistant" &&
      message.content.some((block) => isPlainRecord(block) && block.type === "document")
    ) {
      throw new UnsupportedFeatureError(
        'Provider "anthropic" API version "2026-10-21" rejects a document block placed directly in an assistant message. Send the document in a user message. A document nested inside another block, such as a tool result, is still accepted. To keep direct assistant documents, stay on anthropicVersion "2023-06-01".'
      );
    }
    if (message.role === "user" && message.content.some(textBlockHasUserCitations)) {
      throw new UnsupportedFeatureError(
        'Provider "anthropic" API version "2026-10-21" rejects a non-empty citations array on a text block in a user message, including inside a search_result block. Citations on assistant text and citations.enabled on documents or search results are still accepted. Remove the user-message citations, or keep anthropicVersion at "2023-06-01".'
      );
    }
  }
};

const mapRequestMessages = (modelId: string, messages: ModelMessage[], anthropicVersion: string) => {
  const mapped = mapMessages(modelId, messages);
  if (anthropicVersion === ANTHROPIC_API_VERSION_2026_10_21) {
    assertAnthropic20261021Messages(mapped);
  }
  return mapped;
};

const mapTools = (tools: ModelGenerateInput["tools"]) =>
  tools
    ? Object.values(tools).map((tool) => {
        if (isCallableToolDefinition(tool)) {
          return {
            name: tool.name,
            description: tool.description,
            input_schema: toolInputJsonSchema(tool.schema)
          };
        }

        if (tool.provider && tool.provider !== "anthropic") {
          throw new UnsupportedFeatureError(
            `Provider "anthropic" does not support hosted tools declared for provider "${tool.provider}".`
          );
        }

        if (tool.type === "mcp_toolset") {
          const config = tool.config as AnthropicMcpToolsetConfig | undefined;
          if (!config?.server?.name) {
            throw new UnsupportedFeatureError('Provider "anthropic" requires a named MCP server.');
          }

          return {
            type: "mcp_toolset",
            mcp_server_name: config.server.name,
            ...(config.default_config ? { default_config: config.default_config } : {}),
            ...(config.configs ? { configs: config.configs } : {}),
            ...(config.cache_control ? { cache_control: config.cache_control } : {})
          };
        }

        if (tool.type === "browser_toolset_20260801" || tool.type === "computer_toolset_20260801") {
          const config = tool.config && typeof tool.config === "object" && !Array.isArray(tool.config) ? tool.config : {};
          const { name: _name, type: _type, ...options } = config;
          return { ...options, type: tool.type };
        }
        return {
          type: tool.type,
          name: tool.name,
          ...(tool.config && typeof tool.config === "object" ? tool.config : {})
        };
      })
    : undefined;

const mapMcpServers = (tools: ModelGenerateInput["tools"]) => {
  if (!tools) {
    return undefined;
  }

  const servers = new Map<string, AnthropicMcpServerConfig>();

  for (const tool of Object.values(tools)) {
    if (isCallableToolDefinition(tool)) {
      continue;
    }

    if (tool.provider && tool.provider !== "anthropic") {
      throw new UnsupportedFeatureError(
        `Provider "anthropic" does not support hosted tools declared for provider "${tool.provider}".`
      );
    }

    if (tool.type !== "mcp_toolset") {
      continue;
    }

    const config = tool.config as AnthropicMcpToolsetConfig | undefined;
    if (!config?.server?.name || !config.server.url) {
      throw new UnsupportedFeatureError('Provider "anthropic" requires MCP toolsets to declare "server.name" and "server.url".');
    }

    const normalizedServer = {
      type: config.server.type ?? "url",
      url: config.server.url,
      name: config.server.name,
      ...(config.server.authorization_token ? { authorization_token: config.server.authorization_token } : {})
    } satisfies AnthropicMcpServerConfig;

    const existing = servers.get(normalizedServer.name);
    if (existing && JSON.stringify(existing) !== JSON.stringify(normalizedServer)) {
      throw new UnsupportedFeatureError(`Provider "anthropic" received conflicting MCP server definitions for "${normalizedServer.name}".`);
    }

    servers.set(normalizedServer.name, normalizedServer);
  }

  return servers.size ? Array.from(servers.values()) : undefined;
};

const mapToolChoice = (toolChoice: ModelGenerateInput["toolChoice"]) => {
  if (!toolChoice || toolChoice === "auto") {
    return undefined;
  }

  if (toolChoice === "none") {
    return {
      type: "none"
    };
  }

  if (toolChoice === "required") {
    return {
      type: "any"
    };
  }

  return {
    type: "tool",
    name: toolChoice.toolName
  };
};

const mapReasoning = (modelId: string, input: ModelGenerateInput): MappedAnthropicReasoning | undefined => {
  if (!input.reasoning) {
    return undefined;
  }

  const { effort, budgetTokens } = input.reasoning;

  if (effort === "minimal") {
    throw new UnsupportedFeatureError('Provider "anthropic" does not support "reasoning.effort=minimal".');
  }

  if (effort === "none") {
    if (budgetTokens !== undefined) {
      throw new ValidationError(
        'Provider "anthropic" cannot combine "reasoning.effort=none" with "reasoning.budgetTokens".'
      );
    }

    if (isClaude56Model(modelId)) {
      throw new UnsupportedFeatureError('Claude 5.6 requires adaptive thinking. Use effort "low" instead of "none".');
    }
    if (requiresAnthropicAdaptiveThinking(modelId)) {
      throw new UnsupportedFeatureError(
        'Provider "anthropic" does not support disabling thinking for Claude Fable 5, Claude Mythos 5, or Claude Opus 5.5.'
      );
    }

    if (isClaudeHaiku55Model(modelId)) {
      throw new UnsupportedFeatureError(
        'Provider "anthropic" does not support reasoning.effort="none" for Claude Haiku 5.5; use a lower adaptive effort such as "low".'
      );
    }

    return supportsAdaptiveThinking(modelId)
      ? {
          thinking: {
            // Sonnet 5.5 has no fully disabled mode; this omits up-front thinking.
            type: isClaudeSonnet55Model(modelId) ? "between_tools" : "disabled"
          } satisfies AnthropicThinkingConfig
        }
      : undefined;
  }

  const supportedEfforts = anthropicReasoningEfforts(modelId);
  if (effort !== undefined && !supportedEfforts?.includes(effort)) {
    throw new UnsupportedFeatureError(
      `Provider "anthropic" does not support "reasoning.effort=${effort}" for model "${modelId}".`
    );
  }

  if (budgetTokens !== undefined && supportsAnthropicModernControls(modelId)) {
    throw new UnsupportedFeatureError(
      'Provider "anthropic" does not support "reasoning.budgetTokens" for Claude Opus 4.7 or later, Claude Sonnet 5, Claude Fable 5, or Claude Mythos 5; use "reasoning.effort" instead.'
    );
  }

  const thinking =
    budgetTokens !== undefined
      ? ({
          type: "enabled",
          budget_tokens: budgetTokens
        } satisfies AnthropicThinkingConfig)
      : supportsAdaptiveThinking(modelId) && effort !== undefined && !requiresAnthropicAdaptiveThinking(modelId)
        ? ({
            type: "adaptive"
          } satisfies AnthropicThinkingConfig)
        : undefined;

  return {
    ...(thinking ? { thinking } : {}),
    ...(effort !== undefined
      ? {
          output_config: {
            effort
          } satisfies AnthropicOutputConfig
        }
      : {})
  };
};

const anthropicFinishReason = (reason: string | undefined) =>
  reason === "schema_enforcement_failed" ? "error" : normalizeFinishReason(reason);

const parseAssistantMessage = (json: any, allowToolCalls: boolean): ModelMessage => ({
  role: "assistant",
  parts:
    json.content?.filter((block: any) => allowToolCalls || block.type !== "tool_use").map((block: any) => {
      if (block.type === "text") {
        return { type: "text", text: block.text } as const;
      }

      if (block.type === "tool_use") {
        return {
          type: "tool-call" as const,
          toolCall: {
            id: block.id,
            name: block.name,
            input: block.input,
            ...(typeof block.toolset_name === "string" ? { providerMetadata: { toolset_name: block.toolset_name } } : {})
          }
        };
      }

      if (typeof block?.type === "string") {
        return providerDataPart("anthropic", block as JsonValue);
      }

      return { type: "text", text: JSON.stringify(block) } as const;
    }) ?? []
});

const assertAnthropicRequestCompatibility = (
  modelId: string,
  input: ModelGenerateInput,
  thinking: AnthropicThinkingConfig | undefined,
  outputConfig: AnthropicOutputConfig | undefined,
  providerOptions: AnthropicLanguageModelOptions,
  betas: string[],
  midConversationToolChanges: boolean,
  anthropicVersion: string
) => {
  if (supportsAnthropicModernControls(modelId) && thinking?.type === "enabled") {
    throw new UnsupportedFeatureError(
      'Provider "anthropic" does not support manual "thinking.enabled + budget_tokens" for Claude Opus 4.7 or later, Claude Sonnet 5, Claude Fable 5, or Claude Mythos 5; use adaptive thinking and "output_config.effort" instead.'
    );
  }

  if (requiresAnthropicAdaptiveThinking(modelId) && thinking?.type === "disabled") {
    throw new UnsupportedFeatureError(
      'Provider "anthropic" does not support "thinking.disabled" for Claude Fable 5, Claude Mythos 5, or Claude Opus 5.5; omit "thinking" or use "thinking.display" with adaptive thinking.'
    );
  }

  if (isClaudeSonnet55Model(modelId) && thinking?.type === "disabled") {
    throw new UnsupportedFeatureError('Claude Sonnet 5.5 requires thinking.type="between_tools" instead of "disabled".');
  }

  if (isClaudeHaiku55Model(modelId) && thinking?.type === "disabled") {
    throw new UnsupportedFeatureError(
      'Claude Haiku 5.5 does not support thinking.type="disabled"; use adaptive thinking with output_config.effort.'
    );
  }

  if (thinking?.type === "between_tools") {
    if (!isClaudeSonnet55Model(modelId)) {
      throw new UnsupportedFeatureError('Thinking type "between_tools" requires Claude Sonnet 5.5.');
    }
    if (Object.entries(thinking).some(([key, value]) => key !== "type" && value !== undefined)) {
      throw new ValidationError('Thinking type "between_tools" takes no display, budget_tokens, block_binding, or other fields.');
    }
    if (outputConfig?.effort === "xhigh" || outputConfig?.effort === "max") {
      throw new ValidationError('Thinking type "between_tools" supports only low, medium, or high effort.');
    }
  }

  if (thinking?.type === "disabled" && thinking.display !== undefined) {
    throw new ValidationError(
      'Provider "anthropic" cannot combine "thinking.disabled" with "thinking.display".'
    );
  }

  if (thinking?.display === "updates" && !supportsBoundThinking(modelId)) {
    throw new UnsupportedFeatureError('Thinking display "updates" requires Claude Fable/Mythos 5.1/5.2, Opus/Sonnet 5.5 or 5.6, or Haiku 5.5.');
  }
  if (thinking?.block_binding && !supportsBoundThinking(modelId)) {
    throw new UnsupportedFeatureError("Thinking block binding controls require Claude Fable/Mythos 5.1/5.2, Opus/Sonnet 5.5 or 5.6, or Haiku 5.5.");
  }
  const effort = outputConfig?.effort;
  const supportedEfforts = anthropicReasoningEfforts(modelId);
  if (effort !== undefined && !supportedEfforts?.includes(effort)) {
    throw new UnsupportedFeatureError(
      `Provider "anthropic" does not support "output_config.effort=${effort}" for model "${modelId}".`
    );
  }

  if (isClaudeOpus5Model(modelId) && thinking?.type === "disabled" && (effort === "xhigh" || effort === "max")) {
    throw new ValidationError(
      `Provider "anthropic" cannot combine "thinking.disabled" with "output_config.effort=${effort}" for Claude Opus 5.`
    );
  }

  if (anthropicVersion === ANTHROPIC_API_VERSION_2026_10_21) {
    const removed = samplingParametersRemovedByApiVersion(input, providerOptions);
    if (removed.length > 0) {
      throw new UnsupportedFeatureError(
        `Provider "anthropic" API version "2026-10-21" rejects ${removed.join(", ")} on every model, including default values such as temperature=1 and top_p>=0.99. Omit temperature, top_p, and top_k, or keep anthropicVersion at "2023-06-01".`
      );
    }
  }

  if (
    (thinking?.type === "enabled" || thinking?.type === "adaptive") &&
    input.temperature !== undefined &&
    input.temperature !== 1
  ) {
    throw new UnsupportedFeatureError(
      'Provider "anthropic" only supports the default "temperature=1" when thinking is enabled or adaptive.'
    );
  }

  if (supportsAnthropicModernControls(modelId)) {
    if (input.temperature !== undefined && input.temperature !== 1) {
      throw new UnsupportedFeatureError(
        'Provider "anthropic" only supports the default "temperature=1" for Claude Opus 4.7 or later, Claude Sonnet 5, Claude Fable 5, or Claude Mythos 5.'
      );
    }

    if (
      (providerOptions.top_p !== undefined &&
        (!Number.isFinite(providerOptions.top_p) ||
          providerOptions.top_p < 0.99 ||
          providerOptions.top_p > 1)) ||
      providerOptions.top_k !== undefined
    ) {
      throw new UnsupportedFeatureError(
        'Provider "anthropic" only supports default sampling controls (top_p >= 0.99 and no top_k) for Claude Opus 4.7 or later, Claude Sonnet 5, Claude Fable 5, or Claude Mythos 5.'
      );
    }
  }

  if (
    rejectsAssistantPrefill(modelId) &&
    providerOptions.compaction === undefined &&
    input.messages.at(-1)?.role === "assistant"
  ) {
    throw new UnsupportedFeatureError(
      `Provider "anthropic" does not support assistant prefill for model "${modelId}".`
    );
  }

  if (providerOptions.speed === "fast" && !supportsAnthropicFastMode(modelId)) {
    throw new UnsupportedFeatureError(
      `Provider "anthropic" does not support fast mode for model "${modelId}".`
    );
  }

  const taskBudget = outputConfig?.task_budget;
  if (taskBudget) {
    if (!supportsAnthropicTaskBudgets(modelId)) {
      throw new UnsupportedFeatureError(
        `Provider "anthropic" does not support task budgets for model "${modelId}".`
      );
    }
    if (taskBudget.type !== "tokens" || !Number.isInteger(taskBudget.total) || taskBudget.total < 20_000) {
      throw new ValidationError(
        'Provider "anthropic" requires "output_config.task_budget.total" to be an integer of at least 20000 tokens.'
      );
    }
    if (
      taskBudget.remaining !== undefined &&
      (!Number.isInteger(taskBudget.remaining) ||
        taskBudget.remaining < 0 ||
        taskBudget.remaining > taskBudget.total)
    ) {
      throw new ValidationError(
        'Provider "anthropic" requires "output_config.task_budget.remaining" to be an integer between 0 and total.'
      );
    }
  }

  const fallbacks = providerOptions.fallbacks;
  if (fallbacks === "default" && !isClaudeOpus5Model(modelId) && !isClaudeSonnet55Model(modelId) && !isClaude56Model(modelId)) {
    throw new UnsupportedFeatureError(
      'Provider "anthropic" only supports managed "fallbacks=default" for Claude Opus 5 or Sonnet 5.5/5.6.'
    );
  }

  if (Array.isArray(fallbacks)) {
    if (fallbacks.length === 0 || fallbacks.length > 3) {
      throw new ValidationError(
        'Provider "anthropic" requires between one and three server-side fallback models.'
      );
    }

    const fallbackIds = fallbacks.map((fallback) =>
      typeof fallback.model === "string" ? normalizeModelId(fallback.model) : ""
    );
    if (
      fallbackIds.some((fallbackId) => !fallbackId || fallbackId === normalizeModelId(modelId)) ||
      new Set(fallbackIds).size !== fallbackIds.length
    ) {
      throw new ValidationError(
        'Provider "anthropic" requires fallback models to be non-empty, unique, and different from the primary model.'
      );
    }

    if (fallbacks.some((fallback) => fallback.max_tokens !== undefined && (!Number.isInteger(fallback.max_tokens) || fallback.max_tokens <= 0))) {
      throw new ValidationError(
        'Provider "anthropic" requires fallback "max_tokens" values to be positive integers.'
      );
    }
  }

  if (midConversationToolChanges && !isClaudeOpus5Model(modelId) && !isClaude56Model(modelId) && !isClaude52Model(modelId)) {
    throw new UnsupportedFeatureError(
      'Provider "anthropic" only supports mid-conversation tool changes for Claude Opus 5, Sonnet 5.6 and Fable/Mythos 5.2.'
    );
  }

  if (
    betas.some(
      (beta) =>
        typeof beta !== "string" ||
        !/^[a-z0-9][a-z0-9-]*$/.test(beta)
    )
  ) {
    throw new ValidationError(
      'Provider "anthropic" beta feature names must contain only lowercase letters, numbers, and hyphens.'
    );
  }
};

interface PreparedAnthropicRequest {
  providerOptions: AnthropicLanguageModelOptions;
  thinking?: AnthropicThinkingConfig;
  outputConfig?: AnthropicOutputConfig;
  extraBetas: string[];
  userProfileId?: string;
}

/** Header-safe profile token. The API still rejects malformed or foreign IDs. */
const readAnthropicUserProfileId = (value: unknown): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length === 0 || value.length > 1024 || /[^\x21-\x7e]/.test(value)) {
    throw new ValidationError(
      'Provider "anthropic" userProfileId must be a single-line profile ID sent as the anthropic-user-profile-id header.'
    );
  }
  return value;
};

const prepareAnthropicRequest = (
  modelId: string,
  input: ModelGenerateInput,
  provider = "anthropic",
  anthropicVersion = ANTHROPIC_API_VERSION_2023_06_01,
  streaming = false
): PreparedAnthropicRequest => {
  const providerOptions = { ...(input.providerOptions ?? {}) } as AnthropicLanguageModelOptions;
  if (providerOptions.thinking?.display === "titles" && !streaming) {
    throw new UnsupportedFeatureError('Thinking display "titles" requires streaming.');
  }
  if (isClaude56Model(modelId)) {
    if (providerOptions.thinking && (providerOptions.thinking.type !== "adaptive" || providerOptions.thinking.budget_tokens !== undefined)) {
      throw new UnsupportedFeatureError("Claude 5.6 requires adaptive thinking without budget_tokens.");
    }
    if (providerOptions.speed === "fast" && (provider !== "vertex" || !isClaudeOpus5Model(modelId))) {
      throw new UnsupportedFeatureError("Claude 5.6 fast mode requires Opus 5.6 on Google Cloud.");
    }
  }
  if (provider === "bedrock" && isClaude52Model(modelId) && providerOptions.speed === "fast") {
    throw new UnsupportedFeatureError("Claude Fable/Mythos 5.2 fast mode is not supported on Bedrock.");
  }
  if (
    supportsBoundThinking(modelId) &&
    !isClaudeHaiku55Model(modelId) &&
    (
      input.toolChoice === "required" || typeof input.toolChoice === "object" ||
      providerOptions.tool_choice?.type === "any" || providerOptions.tool_choice?.type === "tool"
    )
  ) {
    throw new UnsupportedFeatureError(`Provider "anthropic" model "${modelId}" supports only automatic or disabled tool choice.`);
  }
  if (usesComputerToolset(modelId)) {
    for (const tool of mapTools(input.tools) ?? []) {
      if (!("type" in tool)) continue;
      if ((provider !== "bedrock" && tool.type === "computer_20251124") ||
          (isClaude56Model(modelId) && (tool.type === "computer_20251124" || tool.type === "computer_20250124"))) {
        throw new UnsupportedFeatureError(`Model "${modelId}" requires computer_toolset_20260801 instead of ${tool.type} on this host.`);
      }
      if ((isClaudeSonnet55Model(modelId) || isClaudeHaiku55Model(modelId)) && tool.type === "computer_20250124") {
        throw new UnsupportedFeatureError(
          `${isClaudeHaiku55Model(modelId) ? "Claude Haiku 5.5" : "Claude Sonnet 5.5"} does not support computer_20250124.`
        );
      }
      if (isClaude56Model(modelId) && tool.type === "advisor_20260301") {
        const advisor = "model" in tool && typeof tool.model === "string" ? normalizeModelId(tool.model) : "";
        const valid = /^claude-(?:opus-5(?:-[56])?|(?:fable|mythos)-5(?:-[12])?)(?:[-@]\d{8})?$/.test(advisor)
          || (isClaudeSonnet5Model(modelId) && /^claude-sonnet-5-6(?:[-@]|$)/.test(advisor));
        if (!valid) throw new UnsupportedFeatureError(`Unsupported advisor model for "${modelId}".`);
      }
      if (isClaude52Model(modelId) && tool.type === "advisor_20260301" &&
          !("model" in tool && typeof tool.model === "string" && isClaude52Model(tool.model))) {
        throw new UnsupportedFeatureError("Claude Fable/Mythos 5.2 requires a Fable 5.2 or Mythos 5.2 advisor.");
      }
      if (isClaudeSonnet55Model(modelId) && tool.type === "advisor_20260301" &&
          !("model" in tool && typeof tool.model === "string" &&
            /^(?:claude-(?:opus|fable|mythos)-5|claude-sonnet-5-5)(?:[-@]|$)/.test(normalizeModelId(tool.model)))) {
        throw new UnsupportedFeatureError('Claude Sonnet 5.5 requires an Opus 5/5.5, Fable 5/5.1, Mythos 5/5.1, or Sonnet 5.5 advisor.');
      }
    }
  }
  const signedBlocks = input.messages.filter((message) => message.role !== "system").flatMap((message, messageIndex) =>
    message.parts.flatMap((part, partIndex) => part.type === "provider-data" && part.provider === "anthropic" &&
      part.data && typeof part.data === "object" && !Array.isArray(part.data) && part.data.type === "compaction" && "signature" in part.data
      ? [{ messageIndex, partIndex }] : [])
  );
  if (signedBlocks.length > 1 || signedBlocks.some((block) => block.messageIndex !== 0 || block.partIndex !== 0)) {
    throw new ValidationError("A signed compaction block must be the first block of the first non-system message, exactly once.");
  }
  if (providerOptions.compaction !== undefined) {
    const compact = providerOptions.compaction;
    if (!compact || compact.type !== "summarize" || (compact.instructions !== undefined &&
      (typeof compact.instructions !== "string" || !compact.instructions.trim() || compact.instructions.length > 16384))) {
      throw new ValidationError("compaction requires type=summarize and optional non-blank instructions of at most 16384 characters.");
    }
    if (providerOptions.context_management !== undefined || providerOptions.stop_sequences !== undefined ||
      providerOptions.output_config?.format || input.structuredOutput || input.toolChoice === "required" ||
      typeof input.toolChoice === "object" || ["any", "tool"].includes(providerOptions.tool_choice?.type ?? "")) {
      throw new UnsupportedFeatureError("On-demand compaction cannot combine context_management, stop sequences, structured output, or forced tools.");
    }
  }
  const thread = providerOptions.thread;
  if (thread !== undefined) {
    if (provider !== "anthropic") throw new UnsupportedFeatureError("Message threads are verified only on the Anthropic host.");
    if (!thread || !["create", "continue"].includes(thread.type) ||
      Object.keys(thread).some(key => !["type", ...(thread.type === "continue" ? ["previous_message_id"] : [])].includes(key))) {
      throw new ValidationError("Invalid Anthropic message thread configuration.");
    }
    if (thread.type === "continue") {
      anthropicThreadContinue(thread.previous_message_id);
      if (input.messages.some(message => message.role === "system") || input.tools !== undefined || providerOptions.system !== undefined || providerOptions.tools !== undefined) {
        throw new ValidationError("Thread continuation accepts only new messages; omit system and tools inherited from the create request.");
      }
    }
  }
  const rawThinking = providerOptions.thinking;
  const rawOutputConfig = providerOptions.output_config;
  if (providerOptions.betas !== undefined && !Array.isArray(providerOptions.betas)) {
    throw new ValidationError('Provider "anthropic" requires "betas" to be an array of beta feature names.');
  }
  const betas = providerOptions.betas ?? [];
  const midConversationToolChanges = providerOptions.midConversationToolChanges === true;
  const userProfileId = readAnthropicUserProfileId(providerOptions.userProfileId);
  if (
    provider === "bedrock" &&
    anthropicVersion === ANTHROPIC_API_VERSION_2026_10_21 &&
    !bedrockAcceptsAnthropicApiVersion20261021(modelId)
  ) {
    throw new UnsupportedFeatureError(
      `Amazon Bedrock accepts API version "2026-10-21" only for Claude 4.7 and later. Model "${modelId}" must keep anthropicVersion "2023-06-01". InvokeModel and Converse requests that set anthropic_version to "bedrock-2023-05-31" are a different contract and are not this header.`
    );
  }
  delete providerOptions.thinking;
  delete providerOptions.output_config;
  delete providerOptions.betas;
  delete providerOptions.midConversationToolChanges;
  delete providerOptions.userProfileId;

  const reasoning = mapReasoning(modelId, input);
  const thinking =
    input.reasoning?.effort === "none"
      ? mergeThinkingConfig(rawThinking, reasoning?.thinking)
      : mergeThinkingConfig(reasoning?.thinking, rawThinking);
  const outputConfig = mergeOptionalObjects(
    mergeOptionalObjects(rawOutputConfig, reasoning?.output_config),
    input.structuredOutput?.mode === "native"
      ? {
          format: {
            type: "json_schema",
            schema: toolInputJsonSchema(input.structuredOutput.schema)
          }
        }
      : undefined
  );

  assertAnthropicRequestCompatibility(
    modelId,
    input,
    thinking,
    outputConfig,
    providerOptions,
    betas,
    midConversationToolChanges,
    anthropicVersion
  );

  const extraBetas = [
    ...betas,
    ...(thread ? ["message-threads-2026-08-12"] : []),
    ...(providerOptions.compaction || signedBlocks.length ? ["compact-2026-09-04"] : []),
    ...(thinking?.display === "titles" ? ["thinking-display-titles-2026-12-01"] : []),
    ...(thinking?.display === "updates" ? ["thinking-display-updates-2026-08-18"] : []),
    ...(thinking?.block_binding ? ["thinking-binding-controls-2026-08-01"] : []),
    ...(providerOptions.speed === "fast" && !isClaude52Model(modelId) && !isClaude56Model(modelId) ? [FAST_MODE_BETA] : []),
    ...(outputConfig?.task_budget ? [TASK_BUDGETS_BETA] : []),
    ...(providerOptions.fallbacks === "default"
      ? [SERVER_SIDE_FALLBACK_DEFAULT_BETA]
      : Array.isArray(providerOptions.fallbacks)
        ? [SERVER_SIDE_FALLBACK_LIST_BETA]
        : []),
    ...(midConversationToolChanges ? [MID_CONVERSATION_TOOL_CHANGES_BETA] : [])
  ];

  return {
    providerOptions,
    thinking,
    outputConfig,
    extraBetas,
    ...(userProfileId ? { userProfileId } : {})
  };
};

/** Transport hook for hosts serving the Anthropic Messages protocol.
 * The host owns authentication, endpoint routing, and beta availability.
 * When `userProfileId` is set, forward it as the `anthropic-user-profile-id` header.
 */
export interface AnthropicMessagesTransport {
  send(
    body: string,
    signal: AbortSignal,
    withMcpToolset: boolean,
    withFilesApi: boolean,
    betas: string[],
    userProfileId?: string
  ): Promise<Response>;
}

class DirectAnthropicMessagesTransport implements AnthropicMessagesTransport {
  constructor(
    private readonly auth: AnthropicAuthManager,
    private readonly anthropicVersion: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  private headers(
    auth: ResolvedAnthropicAuth,
    withMcpToolset: boolean,
    withFilesApi: boolean,
    extraBetas: string[] = [],
    userProfileId?: string
  ) {
    const betas = new Set([
      ...(withMcpToolset ? ["mcp-client-2025-11-20"] : []),
      ...(withFilesApi ? ["files-api-2025-04-14"] : []),
      ...(auth.oauthBeta ? [auth.oauthBeta] : []),
      ...extraBetas
    ]);

    return {
      ...auth.extraHeaders,
      "content-type": "application/json",
      ...auth.headers,
      "anthropic-version": this.anthropicVersion,
      ...(betas.size ? { "anthropic-beta": Array.from(betas).join(",") } : {}),
      ...(userProfileId ? { "anthropic-user-profile-id": userProfileId } : {})
    };
  }

  async send(
    body: string,
    signal: AbortSignal,
    withMcpToolset: boolean,
    withFilesApi: boolean,
    extraBetas: string[],
    userProfileId?: string
  ) {
    const send = async (auth: ResolvedAnthropicAuth) =>
      this.fetcher(`${auth.messagesBaseURL}/messages`, {
        method: "POST",
        headers: this.headers(auth, withMcpToolset, withFilesApi, extraBetas, userProfileId),
        signal,
        body
      });

    const auth = await this.auth.resolve();
    const response = await send(auth);
    if (response.status !== 401 || !auth.refreshable || !this.auth.invalidateToken()) {
      return response;
    }

    const refreshedAuth = await this.auth.resolve();
    if (refreshedAuth.credential === auth.credential) {
      return response;
    }
    if (response.body) {
      await response.body.cancel().catch(() => undefined);
    }
    return send(refreshedAuth);
  }
}

class AnthropicLanguageModel implements LanguageModel<AnthropicLanguageModelOptions> {
  readonly capabilities: ModelCapabilities;
  private readonly profileId: string;

  constructor(
    readonly modelId: string,
    private readonly transport: AnthropicMessagesTransport,
    readonly provider = "anthropic",
    overrides: Partial<ModelCapabilities> = {},
    private readonly anthropicVersion = ANTHROPIC_API_VERSION_2023_06_01
  ) {
    const hostModel = provider === "bedrock" ? bedrockClaudeModelId(modelId) : modelId;
    this.profileId = isClaude56Model(hostModel) ? hostModel : modelId;
    this.capabilities = capabilitiesForAnthropicVersion(this.profileId, anthropicVersion, overrides);
  }

  async generate(input: ModelGenerateInput): Promise<GenerateResult> {
    const { signal, cleanup } = withTimeoutSignal(input);

    try {
      const mcpServers = mapMcpServers(input.tools);
      const { providerOptions, thinking, outputConfig, extraBetas, userProfileId } = prepareAnthropicRequest(this.profileId, input, this.provider, this.anthropicVersion);
      const usesFilesApi = input.messages.some((message) =>
        message.parts.some((part) => part.type === "file" && isAnthropicFileId(part.data))
      );
      const body = JSON.stringify({
        ...providerOptions,
        model: this.modelId,
        system: providerOptions.thread?.type === "continue" ? undefined : systemPromptFromMessages(this.profileId, input.messages),
        messages: mapRequestMessages(this.profileId, input.messages, this.anthropicVersion),
        ...(mcpServers ? { mcp_servers: mcpServers } : {}),
        tools: mapTools(input.tools),
        tool_choice: mapToolChoice(input.toolChoice),
        temperature: input.temperature,
        ...anthropicSampling(input),
        max_tokens: input.maxTokens ?? 1024,
        ...(outputConfig ? { output_config: outputConfig } : {}),
        ...(thinking ? { thinking } : {})
      });
      const response = await withResponseRetry(
        () => this.transport.send(body, signal, Boolean(mcpServers?.length), usesFilesApi, extraBetas, userProfileId),
        { ...input, abortSignal: signal },
        "Anthropic"
      );

      const json = await parseJson(response);
      const claude56 = isClaude56Model(this.profileId);
      const assistantMessage = parseAssistantMessage(json, !claude56 || json.stop_reason === "tool_use");
      // Server tools may precede the final JSON with commentary. Keep it for replay only.
      if (claude56 && outputConfig?.format) {
        const lastText = assistantMessage.parts.map(part => part.type).lastIndexOf("text");
        assistantMessage.parts = assistantMessage.parts.map((part, index) => part.type === "text" && index !== lastText
          ? providerDataPart("anthropic", { type: "text", text: part.text })
          : part);
      }
      const text = assistantMessage.parts.filter((part) => part.type === "text").map((part) => part.text);

      return {
        messages: [assistantMessage],
        text: text.join(""),
        finishReason: anthropicFinishReason(json.stop_reason),
        providerFinishReason: json.stop_reason,
        usage: mapAnthropicUsage(json.usage),
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }

  async stream(input: ModelGenerateInput): Promise<AsyncIterable<StreamEvent>> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const mcpServers = mapMcpServers(input.tools);
      const { providerOptions, thinking, outputConfig, extraBetas, userProfileId } = prepareAnthropicRequest(this.profileId, input, this.provider, this.anthropicVersion, true);
      const usesFilesApi = input.messages.some((message) =>
        message.parts.some((part) => part.type === "file" && isAnthropicFileId(part.data))
      );
      const body = JSON.stringify({
        ...providerOptions,
        model: this.modelId,
        system: providerOptions.thread?.type === "continue" ? undefined : systemPromptFromMessages(this.profileId, input.messages),
        messages: mapRequestMessages(this.profileId, input.messages, this.anthropicVersion),
        ...(mcpServers ? { mcp_servers: mcpServers } : {}),
        tools: mapTools(input.tools),
        tool_choice: mapToolChoice(input.toolChoice),
        temperature: input.temperature,
        ...anthropicSampling(input),
        max_tokens: input.maxTokens ?? 1024,
        stream: true,
        ...(outputConfig ? { output_config: outputConfig } : {}),
        ...(thinking ? { thinking } : {})
      });
      const response = await withResponseRetry(
        () => this.transport.send(body, signal, Boolean(mcpServers?.length), usesFilesApi, extraBetas, userProfileId),
        { ...input, abortSignal: signal },
        "Anthropic"
      );

      const claude56 = isClaude56Model(this.profileId);
      const serverToolOutput = claude56 && outputConfig?.format &&
        Object.values(input.tools ?? {}).some(tool => !isCallableToolDefinition(tool));
      return (async function* () {
        try {
          const toolBuffers = new Map<number, { id: string; name: string; input: string; toolsetName?: string }>();
          // On 5.6 an early stop can leave a strict call incomplete or invalidate the whole batch.
          // Keep everything following a deferred call in wire order, including later thinking blocks.
          const pending: (StreamEvent | number)[] = [];
          const closedTools = new Set<number>();
          function* emit(event: StreamEvent) {
            if (pending.length) pending.push(event);
            else yield event;
          }
          let structuredText = "";
          let finished = false;
          const toolEvent = (index: number): StreamEvent => {
            const current = toolBuffers.get(index)!;
            return {
              type: "tool-call",
              toolCall: {
                id: current.id,
                name: current.name,
                input: JSON.parse(current.input || "{}"),
                ...(current.toolsetName ? { providerMetadata: { toolset_name: current.toolsetName } } : {})
              }
            };
          };
          let stopReason: string | undefined;
          let usage: GenerateResult["usage"];

          for await (const event of streamSSE(response)) {
            const json = JSON.parse(event.data);

            if (event.event === "message_start") {
              if (providerOptions.thread && typeof json.message?.id === "string") {
                yield { type: "provider-data", provider: "anthropic", data: { type: "message-thread", messageId: json.message.id } } satisfies StreamEvent;
              }
              const nextUsage = mapAnthropicUsage(json.message?.usage ?? json.usage);
              if (nextUsage) {
                usage = mergeAnthropicUsage(usage, nextUsage);
              }
            }
            if (event.event === "content_block_delta" && json.delta?.type === "text_delta") {
              if (serverToolOutput) structuredText += json.delta.text;
              else yield* emit({ type: "text-delta", textDelta: json.delta.text });
            }

            // In native JSON mode with server tools only the final text block is the object.
            if (event.event === "content_block_start" && structuredText) {
              yield* emit({ type: "provider-data", provider: "anthropic", data: { type: "text", text: structuredText } });
              structuredText = "";
            }
            if (event.event === "content_block_start" && json.content_block?.type === "tool_use") {
              if (claude56) pending.push(json.index);
              toolBuffers.set(json.index, {
                id: json.content_block.id,
                name: json.content_block.name,
                toolsetName: typeof json.content_block.toolset_name === "string" ? json.content_block.toolset_name : undefined,
                input: ""
              });
            }

            if (
              event.event === "content_block_start" &&
              typeof json.content_block?.type === "string" &&
              json.content_block.type !== "text" &&
              json.content_block.type !== "tool_use"
            ) {
              yield* emit({ type: "provider-data", provider: "anthropic", data: json.content_block as JsonValue });
            }

            if (
              event.event === "content_block_delta" &&
              typeof json.delta?.type === "string" &&
              json.delta.type !== "text_delta" &&
              json.delta.type !== "input_json_delta"
            ) {
              yield* emit({ type: "provider-data", provider: "anthropic", data: json.delta as JsonValue });
            }

            if (event.event === "content_block_delta" && json.delta?.type === "input_json_delta") {
              const current = toolBuffers.get(json.index);
              if (current) {
                current.input += json.delta.partial_json;
              }
            }

            if (event.event === "message_delta") {
              stopReason = json.delta?.stop_reason ?? stopReason;
              const nextUsage = mapAnthropicUsage(json.usage);
              if (nextUsage) {
                usage = mergeAnthropicUsage(usage, nextUsage);
              }

              if (json.delta?.stop_details) {
                yield* emit({
                  type: "provider-data", provider: "anthropic",
                  data: { type: "stop_details", stop_details: json.delta.stop_details } as JsonValue
                });
              }
            }

            if (event.event === "content_block_stop" && toolBuffers.has(json.index)) {
              if (claude56) closedTools.add(json.index);
              else yield toolEvent(json.index);
            }

            if (event.event === "message_stop") {
              const providerFinishReason = stopReason ?? json.stop_reason;
              finished = true;
              if (claude56 && providerFinishReason === "tool_use" && closedTools.size !== toolBuffers.size) {
                throw new ValidationError("Incomplete Claude tool call.");
              }
              for (const item of pending) {
                if (typeof item !== "number") yield item;
                else if (providerFinishReason === "tool_use") yield toolEvent(item);
              }
              if (structuredText) yield { type: "text-delta", textDelta: structuredText } satisfies StreamEvent;
              yield {
                type: "finish",
                finishReason: anthropicFinishReason(providerFinishReason),
                providerFinishReason,
                ...(usage ? { usage } : {})
              } satisfies StreamEvent;
            }
          }
          if (claude56 && !finished) throw new ValidationError("Claude stream ended before message_stop.");
        } finally {
          cleanup();
        }
      })();
    } catch (error) {
      cleanup();
      throw error;
    }
  }
}

/** Reuse Claude message/tool/stream mapping with a host-specific transport.
 * This helper does not load Anthropic credentials or make HTTP calls itself.
 * Hosts must constrain capabilities and requests to their supported surface.
 */
export const createAnthropicMessagesModel = (options: {
  modelId: string;
  transport: AnthropicMessagesTransport;
  provider?: string;
  capabilities?: Partial<ModelCapabilities>;
  /**
   * Messages API version this host sends. Omit it to keep `2023-06-01` rules.
   * Pass `2026-10-21` only when the host actually sends that version.
   * On Amazon Bedrock that version exists only for Claude 4.7 and later.
   * Vertex Claude stays on body `anthropic_version: "vertex-2023-10-16"` and does not pass this option.
   */
  anthropicVersion?: string;
}): LanguageModel<AnthropicLanguageModelOptions> =>
  new AnthropicLanguageModel(
    options.modelId,
    options.transport,
    options.provider,
    options.capabilities,
    options.anthropicVersion ?? ANTHROPIC_API_VERSION_2023_06_01
  );

/** Native Beta resources, preserving Anthropic permission policies and event payloads. */
export type AnthropicManagedAgentsClient = Pick<Anthropic["beta"], "agents" | "environments" | "sessions">;

export const createAnthropic = (
  options: AnthropicProviderOptions = {}
): CallableProviderAdapter<LanguageModel<AnthropicLanguageModelOptions>> & {
  rawFetch: typeof globalThis.fetch;
  managedAgents: AnthropicManagedAgentsClient;
} => {
  const environmentBaseURL = process.env.ANTHROPIC_BASE_URL || undefined;
  const baseURLIsExplicit = options.baseURL !== undefined || environmentBaseURL !== undefined;
  const defaultMessagesBaseURL = options.baseURL !== undefined
    ? normalizeAnthropicBaseURL(options.baseURL, {
        label: "Anthropic baseURL",
        allowUnsafeEndpoints: options.allowUnsafeEndpoints
      })
    : environmentBaseURL !== undefined
      ? normalizeAnthropicBaseURL(environmentBaseURL, {
          label: "ANTHROPIC_BASE_URL",
          allowUnsafeEndpoints: options.allowUnsafeEndpoints,
          appendApiVersion: true
        })
      : "https://api.anthropic.com/v1";
  const credentialBaseURL = credentialBaseURLFromMessagesBaseURL(defaultMessagesBaseURL);
  const rawFetch = options.fetch ?? globalThis.fetch;
  const fetcher = rejectCredentialedRedirects(rawFetch);
  const auth = new AnthropicAuthManager(options, {
    credentialBaseURL,
    defaultMessagesBaseURL,
    baseURLIsExplicit,
    credentialFetcher: fetcher
  });
  const anthropicVersion = options.anthropicVersion ?? ANTHROPIC_API_VERSION_2023_06_01;
  // Reuse the installed native SDK for the rapidly evolving managed resource
  // schema, but keep credential resolution and redirect policy owned by Zhivex.
  const managedFetch: typeof globalThis.fetch = async (request, init) => {
    const url = new URL(typeof request === "string" || request instanceof URL ? request : request.url);
    const expected = new URL(credentialBaseURL);
    const nativePrefix = `${expected.pathname.replace(/\/+$/, "")}/v1`;
    if (url.origin !== expected.origin || !url.pathname.startsWith(`${nativePrefix}/`)) {
      throw new ConfigurationError("Unexpected Anthropic managed resource endpoint.");
    }
    const send = async (resolved: ResolvedAnthropicAuth) => {
      const headers = new Headers(init?.headers);
      headers.delete("x-api-key");
      headers.delete("authorization");
      for (const [key, value] of Object.entries({ ...resolved.extraHeaders, ...resolved.headers })) headers.set(key, value);
      headers.set("anthropic-version", anthropicVersion);
      const betas = new Set((headers.get("anthropic-beta") ?? "").split(",").filter(Boolean));
      betas.add("managed-agents-2026-04-01");
      if (resolved.oauthBeta) betas.add(resolved.oauthBeta);
      headers.set("anthropic-beta", [...betas].join(","));
      return fetcher(`${resolved.messagesBaseURL}${url.pathname.slice(nativePrefix.length)}${url.search}`, { ...init, headers, redirect: "error" });
    };
    const resolved = await auth.resolve();
    const response = await send(resolved);
    if (response.status !== 401 || !resolved.refreshable || !auth.invalidateToken()) return response;
    const refreshed = await auth.resolve();
    if (refreshed.credential === resolved.credential) return response;
    await response.body?.cancel().catch(() => undefined);
    return send(refreshed);
  };
  let managedClient: AnthropicManagedAgentsClient | undefined;

  const languageModel = withModelCapabilityPolicy(options, isKnownModel, (modelId) => new AnthropicLanguageModel(
    modelId,
    new DirectAnthropicMessagesTransport(auth, anthropicVersion, fetcher),
    "anthropic",
    {},
    anthropicVersion
  ), { extensible: () => ["structuredOutput"] });

  return createProviderAdapter({
    name: "anthropic",
    languageModel,
    rawFetch,
    get managedAgents() {
      if (!managedClient) {
        const Client = getAnthropicClient();
        const native = new Client({
          apiKey: "zhivex-managed-credentials", authToken: null, baseURL: credentialBaseURL,
          fetch: managedFetch, maxRetries: 0
        });
        managedClient = { agents: native.beta.agents, environments: native.beta.environments, sessions: native.beta.sessions };
      }
      return managedClient;
    }
  });
};

export interface AnthropicWebSearchToolConfig {
  type?: "web_search_20260209" | "web_search_20250305";
  max_uses?: number;
  allowed_domains?: string[];
  blocked_domains?: string[];
  user_location?: {
    type: "approximate";
    city?: string;
    region?: string;
    country?: string;
    timezone?: string;
  };
}

export interface AnthropicCodeExecutionToolConfig {
  name?: string;
  type?: "code_execution_20250825" | "code_execution_20260120" | "code_execution_20260521";
}

export interface AnthropicMcpServerConfig {
  type?: "url";
  url: string;
  name: string;
  authorization_token?: string;
}

export interface AnthropicMcpToolConfig {
  enabled?: boolean;
  defer_loading?: boolean;
}

export interface AnthropicMcpToolsetConfig {
  server: AnthropicMcpServerConfig;
  default_config?: AnthropicMcpToolConfig;
  configs?: Record<string, AnthropicMcpToolConfig>;
  cache_control?: Record<string, unknown>;
}

export interface AnthropicMcpToolUseBlock {
  type: "mcp_tool_use";
  id: string;
  name: string;
  server_name: string;
  input: JsonValue;
}

export interface AnthropicMcpToolResultBlock {
  type: "mcp_tool_result";
  tool_use_id: string;
  is_error?: boolean;
  content: JsonValue;
  server_name?: string;
}

export const anthropicWebSearchTool = (config: AnthropicWebSearchToolConfig = {}) =>
  hostedTool({
    name: "web_search",
    provider: "anthropic",
    type: config.type ?? "web_search_20260209",
    toolClass: "web-search",
    config: Object.fromEntries(Object.entries(config).filter(([key]) => key !== "type")) as unknown as JsonValue
  });

export const anthropicCodeExecutionTool = (config: AnthropicCodeExecutionToolConfig = {}) =>
  hostedTool({
    name: config.name ?? "code_execution",
    provider: "anthropic",
    type: config.type ?? "code_execution_20260521",
    toolClass: "code-execution",
    config: {} as JsonValue
  });

export const anthropicMcpToolset = (config: AnthropicMcpToolsetConfig) =>
  hostedTool({
    name: config.server.name,
    provider: "anthropic",
    type: "mcp_toolset",
    toolClass: "toolset",
    config: config as unknown as JsonValue
  });
