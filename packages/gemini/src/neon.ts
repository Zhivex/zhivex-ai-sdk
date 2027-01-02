/**
 * @deprecated Use `@zhivex-ai/gemini/profiles` for model facts and
 * `@zhivex-ai/gemini/transport` for continuation helpers.
 */
import * as profiles from "./profiles.js";
import * as longDecode from "./transport/long-decode.js";

/** @deprecated Use `GEMINI_4_NEON` from `@zhivex-ai/gemini/profiles`. */
export const GEMINI_4_NEON = profiles.GEMINI_4_NEON;

/** @deprecated Use `gemini4NeonThinkingLevels` from `@zhivex-ai/gemini/profiles`. */
export const neonThinkingLevels = profiles.gemini4NeonThinkingLevels;

/** @deprecated Use `gemini4NeonLocations` from `@zhivex-ai/gemini/profiles`. */
export const neonLocations = profiles.gemini4NeonLocations;

/** @deprecated Use `GEMINI_HELIUM` from `@zhivex-ai/gemini/profiles`. */
export const GEMINI_HELIUM = profiles.GEMINI_HELIUM;

/** @deprecated Use `geminiHeliumThinkingLevels` from `@zhivex-ai/gemini/profiles`. */
export const heliumThinkingLevels = profiles.geminiHeliumThinkingLevels;

/** @deprecated Use `usesGeminiLongDecode` from `@zhivex-ai/gemini/profiles`. */
export const usesGeminiLongDecode = profiles.usesGeminiLongDecode;

/** @deprecated Use `requiresImplicitCaching` from `@zhivex-ai/gemini/profiles`. */
export const requiresImplicitCaching = profiles.requiresImplicitCaching;

/** @deprecated Use `LONG_DECODE_SEGMENT_TOKENS` from `@zhivex-ai/gemini/transport`. */
export const NEON_SEGMENT_TOKENS = longDecode.LONG_DECODE_SEGMENT_TOKENS;

/** @deprecated Use `validateLongDecodeOutputLimit` from `@zhivex-ai/gemini/transport`. */
export const validateNeonOutputLimit = longDecode.validateLongDecodeOutputLimit;

/** @deprecated Use `mapLongDecodeMessages` from `@zhivex-ai/gemini/transport`. */
export const mapNeonMessages = longDecode.mapLongDecodeMessages;

/** @deprecated Use `generateLongDecodeContent` from `@zhivex-ai/gemini/transport`. */
export const generateNeonContent = longDecode.generateLongDecodeContent;

/** @deprecated Use `streamLongDecodeContent` from `@zhivex-ai/gemini/transport`. */
export const streamNeonContent = longDecode.streamLegacyLongDecodeContent;

/** @deprecated Use `shouldContinueLongDecodeInteraction` from `@zhivex-ai/gemini/transport`. */
export const shouldContinueNeonInteraction = longDecode.shouldContinueLongDecodeInteraction;

/** @deprecated Use `assertLongDecodeInteraction` from `@zhivex-ai/gemini/transport`. */
export const assertNeonInteraction = longDecode.assertLongDecodeInteraction;

/** @deprecated Use `createLongDecodeInteraction` from `@zhivex-ai/gemini/transport`. */
export const createNeonInteraction = longDecode.createLongDecodeInteraction;

/** @deprecated Use `streamLongDecodeInteraction` from `@zhivex-ai/gemini/transport`. */
export const streamNeonInteraction = longDecode.streamLongDecodeInteraction;
