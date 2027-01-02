import { installErrorIdentity, registerErrorClass } from "./error-identity.js";
import type { ProviderToolCallErrorReason, TokenUsage, FinishReason } from "./types.js";

/**
 * Base class for SDK errors. `instanceof` checks against core error classes
 * also recognize errors created by another installed copy of `@zhivex-ai/core`.
 */
export class ZhivexAIError extends Error {
  readonly cause?: unknown;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = this.constructor.name;
    this.cause = options?.cause;
  }
}

export class ConfigurationError extends ZhivexAIError {}

const DEFAULT_PROVIDER_RESPONSE_BODY_MAX_CHARS = 64 * 1024;

const truncateResponseBody = (body: string, maxChars: number) => {
  if (body.length <= maxChars) {
    return body;
  }

  const omittedChars = body.length - maxChars;
  return `${body.slice(0, maxChars)}\n...[truncated ${omittedChars} characters]`;
};

const sanitizeProviderResponseBody = (responseBody: unknown, maxChars = DEFAULT_PROVIDER_RESPONSE_BODY_MAX_CHARS) => {
  if (typeof responseBody !== "string") {
    return responseBody;
  }

  const normalizedMaxChars = Number.isFinite(maxChars) ? Math.max(0, Math.floor(maxChars)) : DEFAULT_PROVIDER_RESPONSE_BODY_MAX_CHARS;
  return truncateResponseBody(responseBody, normalizedMaxChars);
};

export class ProviderHTTPError extends ZhivexAIError {
  constructor(
    message: string,
    readonly status: number,
    options?: { cause?: unknown; responseBody?: unknown; responseBodyMaxChars?: number; retryAfterMs?: number }
  ) {
    super(message, options);
    this.responseBody = sanitizeProviderResponseBody(options?.responseBody, options?.responseBodyMaxChars);
    this.retryAfterMs = options?.retryAfterMs;
  }

  readonly responseBody?: unknown;
  readonly retryAfterMs?: number;
}

export class ProviderResponseTooLargeError extends ZhivexAIError {
  readonly maxBytes: number;
  readonly receivedBytes: number;
  readonly contentLength?: number;
  readonly provider?: string;
  readonly endpoint?: string;

  constructor(options: {
    maxBytes: number;
    receivedBytes: number;
    contentLength?: number;
    provider?: string;
    endpoint?: string;
    cause?: unknown;
  }) {
    const source = [options.provider, options.endpoint].filter(Boolean).join(" ");
    super(
      `${source ? `${source} response` : "Provider response"} exceeded the ${options.maxBytes}-byte limit after receiving ${options.receivedBytes} bytes.`,
      { cause: options.cause }
    );
    this.maxBytes = options.maxBytes;
    this.receivedBytes = options.receivedBytes;
    this.contentLength = options.contentLength;
    this.provider = options.provider;
    this.endpoint = options.endpoint;
  }
}

/**
 * Sanitized provider failure raised before an unsafe tool call can cross into
 * approval, guardrail, or execution policy.
 *
 * The message is intentionally fixed. Provider payloads, raw arguments, tool
 * names, prompts, and response bodies must not be attached to this error.
 */
export class ProviderToolCallError extends ZhivexAIError {
  readonly category = "provider-tool-call" as const;
  readonly provider: string;
  readonly transport?: string;
  readonly diagnosticCode: string;
  readonly reason: ProviderToolCallErrorReason;
  readonly retryable: boolean;
  readonly effectsPossible: boolean;
  /** Validated terminal accounting, independent of whether the tool call was safe. */
  readonly usage?: Readonly<TokenUsage>;
  /** Confirmed lower bound; never a complete receipt when usageComplete is false. */
  readonly confirmedUsage?: Readonly<TokenUsage>;
  readonly usageComplete: boolean;
  readonly providerRequestCount?: number;

