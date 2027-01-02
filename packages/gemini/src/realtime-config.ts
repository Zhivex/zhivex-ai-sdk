import {
  isGemini4LiveModel,
  isGeminiLiveTranslateModel,
  isGeminiLiveTranscribeModel
} from "./capabilities.js";
import { UnsupportedFeatureError, toToolSet, type RealtimeSessionConfig } from "@zhivex-ai/core/provider";
import { rejectObjectVoice } from "./media-utils.js";
import { mapTools } from "./shared.js";

const mapRealtimeProviderOptions = (providerOptions: Record<string, unknown> | undefined) =>
  providerOptions
    ? Object.fromEntries(
        Object.entries(providerOptions).filter(
          ([key]) =>
            ![
              "headers",
              "realtime_url",
              "realtime_query",
              "access_token",
              "accessToken",
              "apiVersion",
              "api_version",
              "translationConfig"
            ].includes(key)
        )
      )
    : {};

const isGemini38LiveModel = (modelId: string) => /^gemini-3\.8-live(?:-extended-thinking)?$/i.test(modelId.trim());
export const isGemini38ThinkingModel = (modelId: string) => modelId.trim().toLowerCase() === "gemini-3.8-live-extended-thinking";

const isGemini31FlashLiveModel = (modelId: string) => /^gemini-3\.1-flash-live(?:-preview)?$/i.test(modelId.trim());

export const geminiRealtimeURL = (baseURL: string, apiKey: string, providerOptions?: Record<string, unknown>) => {
  const override = providerOptions?.realtime_url;
  if (typeof override === "string" && override) {
    return override;
  }

  const url = new URL(baseURL);
  url.protocol = url.protocol === "https:" ? "wss:" : url.protocol === "http:" ? "ws:" : url.protocol;
  const apiVersion = providerOptions?.apiVersion ?? providerOptions?.api_version ?? "v1beta";
  url.pathname = `/ws/google.ai.generativelanguage.${String(apiVersion)}.GenerativeService.BidiGenerateContent`;
  const extraQuery = providerOptions?.realtime_query;
  if (extraQuery && typeof extraQuery === "object" && !Array.isArray(extraQuery)) {
    for (const [key, value] of Object.entries(extraQuery as Record<string, unknown>)) {
      if (value != null) {
        url.searchParams.set(key, String(value));
      }
    }
  }
  const accessToken = providerOptions?.access_token ?? providerOptions?.accessToken;
  if (typeof accessToken === "string" && accessToken) {
    url.searchParams.set("access_token", accessToken);
  } else {
    url.searchParams.set("key", apiKey);
  }
  return url.toString();
};

export const geminiRealtimeHeaders = (providerOptions?: Record<string, unknown>) =>
  typeof providerOptions?.headers === "object" && providerOptions.headers && !Array.isArray(providerOptions.headers)
    ? Object.fromEntries(
        Object.entries(providerOptions.headers as Record<string, unknown>).map(([key, value]) => [key, String(value)])
      )
    : {};

const mapRealtimeTranscriptionConfig = (value: boolean | Record<string, unknown> | undefined) => {
  if (value === true) {
    return {};
  }
  return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
};

export const isGemini4LiveBackgroundReasoning = (modelId: string, config: RealtimeSessionConfig) =>
  isGemini4LiveModel(modelId) && ["low", "medium", "high"].some((effort) => effort === config.reasoning?.effort);

const mapRealtimeThinkingConfig = (config: RealtimeSessionConfig, modelId: string) => {
  if (!config.reasoning) {
    return undefined;
  }

  const thinkingConfig = {
    ...(config.reasoning.effort ? { thinkingLevel: isGemini4LiveModel(modelId) ? config.reasoning.effort.toUpperCase() : config.reasoning.effort } : {}),
    ...(config.reasoning.budgetTokens !== undefined ? { thinkingBudget: config.reasoning.budgetTokens } : {}),
    ...(config.reasoning.includeThoughts !== undefined ? { includeThoughts: config.reasoning.includeThoughts } : {})
  };
  return Object.keys(thinkingConfig).length ? thinkingConfig : undefined;
};

export const isGemini4LiveTranslateModel = (modelId: string) => modelId.trim().toLowerCase() === "gemini-4-live-translate";

