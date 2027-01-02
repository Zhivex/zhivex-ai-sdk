import type { IntegrationLanguageProvider } from "./integration-registry.js";

export function textRequestOptions(provider: IntegrationLanguageProvider) {
  const maxTokens = provider.textMaxTokens ?? 32;
  // Keep the literal markers reproducible. DeepSeek only accepts temperature
  // with thinking disabled, so scope both settings to these two copy tasks.
  if (provider.name === "deepseek") {
    return { maxTokens, reasoning: { effort: "none" as const }, temperature: 0 };
  }
  if (provider.name === "minimax") return { maxTokens, reasoning: { effort: "low" as const } };
  return { maxTokens, ...(provider.omitTemperature ? {} : { temperature: provider.temperature ?? 0 }) };
}

export function reasoningProbe(provider: IntegrationLanguageProvider) {
  const expected = provider.name === "deepseek" ? "391" : `integration-${provider.name}-reasoning-ok`;
  return {
    expected,
    prompt: provider.name === "deepseek"
      ? "Compute 17 times 23. Reply with only the integer."
      : `Reply with exactly: ${expected}`,
    ...(provider.omitTemperature || provider.omitTemperatureForReasoning
      ? {}
      : { temperature: provider.temperature ?? 0 }),
    maxTokens: provider.reasoningMaxTokens ?? 64,
    reasoning: provider.supports.reasoning
  };
}
