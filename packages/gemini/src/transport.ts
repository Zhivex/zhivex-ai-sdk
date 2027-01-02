/**
 * Beta: shared GenerateContent protocol for hosts that serve Gemini models.
 * Hosts keep authentication, endpoints, retries, capabilities and per-model rules.
 */
export { createGenerateContentModel } from "./transport/model.js";
export type {
  GenerateContentAction, GenerateContentModelOptions, GenerateContentPolicy,
  GenerateContentRequest, GenerateContentStreamObserver
} from "./transport/model.js";
export {
  mapGenerateContentMessages, mapGenerateContentSystemInstruction, mapGenerateContentToolConfig,
  mapGenerateContentTools, toGenerateContentSchema
} from "./transport/messages.js";
export type { GenerateContentMessage, GenerateContentToolOptions } from "./transport/messages.js";
export { mapGenerateContentThinking } from "./transport/reasoning.js";
export type { GenerateContentThinkingOptions } from "./transport/reasoning.js";
export { extractGenerateContentSources, normalizeGenerateContentFinish, parseGenerateContentMessage } from "./transport/response.js";
export type { GenerateContentResponseOptions } from "./transport/response.js";
export { normalizeGenerateContentUsage } from "./transport/usage.js";
export {
  LONG_DECODE_SEGMENT_TOKENS, assertLongDecodeInteraction, createLongDecodeInteraction, generateLongDecodeContent,
  mapLongDecodeMessages, shouldContinueLongDecodeInteraction, streamLongDecodeContent, streamLongDecodeInteraction,
  validateLongDecodeOutputLimit
} from "./transport/long-decode.js";
export {
  googleCodeExecutionTool,
  googleComputerUseTool,
  googleFileSearchTool,
  googleMapsTool,
  googleSearchTool,
  googleUrlContextTool
} from "@zhivex-ai/core/provider-google";