const mapRealtimeTranslationConfig = (config: RealtimeSessionConfig, modelId: string) => {
  const providerTranslationConfig =
    config.providerOptions &&
    typeof config.providerOptions.translationConfig === "object" &&
    config.providerOptions.translationConfig &&
    !Array.isArray(config.providerOptions.translationConfig)
      ? (config.providerOptions.translationConfig as Record<string, unknown>)
      : {};

  const translationConfig = {
    ...providerTranslationConfig,
    ...(config.translation?.targetLanguage ? { targetLanguageCode: config.translation.targetLanguage } : {}),
    ...(!isGemini4LiveTranslateModel(modelId) && config.translation?.sourceLanguage ? { sourceLanguageCode: config.translation.sourceLanguage } : {})
  };

  return Object.keys(translationConfig).length ? translationConfig : undefined;
};

const assertGeminiRealtimeTranslateConfig = (config: RealtimeSessionConfig, modelId: string) => {
  if (!isGeminiLiveTranslateModel(modelId)) {
    return;
  }

  if (config.mode && config.mode !== "translation") {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" only supports realtime translation mode.`
    );
  }

  if (!config.translation?.targetLanguage) {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" requires "translation.targetLanguage".`
    );
  }

  const tools = toToolSet(config.tools);
  if (tools && Object.keys(tools).length > 0) {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" does not support realtime tools.`
    );
  }

  if (config.reasoning) {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" does not support realtime reasoning.`
    );
  }

  if (isGemini4LiveTranslateModel(modelId)) {
    const raw = config.providerOptions;
    if (config.translation?.sourceLanguage) {
      throw new UnsupportedFeatureError("Gemini 4 Live Translate detects the source language automatically.");
    }
    if (raw?.tools !== undefined || raw?.generationConfig !== undefined || raw?.generation_config !== undefined) {
      throw new UnsupportedFeatureError("Configure Gemini 4 Live Translate through the shared session fields.");
    }
  } else if (config.instructions || config.translation?.instructions) {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" does not support realtime system instructions.`
    );
  }
};

const assertGeminiRealtimeTranscribeConfig = (config: RealtimeSessionConfig, modelId: string) => {
  if (!isGeminiLiveTranscribeModel(modelId)) {
    return;
  }

  if (config.mode && config.mode !== "transcription") {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" only supports realtime transcription mode.`
    );
  }
  if (config.voice || config.outputAudioTranscription) {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" produces text transcripts and does not support audio output.`
    );
  }
  if (config.translation) {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" does not support realtime translation.`
    );
  }
  const tools = toToolSet(config.tools);
  if (tools && Object.keys(tools).length > 0) {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" does not support realtime tools.`
    );
  }
  if (config.reasoning || config.instructions) {
    throw new UnsupportedFeatureError(
      `Model "gemini/${modelId}" does not support reasoning or system instructions.`
    );
  }
};

export const assertGeminiRealtimeConfig = (config: RealtimeSessionConfig, modelId: string) => {
  rejectObjectVoice(config.voice);
  assertGeminiRealtimeTranslateConfig(config, modelId);
  assertGeminiRealtimeTranscribeConfig(config, modelId);

  if (config.toolChoice !== undefined && !["auto", "none"].includes(String(config.toolChoice))) {
    throw new UnsupportedFeatureError(
      "Gemini Live supports automatic tool selection or tool disabling, but not required or named tool choice."
    );
  }

  if (isGemini4LiveModel(modelId)) {
    const { effort, budgetTokens, includeThoughts } = config.reasoning ?? {};
    if ((effort !== undefined && !["minimal", "low", "medium", "high"].includes(effort)) || budgetTokens !== undefined) {
      throw new UnsupportedFeatureError("Gemini 4 Live supports minimal, low, medium, or high effort, not thinking budgets.");
    }
    if (includeThoughts === true && !isGemini4LiveBackgroundReasoning(modelId, config)) {
      throw new UnsupportedFeatureError("Gemini 4 Live thought summaries require low, medium, or high effort.");
    }
    const raw = config.providerOptions;
    if (raw?.tools !== undefined || raw?.generationConfig !== undefined || raw?.generation_config !== undefined) {
      throw new UnsupportedFeatureError("Configure Gemini 4 Live tools and reasoning through the shared session fields.");
    }
  }

  if (isGemini38LiveModel(modelId)) {
    const raw = config.providerOptions as Record<string, any> | undefined;
    const reasoning = config.reasoning;
    const level = reasoning?.effort ?? raw?.generationConfig?.thinkingConfig?.thinkingLevel;
    const budget = reasoning?.budgetTokens ?? raw?.generationConfig?.thinkingConfig?.thinkingBudget;
    if (budget !== undefined || (level !== undefined &&
      (!isGemini38ThinkingModel(modelId) || !["low", "medium", "high"].includes(level)))) {
      throw new UnsupportedFeatureError("Gemini 3.8 Live does not accept thinking budgets; only Extended Thinking accepts low, medium, or high effort.");
    }
    if (raw?.tools !== undefined || raw?.generationConfig !== undefined || raw?.generation_config !== undefined) {
      throw new UnsupportedFeatureError("Configure Gemini 3.8 Live tools and reasoning through the shared session fields.");
    }
  }
  if (!isGemini31FlashLiveModel(modelId)) {
    return;
  }

  if (config.affectiveDialog !== undefined) {
    throw new UnsupportedFeatureError(
      'Model "gemini/gemini-3.1-flash-live-preview" does not support realtime affectiveDialog.'
    );
  }

  if (config.proactiveAudio !== undefined) {
    throw new UnsupportedFeatureError(
      'Model "gemini/gemini-3.1-flash-live-preview" does not support realtime proactiveAudio.'
    );
  }
};

