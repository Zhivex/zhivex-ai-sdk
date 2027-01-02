import { UnsupportedFeatureError, isHostedToolDefinition, toolInputJsonSchema } from "@zhivex-ai/core/provider";
import type { ModelCapabilities, ModelGenerateInput, ModelMessage } from "@zhivex-ai/core/contracts";
import {
  GEMINI_4_NEON, GEMINI_HELIUM, gemini4NeonThinkingLevels, geminiHeliumThinkingLevels,
  requiresImplicitCaching, usesGeminiLongDecode
} from "./profiles.js";
import { capabilities } from "./capabilities.js";
import { mapGenerateContentThinking, toGenerateContentSchema, validateLongDecodeOutputLimit } from "./transport.js";

interface GeminiTextProfile {
  readonly reasoningEfforts: readonly NonNullable<ModelCapabilities["reasoningEfforts"]>[number][];
  readonly providerManagedSampling: boolean;
  readonly assistantPrefill: boolean;
}

// These are serving policies for the direct Gemini host, not a model inventory.
// A new model with this protocol needs one profile entry; request validators and
// advertised capabilities consume the same declaration. Unknown IDs retain the
// previous request behavior rather than inheriting a new family's restrictions.
const profile = (efforts: GeminiTextProfile["reasoningEfforts"]): GeminiTextProfile => Object.freeze({
  reasoningEfforts: Object.freeze([...efforts]),
  providerManagedSampling: true,
  assistantPrefill: false
});

export const geminiTextProfiles: Readonly<Record<string, GeminiTextProfile>> = Object.freeze({
  // Helium, Neon and Hydrogen default to high; leave omitted thinking levels to the provider.
  [GEMINI_HELIUM]: profile(geminiHeliumThinkingLevels),
  [GEMINI_4_NEON]: profile(gemini4NeonThinkingLevels),
  "gemini-4-hydrogen": profile(["low", "medium", "high", "xhigh"]),
  // Provider default thinking level is medium when the request omits thinkingLevel.
  "gemini-4-carbon": profile(["low", "medium", "high"]),
  "gemini-4-argon": profile(["low", "medium", "high"]),
  "gemini-3.8-flash": profile(["low", "medium", "high"]),
  "gemini-3.7-flash": profile(["low", "medium", "high"]),
  "gemini-3.6-flash": profile(["minimal", "low", "medium", "high"]),
  "gemini-3.5-flash-lite": profile(["minimal", "low", "medium", "high"])
});

const textProfile = (modelId: string): GeminiTextProfile | undefined =>
  Object.hasOwn(geminiTextProfiles, modelId) ? geminiTextProfiles[modelId] : undefined;

const reasoningEffortsForModel = (modelId: string) => textProfile(modelId)!.reasoningEfforts;

export const modelCapabilities = (
  modelId: string,
  baseCapabilities: ModelCapabilities = capabilities
): ModelCapabilities =>
  textProfile(modelId)
    ? {
        ...baseCapabilities,
        reasoningEfforts: [...reasoningEffortsForModel(modelId)],
        ...(usesGeminiLongDecode(modelId) ? { contextCaching: false, explicitPromptCaching: false, embeddings: false, parallelToolCalls: true } : {})
      }
    : baseCapabilities;

const currentGeminiGenerationControlKeys = [
  "temperature",
  "topP",
  "top_p",
  "topK",
  "top_k",
  "candidateCount",
  "candidate_count",
  "frequencyPenalty",
  "frequency_penalty",
  "presencePenalty",
  "presence_penalty"
] as const;

const firstUnsupportedGenerationControl = (...sources: unknown[]) => {
  for (const source of sources) {
    if (!source || typeof source !== "object" || Array.isArray(source)) {
      continue;
    }
    for (const key of currentGeminiGenerationControlKeys) {
      if ((source as Record<string, unknown>)[key] !== undefined) {
        return key;
      }
    }
  }
  return undefined;
};

const hasAssistantPrefill = (messages: ModelMessage[]) =>
  messages
    .slice()
    .reverse()
    .find((message) => message.role !== "system" && message.parts.length > 0)?.role === "assistant";

