import {
  ConfigurationError,
  UnsupportedFeatureError,
  ValidationError,
  type AudioInput,
  type GeneratedMedia,
  type ModelGenerateInput,
  type ModelMessage,
  type TokenUsage
} from "@zhivex-ai/core/provider";
import type { TransportContext } from "./context.js";

type PromptCacheTtl = "30m" | "12h";

export const toUint8Array = (data: AudioInput["data"]) => {
  if (data instanceof Uint8Array) {
    return data;
  }

  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }

  return Uint8Array.from(Buffer.from(data, "base64"));
};

export const toBase64 = (data: string | Uint8Array | ArrayBuffer) =>
  typeof data === "string" ? data : Buffer.from(data instanceof Uint8Array ? data : new Uint8Array(data)).toString("base64");

export const inferAudioFormat = (mediaType: string, explicitFormat?: string) => {
  if (explicitFormat) {
    return explicitFormat;
  }

  const normalized = mediaType.toLowerCase().split(";")[0]?.trim();
  if (normalized === "audio/wav" || normalized === "audio/x-wav" || normalized === "audio/wave") {
    return "wav";
  }
  if (normalized === "audio/mpeg" || normalized === "audio/mp3") {
    return "mp3";
  }
  if (normalized === "audio/mp4" || normalized === "audio/m4a") {
    return "mp4";
  }
  if (normalized === "audio/ogg") {
    return "ogg";
  }
  if (normalized === "audio/webm") {
    return "webm";
  }
  if (normalized === "audio/pcm" || normalized === "audio/pcm16") {
    return "pcm16";
  }
  return normalized?.replace(/^audio\//, "") || mediaType;
};

export const isPromptCacheBreakpointPart = (
  ctx: TransportContext,
  part: ModelMessage["parts"][number]
): part is Extract<ModelMessage["parts"][number], { type: "provider-data" }> =>
  part.type === "provider-data" &&
  ctx.ownsHistory(part.provider) &&
  part.data !== null &&
  typeof part.data === "object" &&
  (part.data as Record<string, unknown>).type === "prompt_cache_breakpoint";

export const explicitPromptCacheBreakpoint = (ctx: TransportContext, breakpoint: unknown): { mode: "explicit"; ttl?: PromptCacheTtl } => {
  const record = breakpoint as Record<string, unknown>;
  const ttl = record.ttl;
  if (ttl !== undefined && ttl !== "30m" && ttl !== "12h") {
    throw new ValidationError(`${ctx.label} prompt cache breakpoint ttl must be "30m" or "12h".`);
  }
  return ttl === "30m" || ttl === "12h" ? { mode: "explicit", ttl } : { mode: "explicit" };
};

export const promptCacheBreakpointForContentPart = (ctx: TransportContext, part: ModelMessage["parts"][number]) => {
  const metadata = (part as ModelMessage["parts"][number] & { providerMetadata?: Record<string, unknown> })
    .providerMetadata;
  const openAIMetadata =
    metadata?.openai && typeof metadata.openai === "object" && !Array.isArray(metadata.openai)
      ? (metadata.openai as Record<string, unknown>)
      : metadata;
  const breakpoint = openAIMetadata?.prompt_cache_breakpoint;
  return breakpoint && typeof breakpoint === "object" && !Array.isArray(breakpoint)
    ? { prompt_cache_breakpoint: explicitPromptCacheBreakpoint(ctx, breakpoint) }
    : {};
};

export const imageDetailForPart = (part: Extract<ModelMessage["parts"][number], { type: "image" }>) => {
  const metadata = (part as typeof part & { providerMetadata?: Record<string, unknown> }).providerMetadata;
  const detail = metadata?.openaiDetail ??
    (metadata?.openai && typeof metadata.openai === "object" && !Array.isArray(metadata.openai)
      ? (metadata.openai as Record<string, unknown>).detail
      : undefined);
  return detail === "auto" || detail === "low" || detail === "high" || detail === "original" ? detail : undefined;
};

export const markLastContentBlockForPromptCaching = (ctx: TransportContext, content: Array<Record<string, unknown>>, breakpoint: unknown) => {
  const last = content.at(-1);
  if (!last) {
    throw new ConfigurationError(`${ctx.label} prompt cache breakpoints must follow a cacheable content part.`);
  }
  last.prompt_cache_breakpoint = explicitPromptCacheBreakpoint(ctx, breakpoint);
};

export const getReasoning = (ctx: TransportContext, input: ModelGenerateInput) => {
  if (!input.reasoning) {
    return undefined;
  }

  if (input.reasoning.budgetTokens !== undefined) {
    throw new UnsupportedFeatureError(`Provider "${ctx.provider}" does not support "reasoning.budgetTokens".`);
  }

  return input.reasoning as typeof input.reasoning & {
    mode?: "standard" | "pro";
    context?: "auto" | "current_turn" | "all_turns";
  };
};

export const extractAudioOutputs = (message: ModelMessage): GeneratedMedia[] =>
  message.parts
    .filter((part): part is Extract<ModelMessage["parts"][number], { type: "audio" }> => part.type === "audio")
    .map((part) => ({
      data: toUint8Array(part.data),
      mediaType: part.mediaType,
      text: part.transcript,
      providerMetadata: part.providerMetadata as Record<string, unknown> | undefined
    }));

export const extractMessageText = (message: ModelMessage) =>
  message.parts
    .flatMap((part) => {
      if (part.type === "text") {
        return [part.text];
      }
      return [];
    })
    .join("");

export const mapCacheWriteTokensDetails = (details: unknown) => {
  if (!details || typeof details !== "object" || Array.isArray(details)) return undefined;
  const record = details as Record<string, unknown>;
  const read = (key: string) => typeof record[key] === "number" ? record[key] as number : undefined;
  const ttl30mTokens = read("ttl_30m_tokens");
  const ttl12hTokens = read("ttl_12h_tokens");
  if (ttl30mTokens === undefined && ttl12hTokens === undefined) return undefined;
  return {
    ...(ttl30mTokens !== undefined ? { ttl30mTokens } : {}),
    ...(ttl12hTokens !== undefined ? { ttl12hTokens } : {})
  };
};

export const mapResponsesUsage = (usage: any) => {
  if (!usage) return undefined;
  const cacheWriteTokensDetails = mapCacheWriteTokensDetails(usage.input_tokens_details?.cache_write_tokens_details);
  return {
    inputTokens: usage.input_tokens,
    cachedInputTokens: usage.input_tokens_details?.cached_tokens,
    cacheWriteTokens: usage.input_tokens_details?.cache_write_tokens,
    ...(cacheWriteTokensDetails ? { cacheWriteTokensDetails } : {}),
    outputTokens: usage.output_tokens,
    reasoningTokens: usage.output_tokens_details?.reasoning_tokens,
    totalTokens: usage.total_tokens
  };
};

export const mapChatUsage = (usage: any) => {
  if (!usage) return undefined;
  const cacheWriteTokensDetails = mapCacheWriteTokensDetails(usage.prompt_tokens_details?.cache_write_tokens_details);
  return {
    inputTokens: usage.prompt_tokens,
    cachedInputTokens: usage.prompt_tokens_details?.cached_tokens,
    cacheWriteTokens: usage.prompt_tokens_details?.cache_write_tokens,
    ...(cacheWriteTokensDetails ? { cacheWriteTokensDetails } : {}),
    outputTokens: usage.completion_tokens,
    reasoningTokens: usage.completion_tokens_details?.reasoning_tokens,
    totalTokens: usage.total_tokens
  };
};

export const usageCounters = (usage: {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  cachedInputTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
  cacheWriteTokensDetails?: { ttl30mTokens?: number; ttl12hTokens?: number };
}) => [
  usage.inputTokens,
  usage.outputTokens,
  usage.totalTokens,
  usage.cachedInputTokens,
  usage.cacheWriteTokens,
  usage.reasoningTokens,
  usage.cacheWriteTokensDetails?.ttl30mTokens,
  usage.cacheWriteTokensDetails?.ttl12hTokens
];

export const usageCounterInvalid = (usage: (TokenUsage | undefined)) =>
  usageCounters(usage ?? {}).some((value) => value !== undefined && (!Number.isSafeInteger(value) || value < 0));

export const addTokenUsage = (
  left: (TokenUsage | undefined),
  right: (TokenUsage | undefined)
): (TokenUsage | undefined) => {
  if (!left) return right;
  if (!right) return left;
  const sum = (a: number | undefined, b: number | undefined) =>
    a === undefined || b === undefined ? undefined : a + b;
  const consistentDetails = (
    writes: number | undefined,
    details: { ttl30mTokens?: number; ttl12hTokens?: number } | undefined
  ) => {
    if (!details) return (writes ?? 0) === 0;
    return writes !== undefined && (details.ttl30mTokens ?? 0) + (details.ttl12hTokens ?? 0) === writes;
  };
  const cacheWriteTokensDetails = consistentDetails(left.cacheWriteTokens, left.cacheWriteTokensDetails) &&
    consistentDetails(right.cacheWriteTokens, right.cacheWriteTokensDetails) &&
    (left.cacheWriteTokensDetails || right.cacheWriteTokensDetails)
    ? {
        ...(left.cacheWriteTokensDetails?.ttl30mTokens !== undefined || right.cacheWriteTokensDetails?.ttl30mTokens !== undefined
          ? { ttl30mTokens: (left.cacheWriteTokensDetails?.ttl30mTokens ?? 0) + (right.cacheWriteTokensDetails?.ttl30mTokens ?? 0) }
          : {}),
        ...(left.cacheWriteTokensDetails?.ttl12hTokens !== undefined || right.cacheWriteTokensDetails?.ttl12hTokens !== undefined
          ? { ttl12hTokens: (left.cacheWriteTokensDetails?.ttl12hTokens ?? 0) + (right.cacheWriteTokensDetails?.ttl12hTokens ?? 0) }
          : {})
      }
    : undefined;
  return {
    inputTokens: sum(left.inputTokens, right.inputTokens),
    cachedInputTokens: sum(left.cachedInputTokens, right.cachedInputTokens),
    cacheWriteTokens: sum(left.cacheWriteTokens, right.cacheWriteTokens),
    ...(cacheWriteTokensDetails &&
      (cacheWriteTokensDetails.ttl30mTokens !== undefined || cacheWriteTokensDetails.ttl12hTokens !== undefined)
      ? { cacheWriteTokensDetails }
      : {}),
    outputTokens: sum(left.outputTokens, right.outputTokens),
    reasoningTokens: sum(left.reasoningTokens, right.reasoningTokens),
    totalTokens: sum(left.totalTokens, right.totalTokens)
  };
};
