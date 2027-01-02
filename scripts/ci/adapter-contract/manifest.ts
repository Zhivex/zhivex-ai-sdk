// Dependency-free description of the offline contract suite. The report
// generator reads it without loading adapters, which need Vitest aliases.

export const contractSuiteFile = "scripts/ci/adapter-contract.test.ts";

export const contractChecks = {
  generateText: ["maps a text request and response"],
  streamText: ["streams text deltas and a final finish event"],
  tools: ["decodes a tool call", "decodes a streamed tool call", "runs a multi-step tool loop"],
  agent_tool_loop: ["runs a tool loop through the agent runtime"],
  retryAfter: ["exposes Retry-After on the error", "waits for Retry-After before retrying"],
  abort: ["cancels an in-flight request", "cancels an in-flight stream", "cancels an open stream", "does not send after an earlier abort"],
  errors: ["maps a client error without retrying", "maps a server error", "maps a stream error", "retries a server error"]
} as const;

export type ContractCapability = keyof typeof contractChecks;

export const contractCapabilities = Object.keys(contractChecks) as ContractCapability[];

/** Capabilities that only the simulated transport can exercise safely. */
export const transportCapabilities: readonly string[] = ["retryAfter", "abort", "errors"];

// Fixed independently of environment overrides so offline evidence always
// names the model and endpoint that were actually exercised.
const route = (id: string, modelId: string, endpoint: string) => ({ packageName: `@zhivex-ai/${id}`, modelId, endpoint });

export const contractRoutes = {
  openai: route("openai", "gpt-5.6-luna", "openai:responses"),
  xai: route("xai", "grok-4.6", "xai:responses"),
  meta: route("meta", "muse-ember-1.1", "meta:model-api"),
  "azure-openai": route("azure-openai", "gpt-5.4-nano", "azure-openai:default-api-version"),
  anthropic: route("anthropic", "claude-opus-5", "anthropic:messages"),
  gemini: route("gemini", "gemini-3.7-flash", "gemini:generativelanguage"),
  openrouter: route("openrouter", "openai/gpt-4o-mini", "openrouter:chat-completions"),
  deepseek: route("deepseek", "deepseek-v4-flash", "deepseek:model-api"),
  minimax: route("minimax", "MiniMax-M4", "minimax:chat-completions"),
  zai: route("zai", "glm-5.3-flash", "zai:general"),
  qwen: route("qwen", "qwen3.7-plus", "qwen:international"),
  kimi: route("kimi", "kimi-k3", "kimi:model-api"),
  "bedrock-converse": route("bedrock", "anthropic.claude-haiku-5-5", "bedrock:converse:us-east-1"),
  "bedrock-openai": route("bedrock", "openai.gpt-oss-120b-1:0", "bedrock:openai-compatible"),
  ollama: route("ollama", "llama3.2", "ollama:local-default"),
  vertex: route("vertex", "gemini-3.7-flash", "vertex:gemini:gemini-3.7-flash:global")
};

export type ContractRouteName = keyof typeof contractRoutes;
export const contractRouteNames = Object.keys(contractRoutes) as ContractRouteName[];

export const contractSuiteTitle = (name: string, capability: string) => `adapter contract ${name} ${capability}`;
