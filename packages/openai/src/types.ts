import {
  resolveAudioResponseLimits,
  type AudioResponseLimits,
  type JsonValue,
  type ModelCapabilities,
  type RealtimeConnectionFactory
} from "@zhivex-ai/core/provider";
import { resolveResponsesLimits } from "./transport/context.js";
import type {
  OpenAIMcpApprovalRequest,
  OpenAIMcpApprovalResponse,
  OpenAIMcpCall,
  OpenAIMcpListTools
} from "./tools.js";

export interface OpenAIResponseLimits extends AudioResponseLimits {
  /** Maximum decoded bytes in one hosted image partial or final SSE event. Defaults to 32 MiB. */
  hostedImageEventBytes?: number;
  /** Maximum decoded hosted image bytes across one Responses SSE stream. Defaults to 128 MiB. */
  hostedImageTotalBytes?: number;
  /** Maximum assembled characters for one Responses function call. Defaults to 1 MiB. */
  toolCallArgumentChars?: number;
}

export type ResolvedOpenAIResponseLimits = ReturnType<typeof resolveAudioResponseLimits> & ReturnType<typeof resolveResponsesLimits>;

export const resolveOpenAIResponseLimits = (limits: OpenAIResponseLimits = {}): ResolvedOpenAIResponseLimits => ({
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