  constructor(options: {
    provider: string;
    transport?: string;
    diagnosticCode: string;
    reason: ProviderToolCallErrorReason;
    retryable?: boolean;
    effectsPossible?: boolean;
    usage?: TokenUsage;
    confirmedUsage?: TokenUsage;
    usageComplete?: boolean;
    providerRequestCount?: number;
    cause?: unknown;
  }) {
    super("Provider tool call could not be materialized safely.", { cause: options.cause });
    this.provider = options.provider;
    this.transport = options.transport;
    this.diagnosticCode = options.diagnosticCode;
    this.reason = options.reason;
    this.effectsPossible = options.effectsPossible ?? false;
    this.retryable = this.effectsPossible ? false : (options.retryable ?? false);
    this.usageComplete = false;
    if (Number.isSafeInteger(options.providerRequestCount) && options.providerRequestCount! >= 0) this.providerRequestCount = options.providerRequestCount;
    const supplied = options.confirmedUsage ?? options.usage;
    if (supplied && [supplied.inputTokens, supplied.outputTokens].every(
      count => typeof count === "number" && Number.isSafeInteger(count) && count >= 0
    )) {
      const copy: TokenUsage = {};
      let valid = true;
      for (const key of ["inputTokens", "outputTokens", "cachedInputTokens", "cacheWriteTokens", "reasoningTokens", "totalTokens"] as const) {
        const count = supplied[key];
        if (count === undefined) continue;
        if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) { valid = false; break; }
        copy[key] = count;
      }
      if (valid) {
        const details = supplied.cacheWriteTokensDetails;
        if (details && typeof details === "object") {
          const copyDetails: NonNullable<TokenUsage["cacheWriteTokensDetails"]> = {};
          let detailsValid = true;
          for (const key of ["ttl30mTokens", "ttl12hTokens"] as const) {
            const count = details[key];
            if (count === undefined) continue;
            if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
              detailsValid = false;
              break;
            }
            copyDetails[key] = count;
          }
          const detailSum = (copyDetails.ttl30mTokens ?? 0) + (copyDetails.ttl12hTokens ?? 0);
          const hasDetail = copyDetails.ttl30mTokens !== undefined || copyDetails.ttl12hTokens !== undefined;
          if (detailsValid && hasDetail && (supplied.cacheWriteTokens === undefined || supplied.cacheWriteTokens === detailSum)) {
            copy.cacheWriteTokensDetails = Object.freeze(copyDetails);
          }
        }
        this.confirmedUsage = Object.freeze(copy);
        this.usageComplete = options.usageComplete ?? true;
        if (this.usageComplete) this.usage = this.confirmedUsage;
      }
    }
  }
}

export class ValidationError extends ZhivexAIError {}

/** A local tool name is absent from the exact registry. No tool effects occurred in this batch. */
export class ToolNotRegisteredError extends ValidationError {
  readonly code = "TOOL_NOT_REGISTERED";
  usage?: TokenUsage;
  finishReason?: FinishReason;
  providerFinishReason?: string;

  constructor(readonly toolNameHash: string) {
    super(`Tool is not registered (sha256:${toolNameHash}).`);
  }
}

/**
 * A tool may have produced external effects, but its outcome is unknown.
 * Reconcile those effects before retrying. The generation and agent loops stop
 * on this error without calling `onError` and leave any journal entry open.
 * They also accept any `Error` carrying the same three fields.
 */
export class IndeterminateToolExecutionError extends ZhivexAIError {
  readonly outcome = "unknown" as const;
  readonly effectsPossible = true;
  readonly retryable = false;

  constructor(
    message = "Tool execution outcome is unknown; reconcile external effects before retrying.",
    options?: { cause?: unknown }
  ) {
    super(message, options);
  }
}

export class ConflictError extends ZhivexAIError {}
export class ParseError extends ZhivexAIError {}
export class UnsupportedFeatureError extends ZhivexAIError {}

export class GuardrailTriggeredError extends ZhivexAIError {
  constructor(
    readonly stage: "input" | "output" | "tool-input" | "tool-output",
    message: string,
    options?: { cause?: unknown; metadata?: unknown }
  ) {
    super(message, options);
    this.metadata = options?.metadata;
  }

  readonly metadata?: unknown;
}

const isGuardrailStage = (stage: unknown) =>
  stage === "input" || stage === "output" || stage === "tool-input" || stage === "tool-output";

installErrorIdentity(ZhivexAIError);
registerErrorClass(ZhivexAIError, "ZhivexAIError");
registerErrorClass(ConfigurationError, "ConfigurationError");
registerErrorClass(ProviderHTTPError, "ProviderHTTPError", fields => typeof fields.status === "number");
registerErrorClass(ProviderResponseTooLargeError, "ProviderResponseTooLargeError",
  fields => typeof fields.maxBytes === "number" && typeof fields.receivedBytes === "number");
registerErrorClass(ProviderToolCallError, "ProviderToolCallError",
  fields => fields.category === "provider-tool-call" && typeof fields.retryable === "boolean" && typeof fields.effectsPossible === "boolean");
registerErrorClass(ValidationError, "ValidationError");
registerErrorClass(ToolNotRegisteredError, "ToolNotRegisteredError", fields => fields.code === "TOOL_NOT_REGISTERED");
registerErrorClass(IndeterminateToolExecutionError, "IndeterminateToolExecutionError",
  fields => fields.outcome === "unknown" && fields.effectsPossible === true && fields.retryable === false);
registerErrorClass(ConflictError, "ConflictError");
registerErrorClass(ParseError, "ParseError");
registerErrorClass(UnsupportedFeatureError, "UnsupportedFeatureError");
registerErrorClass(GuardrailTriggeredError, "GuardrailTriggeredError", fields => isGuardrailStage(fields.stage));
