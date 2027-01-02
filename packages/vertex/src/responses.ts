import { withoutThoughtSummaries } from "./thoughts.js";
import { createResponsesModel } from "@zhivex-ai/openai/transport";
import {
  ConfigurationError, ProviderHTTPError, UnsupportedFeatureError, assertTrustedEndpoint, isCallableToolDefinition, withResponseRetry,
  type LanguageModel, type ModelGenerateInput
} from "@zhivex-ai/core/provider";
import { vertexChatProfile } from "./chat-profiles.js";

// Vertex's Grok Responses contract is stateless, regardless of direct xAI/OpenAI defaults.
// https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/partner-models/grok/responses
const models = new Set([
  "xai/grok-4.6", "xai/grok-4.3", "xai/grok-4.20-reasoning", "xai/grok-4.20-non-reasoning",
  "xai/grok-4.1-fast-reasoning", "xai/grok-4.1-fast-non-reasoning"
]);
const warnings = new Set<string>();
const warnOnce = (message: string) => {
  if (warnings.has(message)) return;
  warnings.add(message);
  console.warn(message);
};
const prepare = (input: ModelGenerateInput): ModelGenerateInput => {
  const options = input.providerOptions ?? {};
  for (const [key, value] of Object.entries(options)) {
    if (value === undefined) continue;
    if (key === "store" && value === false) continue;
    if (key === "parallel_tool_calls" && typeof value === "boolean") continue;
    if (key === "top_p" && typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1) continue;
    throw new UnsupportedFeatureError(`Vertex Grok Responses does not support providerOptions.${key} with this value.`);
  }
  if (input.reasoning !== undefined) throw new UnsupportedFeatureError("Vertex Grok Responses thinking is model-defined; reasoning controls are not exposed.");
  for (const tool of Object.values(input.tools ?? {})) {
    if (!isCallableToolDefinition(tool)) throw new UnsupportedFeatureError("Vertex Grok Responses supports callable functions, not hosted tools.");
    if (Object.keys(tool.metadata ?? {}).some(key => key.startsWith("openai."))) throw new UnsupportedFeatureError("Vertex Grok Responses does not support OpenAI tool metadata.");
  }
  const messages = withoutThoughtSummaries(input.messages);
  for (const message of messages) for (const part of message.parts) {
    if (!["text", "image", "tool-call", "tool-result", "provider-data"].includes(part.type)) {
      throw new UnsupportedFeatureError(`Vertex Grok Responses does not support ${part.type} input.`);
    }
    if (part.type === "provider-data" && part.provider !== "vertex") throw new UnsupportedFeatureError("Vertex Grok Responses requires Vertex provider-data history.");
    if (part.type === "tool-result" && part.toolResult.providerMetadata?.responsesToolType !== undefined) {
      throw new UnsupportedFeatureError("Vertex Grok Responses does not support hosted tool outputs.");
    }
  }
  return { ...input, messages, providerOptions: { ...options, store: false } };
};

export const createVertexResponsesModel = (
  requestedId: string, baseURL: string, fetcher: typeof globalThis.fetch, allowUnsafeEndpoints?: boolean
): LanguageModel => {
  const modelId = requestedId.startsWith("grok-") ? `xai/${requestedId}` : requestedId;
  if (!models.has(modelId)) throw new ConfigurationError("Vertex Responses requires a supported xai/grok model ID.");
  if (!/\/projects\/[^/]+\/locations\/global$/.test(baseURL)) throw new ConfigurationError("Vertex Grok Responses requires a project-scoped global endpoint.");
  const endpoint = `${assertTrustedEndpoint(`${baseURL}/endpoints/openapi`, {
    label: "Vertex Responses baseURL", protocols: ["https"], allowUnsafe: allowUnsafeEndpoints
  }).toString().replace(/\/+$/, "")}/responses`;
  const capabilities = { ...vertexChatProfile(modelId).capabilities, jsonMode: false };
  const transport = createResponsesModel({
    provider: "vertex", modelId, capabilities,
    send: ({ body, signal, retry }) => withResponseRetry(() => fetcher(endpoint, {
      method: "POST", headers: { "content-type": "application/json" }, signal, body: JSON.stringify(body), redirect: "error"
    }), retry, "Vertex Responses"),
    policy: {
      providerLabel: "Vertex Responses",
      onWarning: warnOnce,
      stream: {
        error: ({ kind, pendingToolCalls, event }) => {
          if (pendingToolCalls) return undefined;
          if (kind === "truncated") return new ConfigurationError("Vertex Responses stream ended without a terminal response.");
          if (kind === "error-event") return new ProviderHTTPError("Vertex Responses request failed with status 500.", 500, { responseBody: JSON.stringify(event) });
          return undefined;
        }
      }
    }
  });
  return {
    provider: "vertex", modelId: requestedId, capabilities,
    generate: async (input) => transport.generate(prepare(input)),
    stream: async (input) => transport.stream(prepare(input))
  };
};
