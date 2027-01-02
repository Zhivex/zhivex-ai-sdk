/**
 * Beta protocol transports for adapters that host the OpenAI Responses or Chat
 * Completions wire format. Hosts own authentication, endpoints, retries and model policy.
 */
import type { ModelGenerateInput } from "@zhivex-ai/core/provider";
import { hasResponsesOnlyTools, toolMetadata } from "./context.js";

export { createResponsesModel, encodeResponsesInput } from "./responses.js";
export { createOpenAIChatCompletionsModel } from "./chat.js";
export type {
  OpenAIChatCompletionsModelOptions,
  OpenAIChatCompletionsPolicy,
  ResponsesExtensions,
  ResponsesInputOptions,
  ResponsesLimits,
  ResponsesMediaPart,
  ResponsesModelOptions,
  ResponsesPolicy,
  ResponsesStreamFailure,
  ResponsesStreamPolicy,
  TransportModel,
  TransportPolicy,
  TransportRequest,
  TransportSend
} from "./types.js";

/** Whether a request uses tools or options that only the Responses API can carry. */
export const requiresResponsesAPI = (
  input: Pick<ModelGenerateInput, "tools" | "providerOptions">,
  toolMetadataNamespace?: string
): boolean =>
  hasResponsesOnlyTools(input.tools, toolMetadata(toolMetadataNamespace)) ||
  (input.providerOptions?.multi_agent as { enabled?: unknown } | undefined)?.enabled === true;