const mapLiveTools = (config: RealtimeSessionConfig, modelId: string) => {
  const tools = mapTools(toToolSet(config.tools));
  if (!isGemini38LiveModel(modelId) && !isGemini4LiveBackgroundReasoning(modelId, config)) return tools;
  return tools?.map((entry) => "functionDeclarations" in entry ? {
    ...entry,
    functionDeclarations: (entry.functionDeclarations as Record<string, unknown>[]).map((declaration) => ({
      ...declaration, behavior: "NON_BLOCKING"
    }))
  } : entry);
};

export const geminiRealtimeSetup = (config: RealtimeSessionConfig, modelId: string) => {
  const translationConfig = mapRealtimeTranslationConfig(config, modelId);
  const thinkingConfig = mapRealtimeThinkingConfig(config, modelId);
  const translate4 = isGemini4LiveTranslateModel(modelId);
  const instructions = translate4 ? config.translation?.instructions ?? config.instructions : config.instructions;
  return {
    setup: {
      model: `models/${modelId}`,
      generationConfig: {
        responseModalities: [isGeminiLiveTranscribeModel(modelId) ? "TEXT" : "AUDIO"],
        ...(config.voice
          ? {
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: config.voice
                  }
                }
              }
            }
          : {}),
        ...(thinkingConfig ? { thinkingConfig } : {}),
        ...(translate4 && translationConfig ? { translationConfig } : {})
      },
      ...(!translate4 && translationConfig ? { translationConfig } : {}),
      ...(mapRealtimeTranscriptionConfig(
        config.inputAudioTranscription ??
          (config.inputTranscription || isGeminiLiveTranscribeModel(modelId) ? true : undefined)
      )
        ? {
            inputAudioTranscription: mapRealtimeTranscriptionConfig(
              config.inputAudioTranscription ??
                (config.inputTranscription || isGeminiLiveTranscribeModel(modelId) ? true : undefined)
            )
          }
        : {}),
      ...(mapRealtimeTranscriptionConfig(config.outputAudioTranscription)
        ? { outputAudioTranscription: mapRealtimeTranscriptionConfig(config.outputAudioTranscription) }
        : {}),
      ...(config.mediaResolution ? { mediaResolution: config.mediaResolution } : {}),
      ...(config.affectiveDialog !== undefined ? { enableAffectiveDialog: config.affectiveDialog } : {}),
      ...(config.proactiveAudio !== undefined ? { proactivity: { proactiveAudio: config.proactiveAudio } } : {}),
      ...(instructions
        ? {
            systemInstruction: {
              parts: [{ text: instructions }]
            }
          }
        : {}),
      ...(config.toolChoice !== "none" && mapLiveTools(config, modelId)
        ? { tools: mapLiveTools(config, modelId) }
        : {}),
      ...mapRealtimeProviderOptions(config.providerOptions as Record<string, unknown> | undefined)
    }
  };
};
