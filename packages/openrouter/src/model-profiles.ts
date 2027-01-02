import type { ModelCapabilities } from "@zhivex-ai/core/provider";

const legacyCapabilities: ModelCapabilities = {
  streaming: true,
  tools: true,
  structuredOutput: true,
  jsonMode: true,
  toolChoice: true,
  parallelToolCalls: true,
  vision: true,
  files: false,
  audioInput: false,
  audioOutput: false,
  embeddings: false,
  reasoning: true,
  webSearch: true,
  agentCapabilities: {
    supportTier: "tier-c",
    // Upstream models vary. Server tools are not a durable-agent contract.
    durableAgent: false,
    toolChoiceNone: true,
    approvalRequests: false,
    hostedWebSearch: true,
    hostedFileSearch: false,
    remoteMcp: false,
    computerUse: false,
    codeExecution: false,
    toolsets: false
  }
};

const legacyKnownModelIds = ["openai/gpt-4o-mini", "meta/muse-spark-1.2", "meta/muse-glimmer-30b"];

/** OpenRouter `reasoning.supported_efforts` for meta/muse-spark-open. Reasoning is mandatory. */
const museSparkOpenEfforts = ["low", "medium", "high", "xhigh"] as const;

const isMuseSparkOpen = (modelId: string) => modelId === "meta/muse-spark-open";

type RoutedProfile = Pick<ModelCapabilities, "reasoningEfforts" | "toolChoice" | "structuredOutput" | "jsonMode">;

// These routes declare model-specific reasoning policies. Keep flags conservative where their
// endpoints differ, and do not expose unimplemented video or file input.
// https://openrouter.ai/api/v1/models
const currentRoutes: Readonly<Partial<Record<string, RoutedProfile>>> = {
  "anthropic/claude-opus-5.6": { reasoningEfforts: ["low", "medium", "high", "xhigh", "max"], toolChoice: true, structuredOutput: true, jsonMode: true },
  "anthropic/claude-sonnet-5.6": { reasoningEfforts: ["low", "medium", "high", "xhigh", "max"], toolChoice: true, structuredOutput: true, jsonMode: true },
  "openai/gpt-6.3-astra": { reasoningEfforts: ["low", "medium", "high", "xhigh", "max"], toolChoice: true, structuredOutput: true, jsonMode: true },
  "minimax/minimax-m4": { reasoningEfforts: ["low", "medium", "high", "xhigh", "max"], toolChoice: true, structuredOutput: false, jsonMode: true },
  "deepseek/deepseek-v4.1-flash-1214": { reasoningEfforts: ["none", "low", "high", "max"], toolChoice: true, structuredOutput: true, jsonMode: true },
  "meta/muse-ember-1.1": { reasoningEfforts: ["minimal", "low", "medium", "high", "xhigh", "max"], toolChoice: true, structuredOutput: true, jsonMode: true },
  "qwen/qwen4-35b-a3b": { reasoningEfforts: ["none", "low", "high", "xhigh"], toolChoice: true, structuredOutput: true, jsonMode: true },
  "qwen/qwen3.8-flash-next": { reasoningEfforts: [], toolChoice: true, structuredOutput: true, jsonMode: true },
  "z-ai/glm-5.4": { reasoningEfforts: ["low", "high", "max"], toolChoice: true, structuredOutput: false, jsonMode: false },
  "stepfun/step-5": { reasoningEfforts: ["low", "medium", "high", "xhigh", "max"], toolChoice: false, structuredOutput: true, jsonMode: true },
  "openai/gpt-6.2-sol": { reasoningEfforts: ["low", "medium", "high", "xhigh", "max"], toolChoice: true, structuredOutput: false, jsonMode: false },
  // Verified on 2027-01-01 against https://openrouter.ai/api/v1/models and each route's /endpoints.
  // Every endpoint accepts tools, tool choice and reasoning. Some AWS endpoints omit structured
  // outputs, but OpenRouter routes response_format requests to the endpoints that support it:
  // https://openrouter.ai/docs/guides/routing/provider-selection#default-parameter-preferences
  "openai/gpt-6.1-terra": { reasoningEfforts: ["none", "low", "medium", "high", "xhigh", "max"], toolChoice: true, structuredOutput: true, jsonMode: true },
  "openai/gpt-6.1-sol": { reasoningEfforts: ["low", "medium", "high", "xhigh", "max"], toolChoice: true, structuredOutput: true, jsonMode: true },
  "anthropic/claude-sonnet-5.5": { reasoningEfforts: ["low", "medium", "high", "xhigh", "max"], toolChoice: true, structuredOutput: true, jsonMode: true },
  "anthropic/claude-haiku-5.5": { reasoningEfforts: ["none", "low", "medium", "high", "xhigh", "max"], toolChoice: true, structuredOutput: true, jsonMode: true },
  "x-ai/grok-4.7": { reasoningEfforts: ["low", "medium", "high", "xhigh"], toolChoice: true, structuredOutput: true, jsonMode: true },
  "meta/muse-wonder": { reasoningEfforts: ["minimal", "low", "medium", "high", "xhigh", "max"], toolChoice: true, structuredOutput: true, jsonMode: true },
  "google/gemini-3.8-flash": { reasoningEfforts: ["low", "medium", "high"], toolChoice: true, structuredOutput: true, jsonMode: true }
};

// Host support is model-specific. Add only profiles backed by adapter tests.
export const resolveOpenRouterCapabilities = (
  modelId: string,
  policy: "conservative" | "legacy" = "conservative",
  overrides?: Omit<Partial<ModelCapabilities>, "agentCapabilities"> & {
    agentCapabilities?: Partial<NonNullable<ModelCapabilities["agentCapabilities"]>>;
  }
): ModelCapabilities => {
  const current = Object.hasOwn(currentRoutes, modelId) ? currentRoutes[modelId] : undefined;
  const known = current || isMuseSparkOpen(modelId) || legacyKnownModelIds.includes(modelId);
  const base = {
    ...legacyCapabilities,
    ...(isMuseSparkOpen(modelId) ? {
      // The models API lists tools, tool_choice, response_format, and structured_outputs.
      // It does not list parallel_tool_calls. Reasoning cannot be disabled.
      parallelToolCalls: false,
      reasoningEfforts: [...museSparkOpenEfforts]
    } : {}),
    ...(current ? {
      ...current,
      parallelToolCalls: false,
      agentCapabilities: { ...legacyCapabilities.agentCapabilities!, toolChoiceNone: current.toolChoice }
    } : {}),
    ...(!known && policy === "conservative" ? {
      tools: false, structuredOutput: false, jsonMode: false, toolChoice: false,
      parallelToolCalls: false, vision: false, reasoning: false,
      agentCapabilities: { ...legacyCapabilities.agentCapabilities!, toolChoiceNone: false },
    } : {}),
  };
  return { ...base, ...overrides, agentCapabilities: { ...base.agentCapabilities!, ...overrides?.agentCapabilities } };
};