export const assertCurrentGeminiGenerateInput = (
  provider: "gemini" | "vertex",
  modelId: string,
  input: ModelGenerateInput
) => {
  if (input.providerOptions?.max_tool_calls !== undefined) throw new UnsupportedFeatureError("Gemini max_tool_calls is not verified as an effective hosted-tool limit.");

  for (const tool of Object.values(input.tools ?? {})) {
    if (isHostedToolDefinition(tool) && ["googleSearch", "google_search"].includes(tool.type) && tool.config && typeof tool.config === "object" &&
      ("max_tool_calls" in tool.config || "max_uses" in tool.config)) throw new UnsupportedFeatureError("Gemini Google Search tool-call limits are not verified.");
  }
  if (requiresImplicitCaching(modelId) &&
      (input.providerOptions?.cachedContent !== undefined || input.providerOptions?.cached_content !== undefined)) {
    throw new UnsupportedFeatureError(`Model "${modelId}" supports implicit caching only.`);
  }
  if (usesGeminiLongDecode(modelId)) validateLongDecodeOutputLimit(input.maxTokens);
  const currentProfile = textProfile(modelId);
  if (!currentProfile) {
    return;
  }

  if (input.reasoning?.effort !== undefined && !reasoningEffortsForModel(modelId).includes(input.reasoning.effort)) {
    throw new UnsupportedFeatureError(`Provider "${provider}" does not support reasoning effort "${input.reasoning.effort}" for model "${modelId}".`);
  }
  const providerOptions = input.providerOptions as Record<string, unknown> | undefined;
  const rawConfig = providerOptions?.generationConfig ?? providerOptions?.generation_config;
  const config = rawConfig && typeof rawConfig === "object" ? rawConfig as Record<string, unknown> : {};
  const rawThinking = config.thinkingConfig ?? config.thinking_config ?? providerOptions?.thinkingConfig ?? providerOptions?.thinking_config;
  if (rawThinking && typeof rawThinking === "object") {
    const thinking = rawThinking as Record<string, unknown>;
    const effort = thinking.thinkingLevel ?? thinking.thinking_level;
    if (effort !== undefined && !reasoningEffortsForModel(modelId).some((supported) => supported === String(effort).toLowerCase())) {
      throw new UnsupportedFeatureError(`Provider "${provider}" does not support thinking level "${effort}" for model "${modelId}".`);
    }
    if (thinking.thinkingBudget !== undefined || thinking.thinking_budget !== undefined) {
      throw new UnsupportedFeatureError(`Provider "${provider}" requires thinking levels instead of budgets for model "${modelId}".`);
    }
  }
  const unsupportedControl = firstUnsupportedGenerationControl(
    input.temperature === undefined ? undefined : { temperature: input.temperature },
    providerOptions,
    providerOptions?.generationConfig,
    providerOptions?.generation_config
  );
  if (currentProfile.providerManagedSampling && unsupportedControl) {
    throw new UnsupportedFeatureError(
      `Provider "${provider}" does not support generation control "${unsupportedControl}" for model "${modelId}". ` +
        "Remove temperature, topP/top_p, topK/top_k, candidateCount/candidate_count, and frequency/presence penalties; " +
        "these models use provider-managed sampling."
    );
  }

  if (!currentProfile.assistantPrefill && hasAssistantPrefill(input.messages)) {
    throw new UnsupportedFeatureError(
      `Provider "${provider}" does not support assistant prefill for model "${modelId}".`
    );
  }
};

export const assertCurrentGeminiInteractionBody = (body: Record<string, unknown>) => {
  const modelId = typeof body.model === "string" ? body.model : undefined;
  if (requiresImplicitCaching(modelId) && (body.cachedContent !== undefined || body.cached_content !== undefined)) {
    throw new UnsupportedFeatureError(`Model "${modelId}" supports implicit caching only.`);
  }
  if (modelId === "gemini-omni-1.2-flash") {
    const format = body.response_format as Record<string, unknown> | undefined;
    const duration = format?.duration;
    if (duration !== undefined && (typeof duration !== "string" || !/^(?:[3-9]|1[0-5])s$/.test(duration))) {
      throw new UnsupportedFeatureError("Gemini Omni 1.2 Flash duration must be a whole second from 3s to 15s. Interpolation and extension are limited to 10s by the service.");
    }
    if (body.system_instruction !== undefined || firstUnsupportedGenerationControl(body, body.generation_config)) {
      throw new UnsupportedFeatureError("Gemini Omni 1.2 Flash does not support system instructions or sampling controls.");
    }
  }
  if (modelId === "gemini-4-hydrogen" || usesGeminiLongDecode(modelId)) {
    const config = (body.generation_config ?? body.generationConfig ?? {}) as Record<string, unknown>;
    const effort = config.thinking_level ?? config.thinkingLevel;
    if (effort !== undefined && !reasoningEffortsForModel(modelId).some((supported) => supported === String(effort).toLowerCase())) {
      throw new UnsupportedFeatureError(`Model "${modelId}" supports thinking levels ${reasoningEffortsForModel(modelId).join(", ")}.`);
    }
    if (config.thinking_budget !== undefined || config.thinkingBudget !== undefined) {
      throw new UnsupportedFeatureError(`Model "${modelId}" requires thinking levels instead of budgets.`);
    }
  }
  const currentProfile = modelId ? textProfile(modelId) : undefined;
  if (!currentProfile) {
    return;
  }

  const unsupportedControl = firstUnsupportedGenerationControl(
    body,
    body.generationConfig,
    body.generation_config
  );
  if (currentProfile.providerManagedSampling && unsupportedControl) {
    throw new UnsupportedFeatureError(
      `Provider "gemini" does not support generation control "${unsupportedControl}" for model "${modelId}". ` +
        "Remove temperature, topP/top_p, topK/top_k, candidateCount/candidate_count, and frequency/presence penalties; " +
        "these models use provider-managed sampling."
    );
  }

  if (!currentProfile.assistantPrefill && Array.isArray(body.input)) {
    const latestInput = body.input
      .slice()
      .reverse()
      .find(
        (value) =>
          value !== null &&
          value !== undefined &&
          (typeof value !== "object" || Array.isArray(value) || Object.keys(value as Record<string, unknown>).length > 0)
      );
    if (
      latestInput &&
      typeof latestInput === "object" &&
      !Array.isArray(latestInput) &&
      ((latestInput as Record<string, unknown>).type === "model_output" ||
        (latestInput as Record<string, unknown>).role === "model")
    ) {
      throw new UnsupportedFeatureError(
        `Provider "gemini" does not support model-output prefill for model "${modelId}". Use previousInteractionId for continuation.`
      );
    }
  }
};

export const generationConfig = (modelId: string, input: ModelGenerateInput) => ({
  temperature: input.temperature,
  maxOutputTokens: input.maxTokens,
  ...(input.reasoning
    ? {
        thinkingConfig: mapGenerateContentThinking(modelId, input.reasoning, {
          provider: "gemini", supportsXhigh: textProfile(modelId)?.reasoningEfforts.includes("xhigh")
        })
      }
    : {}),
  ...(input.structuredOutput?.mode === "native"
    ? {
        responseMimeType: "application/json",
        responseSchema: toGenerateContentSchema(toolInputJsonSchema(input.structuredOutput.schema))
      }
    : {})
});
