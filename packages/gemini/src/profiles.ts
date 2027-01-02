/**
 * Beta: Gemini model facts shared by the hosts that serve these models.
 * Each host still owns its capabilities and request validation.
 */
import { UnsupportedFeatureError } from "@zhivex-ai/core/provider";

export const GEMINI_4_NEON = "gemini-4-neon";
export const GEMINI_HELIUM = "gemini-helium";
export const gemini4NeonThinkingLevels = ["low", "medium", "high", "xhigh"] as const;
export const geminiHeliumThinkingLevels = ["minimal", ...gemini4NeonThinkingLevels] as const;
/** Vertex locations that serve Gemini 4 Neon. */
export const gemini4NeonLocations = ["global", "us", "eu"] as const;

/** True for models that continue long outputs across continuation-token segments. */
export const usesGeminiLongDecode = (modelId?: string) =>
  modelId === GEMINI_4_NEON || modelId === GEMINI_HELIUM;
/** True for models that reject explicit context caches. */
export const requiresImplicitCaching = (modelId?: string) =>
  usesGeminiLongDecode(modelId) || modelId === "gemini-4-hydrogen" || modelId === "gemini-4-carbon";

/** Gemini 3, Gemini 4 and Helium select reasoning with thinkingLevel, not thinkingBudget. */
export const usesGeminiThinkingLevel = (modelId: string) => modelId === GEMINI_HELIUM || /^gemini-[34]([.-]|$)/.test(modelId);

/** Build the shared generateContent image settings for Gemini and Vertex. */
export function geminiImageGenerationConfig(
  modelId: string,
  input: { count?: number; outputMimeType?: string; aspectRatio?: string; size?: string },
  config: Record<string, unknown>,
  host: "gemini" | "vertex" = "gemini"
) {
  const base = {
    responseModalities: ["TEXT", "IMAGE"],
    ...(input.count ? { candidateCount: input.count } : {})
  };
  const dimensions = {
    ...(input.aspectRatio ? { aspectRatio: input.aspectRatio } : {}),
    ...(input.size ? { imageSize: input.size } : {})
  };
  if (modelId !== "gemini-nano-banana-3") {
    return {
      ...base,
      ...(input.outputMimeType ? { responseMimeType: input.outputMimeType } : {}),
      ...(input.aspectRatio || input.size ? { imageConfig: dimensions } : {}),
      ...config
    };
  }
  for (const field of ["temperature", "topP", "topK", "seed", "logprobs", "responseLogprobs", "maxOutputTokens"]) {
    if (config[field] !== undefined) throw new UnsupportedFeatureError("Nano Banana 3 does not support " + field + ".");
  }
  const image = config.imageConfig as Record<string, unknown> | undefined;
  const output = image?.imageOutputOptions as Record<string, unknown> | undefined;
  if (config.responseMimeType !== undefined || (host === "gemini" && output !== undefined)) {
    throw new UnsupportedFeatureError("Nano Banana 3 uses imageConfig.background on Gemini and imageOutputOptions on Vertex.");
  }
  const mimeType = input.outputMimeType ?? output?.mimeType;
  if (image?.background === "TRANSPARENT" && mimeType !== undefined && mimeType !== "image/png") {
    throw new UnsupportedFeatureError("Transparent Nano Banana 3 images require PNG.");
  }
  // Gemini v1beta selects the format from the background. Only Vertex accepts imageOutputOptions.
  if (host === "gemini" && mimeType !== undefined &&
      !(image?.background === "TRANSPARENT" && mimeType === "image/png") &&
      !(image?.background === "OPAQUE" && mimeType === "image/jpeg")) {
    throw new UnsupportedFeatureError("Omit outputMimeType on Gemini or use TRANSPARENT for PNG and OPAQUE for JPEG.");
  }
  return {
    ...base, ...config,
    imageConfig: {
      ...image, ...dimensions,
      ...(host === "vertex" && mimeType ? { imageOutputOptions: { ...output, mimeType } } : {})
    }
  };
}
