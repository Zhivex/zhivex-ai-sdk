export const normalizeInteractionUsage = (usage: any) =>
  usage && typeof usage === "object"
    ? {
        inputTokens: usage.total_input_tokens ?? usage.prompt_tokens ?? usage.inputTokens,
        cachedInputTokens: usage.total_cached_tokens ?? usage.cached_input_tokens ?? usage.cachedInputTokens,
        outputTokens: usage.total_output_tokens ?? usage.completion_tokens ?? usage.outputTokens,
        reasoningTokens: usage.total_thought_tokens ?? usage.reasoning_tokens ?? usage.reasoningTokens,
        totalTokens: usage.total_tokens ?? usage.totalTokens
      }
    : undefined;
