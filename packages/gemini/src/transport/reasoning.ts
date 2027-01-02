import { UnsupportedFeatureError } from "@zhivex-ai/core/provider";
import type { ReasoningConfig } from "@zhivex-ai/core/contracts";
import { GEMINI_HELIUM, usesGeminiLongDecode, usesGeminiThinkingLevel } from "../profiles.js";
import { forwardsThoughtRequest } from "./thoughts.js";

export interface GenerateContentThinkingOptions {
  /** Provider named in errors. */
  provider: string;
  /** Whether this host serves `reasoning.effort: "xhigh"` for the model. Defaults to false. */
  supportsXhigh?: boolean;
  /** Additional host restriction on a thinking level. Throw to reject it. */
  assertEffort?: (effort: ReasoningConfig["effort"]) => void;
}

const isGemini3ProModel = (modelId: string) => /^gemini-3([.-].*)?pro([.-]|$)/.test(modelId);

const thinkingLevelFamily = (modelId: string) => modelId === GEMINI_HELIUM ? "Gemini Helium" : /^gemini-4([.-]|$)/.test(modelId) ? "Gemini 4" : "Gemini 3";

const mapReasoning = (modelId: string, reasoning: ReasoningConfig, options: GenerateContentThinkingOptions) => {
  const { provider } = options;
  const { effort, budgetTokens } = reasoning;

  if (usesGeminiThinkingLevel(modelId)) {
    const family = thinkingLevelFamily(modelId);
    if (budgetTokens !== undefined) {
      throw new UnsupportedFeatureError(
        `Provider "${provider}" uses "reasoning.effort" for ${family} models and does not support "reasoning.budgetTokens".`
      );
    }
    if (effort === "none") {
      throw new UnsupportedFeatureError(`Provider "${provider}" does not support "reasoning.effort=none" for ${family} models.`);
    }
    if (effort === "xhigh" && !options.supportsXhigh) {
      throw new UnsupportedFeatureError(`Provider "${provider}" does not support "reasoning.effort=xhigh".`);
    }
    options.assertEffort?.(effort);
    if (effort === "minimal" && isGemini3ProModel(modelId)) {
      throw new UnsupportedFeatureError(
        `Provider "${provider}" does not support "reasoning.effort=minimal" for Gemini 3 Pro models.`
      );
    }
    return effort !== undefined
      ? { thinkingLevel: usesGeminiLongDecode(modelId) ? effort.toUpperCase() : effort }
      : undefined;
  }

  if (effort !== undefined) {
    throw new UnsupportedFeatureError(
      `Provider "${provider}" does not support "reasoning.effort" for models earlier than Gemini 3.`
    );
  }
  return budgetTokens !== undefined ? { thinkingBudget: budgetTokens } : undefined;
};

/** Maps shared reasoning options to GenerateContent `generationConfig.thinkingConfig`. */
export const mapGenerateContentThinking = (
  modelId: string,
  reasoning: ReasoningConfig,
  options: GenerateContentThinkingOptions
): { thinkingLevel?: string; thinkingBudget?: number; includeThoughts?: boolean } | undefined => {
  const config = mapReasoning(modelId, reasoning, options);
  return reasoning.includeThoughts === true && forwardsThoughtRequest(modelId, usesGeminiThinkingLevel(modelId))
    ? { ...config, includeThoughts: true }
    : config;
};
