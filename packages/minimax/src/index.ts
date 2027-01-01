import {
  assertTrustedEndpoint, ConfigurationError, createChatCompletionsModel, createProviderAdapter,
  openAICompatibleJsonHeaders, UnsupportedFeatureError,
  type ModelCapabilities, type CallableProviderAdapter, type LanguageModel
} from "@zhivex-ai/core/provider";

export interface MiniMaxProviderOptions {
  apiKey?: string;
  baseURL?: string;
  allowUnsafeEndpoints?: boolean;
  fetch?: typeof globalThis.fetch;
}

const capabilities: ModelCapabilities = {
  streaming: true, tools: true, toolChoice: false, parallelToolCalls: false,
  structuredOutput: false, jsonMode: false, vision: true, files: false,
  audioInput: false, audioOutput: false, embeddings: false, webSearch: false,
  reasoning: true, reasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
  agentCapabilities: {
    supportTier: "tier-c",
    durableAgent: false,
    toolChoiceNone: false,
    approvalRequests: false,
    hostedWebSearch: false,
    hostedFileSearch: false,
    remoteMcp: false,
    computerUse: false,
    codeExecution: false,
    toolsets: false
  }
};

export function createMiniMax(options: MiniMaxProviderOptions = {}): CallableProviderAdapter<LanguageModel> {
  const key = options.apiKey ?? process.env.MINIMAX_API_KEY;
  if (!key) throw new ConfigurationError("Missing MiniMax API key.");
  const baseURL = assertTrustedEndpoint(options.baseURL ?? "https://api.minimax.io/v1", {
    label: "MiniMax baseURL", protocols: ["https"], allowedHosts: ["api.minimax.io"],
    allowUnsafe: options.allowUnsafeEndpoints
  }).toString().replace(/\/+$/, "");
  const request = options.fetch ?? globalThis.fetch;
  return createProviderAdapter({
    name: "minimax",
    languageModel(modelId) {
      if (modelId !== "MiniMax-M4" && modelId !== "MiniMax-M4-Highspeed") {
        throw new UnsupportedFeatureError("Select MiniMax-M4 or MiniMax-M4-Highspeed.");
      }
      return createChatCompletionsModel({
        provider: "minimax", modelId, capabilities: { ...capabilities, reasoningEfforts: [...capabilities.reasoningEfforts!] },
        prepare(input) {
          const extra = { ...input.providerOptions };
          const effort = input.reasoning?.effort ?? extra.reasoning_effort;
          if (input.reasoning?.budgetTokens !== undefined || input.reasoning?.mode || input.reasoning?.context ||
              (effort !== undefined && !capabilities.reasoningEfforts!.some(value => value === effort))) {
            throw new UnsupportedFeatureError("MiniMax M4 reasoning supports low, medium, high, xhigh and max.");
          }
          if ((input.temperature ?? extra.temperature ?? 1) !== 1 || input.topP !== undefined || extra.top_p !== undefined) {
            throw new UnsupportedFeatureError("MiniMax M4 uses fixed sampling.");
          }
          if (input.maxTokens !== undefined) {
            delete extra.max_tokens;
            extra.max_completion_tokens = input.maxTokens;
          }
          return { ...input, reasoning: undefined, maxTokens: undefined, providerOptions: { ...extra, reasoning_effort: effort } };
        },
        send: (body, signal) => request(baseURL + "/chat/completions", {
          method: "POST", redirect: "error", signal,
          headers: openAICompatibleJsonHeaders(key), body: JSON.stringify(body)
        })
      });
    }
  });
}
