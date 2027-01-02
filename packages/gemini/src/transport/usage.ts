import type { GenerateResult } from "@zhivex-ai/core/contracts";

const definedNumber = (value: unknown) => (typeof value === "number" ? value : undefined);

/** Normalizes GenerateContent `usageMetadata`, including snake_case aliases. */
export const normalizeGenerateContentUsage = (usage: any): GenerateResult["usage"] => {
  if (!usage || typeof usage !== "object") {
    return undefined;
  }

  const normalized = {
    inputTokens: definedNumber(usage.promptTokenCount ?? usage.prompt_token_count),
    cachedInputTokens: definedNumber(usage.cachedContentTokenCount ?? usage.cached_content_token_count),
    outputTokens: definedNumber(usage.candidatesTokenCount ?? usage.candidates_token_count),
    reasoningTokens: definedNumber(usage.thoughtsTokenCount ?? usage.thoughts_token_count),
    totalTokens: definedNumber(usage.totalTokenCount ?? usage.total_token_count)
  };

  return Object.values(normalized).some((value) => value !== undefined) ? normalized : undefined;
};
