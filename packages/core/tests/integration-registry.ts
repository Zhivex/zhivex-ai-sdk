import { vertexIntegrationCredentials, vertexIntegrationProfile } from "./vertex-integration-profile.js";
import type { EmbeddingModel, LanguageModel, ProviderAdapter, ReasoningConfig, StructuredOutputMode, ToolChoice } from "../src/index.js";
import { createAnthropic } from "../../anthropic/src/index.js";
import { createAzureOpenAI } from "../../azure-openai/src/index.js";
import { createBedrock } from "../../bedrock/src/index.js";
import { createDeepSeek } from "../../deepseek/src/index.js";
import { createZAI, type ZAIEndpoint } from "../../zai/src/index.js";
import { createGemini } from "../../gemini/src/index.js";
import { createKimi } from "../../kimi/src/index.js";
import { createMeta } from "../../meta/src/index.js";
import { createMiniMax } from "../../minimax/src/index.js";
import { createOllama } from "../../ollama/src/index.js";
import { createOpenAI } from "../../openai/src/index.js";
import { resolveOpenAIModelProfile } from "../../openai/src/model-profiles.js";
import { geminiTextProfiles } from "../../gemini/src/model-profiles.js";
import { createOpenRouter } from "../../openrouter/src/index.js";
import { createQwen, type QwenRegion } from "../../qwen/src/index.js";
import { createVertex } from "../../vertex/src/index.js";
import { createXAI } from "../../xai/src/index.js";

export interface IntegrationLanguageProvider {
  name: string;
  createModel: () => LanguageModel;
  createEmbeddingModel?: () => EmbeddingModel;
  temperature?: number;
  omitTemperature?: boolean;
  supports: {
    streaming: boolean;
    tools: boolean;
    structuredOutputMode?: StructuredOutputMode;
    embeddings: boolean;
    reasoning?: ReasoningConfig;
  };
  textMaxTokens?: number;
  omitTemperatureForReasoning?: boolean;
  toolMaxTokens?: number;
  toolReasoning?: ReasoningConfig;
  reasoningMaxTokens?: number;
  toolChoiceForTool?: (toolName: string) => ToolChoice;
  toolChoiceForStep?: (toolName: string, step: number) => ToolChoice | undefined;
}

export type IntegrationProviderStatusState = "ready" | "skipped_missing_credentials";

export interface IntegrationProviderStatus {
  name: string;
  packageName: string;
  endpoint: string;
  status: IntegrationProviderStatusState;
  credentialRequirements: string[];
  missingRequirements: string[];
  textModelId: string;
  embeddingModelId?: string;
  supports: IntegrationLanguageProvider["supports"];
}

interface CredentialRequirement {
  label: string;
  satisfied: boolean;
}

const envRequirement = (names: string[]): CredentialRequirement => ({
  label: names.join(" or "),
  satisfied: names.some((name) => Boolean(process.env[name]))
});

const createProviderStatus = (input: {
  name: string;
  requirements: CredentialRequirement[];
  textModelId: string;
  embeddingModelId?: string;
  supports: IntegrationLanguageProvider["supports"];
}): IntegrationProviderStatus => {
  const missingRequirements = input.requirements
    .filter((requirement) => !requirement.satisfied)
    .map((requirement) => requirement.label);

  return {
    name: input.name,
    packageName: input.name.startsWith("bedrock-")
      ? "@zhivex-ai/bedrock"
      : `@zhivex-ai/${input.name}`,
    endpoint: providerLogicalEndpoint(input.name),
    status: missingRequirements.length ? "skipped_missing_credentials" : "ready",
    credentialRequirements: input.requirements.map((requirement) => requirement.label),
    missingRequirements,
    textModelId: input.textModelId,
    embeddingModelId: input.embeddingModelId,
    supports: input.supports
  };
};

const openAIApiKey = process.env.OPENAI_API_KEY;
const openAIBaseURL = process.env.OPENAI_BASE_URL;
const openAITextModelId = process.env.OPENAI_INTEGRATION_MODEL ?? "gpt-5.6-luna";
const openAIEmbeddingModelId = process.env.OPENAI_INTEGRATION_EMBEDDING_MODEL ?? "text-embedding-3-small";
const usesModernOpenAIControls = resolveOpenAIModelProfile(openAITextModelId).modern;

const xaiApiKey = process.env.XAI_API_KEY;
const xaiBaseURL = process.env.XAI_BASE_URL;
const xaiTextModelId = process.env.XAI_INTEGRATION_MODEL ?? "grok-4.6";

const metaApiKey = process.env.MODEL_API_KEY;
const metaBaseURL = process.env.META_BASE_URL;
const metaTextModelId = process.env.META_INTEGRATION_MODEL ?? "muse-ember-1.1";

const azureOpenAIApiKey = process.env.AZURE_OPENAI_API_KEY;
const azureOpenAIEndpoint = process.env.AZURE_OPENAI_ENDPOINT;
const azureOpenAIApiVersion = process.env.AZURE_OPENAI_API_VERSION;
const azureOpenAITextModelId = process.env.AZURE_OPENAI_INTEGRATION_MODEL ?? "gpt-5.4-nano";
const azureOpenAIEmbeddingModelId = process.env.AZURE_OPENAI_INTEGRATION_EMBEDDING_MODEL ?? "text-embedding-3-small";

const anthropicApiKey = process.env.ANTHROPIC_API_KEY;
const anthropicAuthToken = process.env.ANTHROPIC_AUTH_TOKEN;
const anthropicBaseURL = process.env.ANTHROPIC_BASE_URL;
const anthropicVersion = process.env.ANTHROPIC_VERSION;
const anthropicTextModelId = process.env.ANTHROPIC_INTEGRATION_MODEL ?? "claude-opus-5";
const anthropicWIFConfigured = Boolean(
  process.env.ANTHROPIC_FEDERATION_RULE_ID &&
  process.env.ANTHROPIC_ORGANIZATION_ID &&
  process.env.ANTHROPIC_SERVICE_ACCOUNT_ID &&
  (process.env.ANTHROPIC_IDENTITY_TOKEN_FILE || process.env.ANTHROPIC_IDENTITY_TOKEN)
);
const anthropicCredentialsConfigured = Boolean(
  anthropicApiKey || anthropicAuthToken || process.env.ANTHROPIC_PROFILE || anthropicWIFConfigured
);
const usesModernAnthropicControls = (modelId: string) =>
  /^(?:claude-opus-4-(?:7|8|9)|claude-opus-[5-9]|claude-(?:sonnet|fable|mythos)-5)(?:[-@]|$)/.test(modelId);
const anthropicModelCapabilities = createAnthropic({
  apiKey: anthropicApiKey ?? "integration-status",
  baseURL: anthropicBaseURL,
  anthropicVersion
})(anthropicTextModelId).capabilities;
const anthropicReasoning = anthropicModelCapabilities.reasoningEfforts?.includes("low")
  ? ({ effort: "low" } satisfies ReasoningConfig)
  : ({ budgetTokens: 1024 } satisfies ReasoningConfig);

const geminiApiKey = process.env.GEMINI_API_KEY ?? process.env.GOOGLE_GENERATIVE_AI_API_KEY;
const geminiBaseURL = process.env.GEMINI_BASE_URL;
const geminiTextModelId = process.env.GEMINI_INTEGRATION_MODEL ?? "gemini-3.7-flash";
const geminiEmbeddingModelId = process.env.GEMINI_INTEGRATION_EMBEDDING_MODEL ?? "gemini-embedding-2";

const openRouterApiKey = process.env.OPENROUTER_API_KEY;
const openRouterBaseURL = process.env.OPENROUTER_BASE_URL;
const openRouterTextModelId = process.env.OPENROUTER_INTEGRATION_MODEL ?? "openai/gpt-4o-mini";

const deepSeekApiKey = process.env.DEEPSEEK_API_KEY;
const deepSeekBaseURL = process.env.DEEPSEEK_BASE_URL;
const deepSeekTextModelId = process.env.DEEPSEEK_INTEGRATION_MODEL ?? "deepseek-v4-flash";

const miniMaxApiKey = process.env.MINIMAX_API_KEY;
const miniMaxTextModelId = process.env.MINIMAX_INTEGRATION_MODEL ?? "MiniMax-M4";

const zaiApiKey = process.env.ZAI_API_KEY;
const zaiBaseURL = process.env.ZAI_BASE_URL;
const zaiEndpoint: ZAIEndpoint = process.env.ZAI_ENDPOINT === "coding" ? "coding" : "general";
const zaiTextModelId = process.env.ZAI_INTEGRATION_MODEL ?? "glm-5.3-flash";
const isZaiGLM53Family = /^glm-5\.3(?:-flash)?$/i.test(zaiTextModelId);

const qwenApiKey = process.env.QWEN_API_KEY ?? process.env.DASHSCOPE_API_KEY;
const qwenBaseURL = process.env.QWEN_BASE_URL;
const qwenWorkspaceId = process.env.QWEN_WORKSPACE_ID;
const qwenRegion = process.env.QWEN_REGION as QwenRegion | undefined;
const qwenTextModelId = process.env.QWEN_INTEGRATION_MODEL ?? "qwen3.7-plus";
const qwenEmbeddingModelId = process.env.QWEN_INTEGRATION_EMBEDDING_MODEL ?? "text-embedding-v4";
const isQwen38ProductionIntegrationModel = /^qwen3\.8-(?:max|flash)$/i.test(qwenTextModelId);

const kimiApiKey = process.env.KIMI_API_KEY ?? process.env.MOONSHOT_API_KEY;
const kimiBaseURL = process.env.KIMI_BASE_URL ?? process.env.MOONSHOT_BASE_URL;
const kimiTextModelId = process.env.KIMI_INTEGRATION_MODEL ?? "kimi-k3";
const isKimiK3Model = /^kimi-k3(?:$|-)/i.test(kimiTextModelId) || /^kimi-k3\.1-pro(?:-highspeed)?$/i.test(kimiTextModelId);

const bedrockRegion = process.env.AWS_REGION;
const bedrockTextModelId = process.env.BEDROCK_INTEGRATION_MODEL ?? "anthropic.claude-haiku-5-5";
const bedrockOpenAIBaseURL = process.env.BEDROCK_OPENAI_BASE_URL;
const bedrockOpenAIApiKey = process.env.BEDROCK_API_KEY ?? process.env.AWS_BEARER_TOKEN_BEDROCK;
const bedrockOpenAITextModelId = process.env.BEDROCK_OPENAI_INTEGRATION_MODEL ?? "openai.gpt-oss-120b-1:0";

const ollamaIntegrationEnabled = process.env.OLLAMA_INTEGRATION === "1";
const ollamaBaseURL = process.env.OLLAMA_HOST;
const ollamaTextModelId = process.env.OLLAMA_INTEGRATION_MODEL ?? "llama3.2";
const ollamaEmbeddingModelId = process.env.OLLAMA_INTEGRATION_EMBEDDING_MODEL ?? "embeddinggemma";
const ollamaReasoningEnabled = /(?:^|[/:-])(?:qwen3(?:\.5)?|gpt-oss|deepseek-(?:r1|v3\.1)|gemma4)(?=$|[/:-])/i.test(ollamaTextModelId);
const ollamaCloudModel = /(?:^|:)(?:cloud|[^:]+-cloud)$/i.test(ollamaTextModelId);
const ollamaDirectCloud = (() => {
  if (!ollamaBaseURL) {
    return false;
  }
  try {
    return new URL(ollamaBaseURL).hostname === "ollama.com";
  } catch {
    return false;
  }
})();

const vertexLocation = process.env.VERTEX_LOCATION ?? process.env.GOOGLE_CLOUD_LOCATION;
const vertexBaseURL = process.env.VERTEX_BASE_URL;
const vertexTextModelId = process.env.VERTEX_INTEGRATION_MODEL ?? "gemini-3.7-flash";
const vertexEmbeddingModelId = process.env.VERTEX_INTEGRATION_EMBEDDING_MODEL ?? "text-embedding-005";

const vertexProfile = vertexIntegrationProfile(vertexTextModelId);
const vertexCredentials = vertexIntegrationCredentials(process.env, vertexProfile.requiresBearer);
const hasVertexCredentials = vertexCredentials.configured;

const providerLogicalEndpoint = (name: string): string => {
  switch (name) {
    case "openai": return openAIBaseURL ? "openai:custom" : "openai:responses";
    case "xai": return xaiBaseURL ? "xai:custom" : "xai:responses";
    case "meta": return metaBaseURL ? "meta:model-api:custom" : "meta:model-api";
    case "azure-openai": return `azure-openai:${azureOpenAIApiVersion ?? "default-api-version"}`;
    case "anthropic": return anthropicBaseURL ? "anthropic:messages:custom" : "anthropic:messages";
    case "gemini": return geminiBaseURL ? "gemini:custom" : "gemini:generativelanguage";
    case "openrouter": return openRouterBaseURL ? "openrouter:custom" : "openrouter:chat-completions";
    case "deepseek": return deepSeekBaseURL ? "deepseek:custom" : "deepseek:model-api";
    case "minimax": return "minimax:chat-completions";
    case "zai": return `zai:${zaiEndpoint}${zaiBaseURL ? ":custom" : ""}`;
    case "qwen": return `qwen:${qwenRegion ?? "international"}${qwenBaseURL ? ":custom" : ""}`;
    case "kimi": return kimiBaseURL ? "kimi:custom" : "kimi:model-api";
    case "bedrock-converse": return `bedrock:converse:${bedrockRegion ?? "default-region"}`;
    case "bedrock-openai": return "bedrock:openai-compatible";
    case "ollama": return ollamaBaseURL ? "ollama:custom" : "ollama:local-default";
    case "vertex": return `vertex:${vertexProfile.requiresBearer ? "partner" : "gemini"}:${vertexTextModelId}:${vertexLocation ?? "global"}${vertexBaseURL ? ":custom" : ""}`;
    default: return `${name}:default`;
  }
};
const openAISupports: IntegrationLanguageProvider["supports"] = {
  streaming: true,
  tools: true,
  structuredOutputMode: "native",
  embeddings: true,
  reasoning: {
    effort: "low"
  }
};
const azureOpenAISupports: IntegrationLanguageProvider["supports"] = openAISupports;
const xaiSupports: IntegrationLanguageProvider["supports"] = {
  streaming: true,
  tools: true,
  structuredOutputMode: "native",
  embeddings: false,
  reasoning: {
    effort: "low"
  }
};
const metaSupports: IntegrationLanguageProvider["supports"] = {
  streaming: true,
  tools: true,
  structuredOutputMode: "native",
  embeddings: false,
  reasoning: {
    effort: "low"
  }
};
const anthropicSupports: IntegrationLanguageProvider["supports"] = {
  streaming: true,
  tools: true,
  structuredOutputMode: anthropicModelCapabilities.structuredOutput ? "native" : "prompted",
  embeddings: false,
  reasoning: anthropicReasoning
};
const isGemini3Model = (modelId: string) => /^gemini-[34]([.-]|$)/.test(modelId);

const createGeminiSupports = (modelId: string): IntegrationLanguageProvider["supports"] => ({
  streaming: true,
  tools: true,
  structuredOutputMode: "native",
  embeddings: true,
  reasoning: isGemini3Model(modelId)
    ? {
        effort: "low"
      }
    : {
        budgetTokens: 256
      }
});
const geminiSupports: IntegrationLanguageProvider["supports"] = createGeminiSupports(geminiTextModelId);
const openRouterSupports: IntegrationLanguageProvider["supports"] = {
  streaming: true,
  tools: true,
  structuredOutputMode: "native",
  embeddings: false,
  reasoning: {
    effort: "low",
    budgetTokens: 256
  }
};
const deepSeekSupports: IntegrationLanguageProvider["supports"] = {
  streaming: true,
  tools: true,
  structuredOutputMode: "native",
  embeddings: false,
  reasoning: {
    effort: "high"
  }
};
const miniMaxSupports: IntegrationLanguageProvider["supports"] = {
  streaming: true,
  tools: true,
  structuredOutputMode: "prompted",
  embeddings: false,
  reasoning: {
    effort: "low"
  }
};
const zaiSupports: IntegrationLanguageProvider["supports"] = {
  streaming: true,
  tools: true,
  structuredOutputMode: "native",
  embeddings: false,
  reasoning: {
    effort: isZaiGLM53Family ? "low" : "high"
  }
};
const qwenSupports: IntegrationLanguageProvider["supports"] = {
  streaming: true,
  tools: true,
  structuredOutputMode: "native",
  embeddings: true,
  reasoning: {
    effort: "low"
  }
};
const kimiSupports: IntegrationLanguageProvider["supports"] = {
  streaming: true,
  tools: true,
  structuredOutputMode: "native",
  embeddings: false,
  reasoning: {
    effort: isKimiK3Model ? "max" : "low"
  }
};
const bedrockConverseSupports: IntegrationLanguageProvider["supports"] = {
  streaming: true,
  tools: true,
  structuredOutputMode: "native",
  embeddings: false
};
const bedrockOpenAISupports: IntegrationLanguageProvider["supports"] = {
  streaming: true,
  tools: true,
  structuredOutputMode: "native",
  embeddings: false,
  reasoning: {
    effort: "low"
  }
};
const ollamaSupports: IntegrationLanguageProvider["supports"] = {
  streaming: true,
  tools: true,
  embeddings: !ollamaDirectCloud,
  ...(ollamaDirectCloud || ollamaCloudModel ? {} : { structuredOutputMode: "native" as const }),
  ...(ollamaReasoningEnabled ? { reasoning: { effort: "low" } } : {})
};
const vertexSupports = vertexProfile.supports;

const openAIRequirements = [envRequirement(["OPENAI_API_KEY"])];
const xaiRequirements = [envRequirement(["XAI_API_KEY"])];
const metaRequirements = [envRequirement(["MODEL_API_KEY"])];
const azureOpenAIRequirements = [
  envRequirement(["AZURE_OPENAI_API_KEY"]),
  envRequirement(["AZURE_OPENAI_ENDPOINT"])
];
const anthropicRequirements: CredentialRequirement[] = [
  {
    label: "ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, ANTHROPIC_PROFILE, or complete Anthropic WIF environment",
    satisfied: anthropicCredentialsConfigured
  }
];
const geminiRequirements = [envRequirement(["GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"])];
const openRouterRequirements = [envRequirement(["OPENROUTER_API_KEY"])];
const deepSeekRequirements = [envRequirement(["DEEPSEEK_API_KEY"])];
const miniMaxRequirements = [envRequirement(["MINIMAX_API_KEY"])];
const zaiRequirements = [envRequirement(["ZAI_API_KEY"])];
const qwenRequirements = [envRequirement(["QWEN_API_KEY", "DASHSCOPE_API_KEY"])];
const kimiRequirements = [envRequirement(["KIMI_API_KEY", "MOONSHOT_API_KEY"])];
const bedrockConverseRequirements: CredentialRequirement[] = [
  {
    label: "AWS_REGION (AWS credentials are also required by the default provider chain)",
    satisfied: Boolean(bedrockRegion)
  }
];
const bedrockOpenAIRequirements = [
  envRequirement(["BEDROCK_OPENAI_BASE_URL"]),
  envRequirement(["BEDROCK_API_KEY", "AWS_BEARER_TOKEN_BEDROCK"])
];
const ollamaRequirements: CredentialRequirement[] = [
  {
    label: "OLLAMA_INTEGRATION=1 (a reachable Ollama service is also required)",
    satisfied: ollamaIntegrationEnabled
  },
  ...(ollamaDirectCloud
    ? [{ label: "OLLAMA_API_KEY for direct ollama.com access", satisfied: Boolean(process.env.OLLAMA_API_KEY) }]
    : [])
];
const vertexRequirements: CredentialRequirement[] = [
  {
    label: vertexCredentials.requirement,
    satisfied: hasVertexCredentials
  }
];

export const integrationProviderStatuses: IntegrationProviderStatus[] = [
  createProviderStatus({
    name: "openai",
    requirements: openAIRequirements,
    textModelId: openAITextModelId,
    embeddingModelId: openAIEmbeddingModelId,
    supports: openAISupports
  }),
  createProviderStatus({
    name: "xai",
    requirements: xaiRequirements,
    textModelId: xaiTextModelId,
    supports: xaiSupports
  }),
  createProviderStatus({
    name: "meta",
    requirements: metaRequirements,
    textModelId: metaTextModelId,
    supports: metaSupports
  }),
  createProviderStatus({
    name: "azure-openai",
    requirements: azureOpenAIRequirements,
    textModelId: azureOpenAITextModelId,
    embeddingModelId: azureOpenAIEmbeddingModelId,
    supports: azureOpenAISupports
  }),
  createProviderStatus({
    name: "anthropic",
    requirements: anthropicRequirements,
    textModelId: anthropicTextModelId,
    supports: anthropicSupports
  }),
  createProviderStatus({
    name: "gemini",
    requirements: geminiRequirements,
    textModelId: geminiTextModelId,
    embeddingModelId: geminiEmbeddingModelId,
    supports: geminiSupports
  }),
  createProviderStatus({
    name: "openrouter",
    requirements: openRouterRequirements,
    textModelId: openRouterTextModelId,
    supports: openRouterSupports
  }),
  createProviderStatus({
    name: "deepseek",
    requirements: deepSeekRequirements,
    textModelId: deepSeekTextModelId,
    supports: deepSeekSupports
  }),
  createProviderStatus({
    name: "minimax",
    requirements: miniMaxRequirements,
    textModelId: miniMaxTextModelId,
    supports: miniMaxSupports
  }),
  createProviderStatus({
    name: "zai",
    requirements: zaiRequirements,
    textModelId: zaiTextModelId,
    supports: zaiSupports
  }),
  createProviderStatus({
    name: "qwen",
    requirements: qwenRequirements,
    textModelId: qwenTextModelId,
    embeddingModelId: qwenEmbeddingModelId,
    supports: qwenSupports
  }),
  createProviderStatus({
    name: "kimi",
    requirements: kimiRequirements,
    textModelId: kimiTextModelId,
    supports: kimiSupports
  }),
  createProviderStatus({
    name: "bedrock-converse",
    requirements: bedrockConverseRequirements,
    textModelId: bedrockTextModelId,
    supports: bedrockConverseSupports
  }),
  createProviderStatus({
    name: "bedrock-openai",
    requirements: bedrockOpenAIRequirements,
    textModelId: bedrockOpenAITextModelId,
    supports: bedrockOpenAISupports
  }),
  createProviderStatus({
    name: "ollama",
    requirements: ollamaRequirements,
    textModelId: ollamaTextModelId,
    embeddingModelId: ollamaEmbeddingModelId,
    supports: ollamaSupports
  }),
  createProviderStatus({
    name: "vertex",
    requirements: vertexRequirements,
    textModelId: vertexTextModelId,
    embeddingModelId: vertexEmbeddingModelId,
    supports: vertexSupports
  })
];

const requireEmbeddingModel = (adapter: ProviderAdapter, modelId: string): EmbeddingModel => {
  if (!adapter.embeddingModel) throw new Error(`Missing embedding factory for integration route ${adapter.name}.`);
  return adapter.embeddingModel(modelId);
};

const allIntegrationLanguageProviders: IntegrationLanguageProvider[] = [
  ...(openAIApiKey
    ? [
        {
          name: "openai",
          createModel: () =>
            createOpenAI({
              apiKey: openAIApiKey,
              baseURL: openAIBaseURL
            })(openAITextModelId),
          createEmbeddingModel: () =>
            requireEmbeddingModel(createOpenAI({
              apiKey: openAIApiKey,
              baseURL: openAIBaseURL
            }), openAIEmbeddingModelId),
          omitTemperature: usesModernOpenAIControls,
          textMaxTokens: usesModernOpenAIControls ? 128 : 32,
          toolMaxTokens: usesModernOpenAIControls ? 256 : 128,
          reasoningMaxTokens: usesModernOpenAIControls ? 256 : 128,
          supports: openAISupports,
          toolChoiceForTool: () => "auto"
        } satisfies IntegrationLanguageProvider
      ]
    : []),
  ...(xaiApiKey
    ? [
        {
          name: "xai",
          createModel: () =>
            createXAI({
              apiKey: xaiApiKey,
              baseURL: xaiBaseURL
            })(xaiTextModelId),
          supports: xaiSupports,
          toolChoiceForTool: (toolName) => ({
            type: "tool",
            toolName
          })
        } satisfies IntegrationLanguageProvider
      ]
    : []),
  ...(metaApiKey
    ? [
        {
          name: "meta",
          createModel: () =>
            createMeta({
              apiKey: metaApiKey,
              baseURL: metaBaseURL
            })(metaTextModelId),
          supports: metaSupports,
          // Generated reasoning can exhaust the shared output budget before text is emitted.
          textMaxTokens: 1024,
          toolMaxTokens: 512,
          reasoningMaxTokens: 512
        } satisfies IntegrationLanguageProvider
      ]
    : []),
  ...(azureOpenAIApiKey && azureOpenAIEndpoint
    ? [
        {
          name: "azure-openai",
          createModel: () =>
            createAzureOpenAI({
              apiKey: azureOpenAIApiKey,
              endpoint: azureOpenAIEndpoint,
              apiVersion: azureOpenAIApiVersion
            })(azureOpenAITextModelId),
          createEmbeddingModel: () =>
            requireEmbeddingModel(createAzureOpenAI({
              apiKey: azureOpenAIApiKey,
              endpoint: azureOpenAIEndpoint,
              apiVersion: azureOpenAIApiVersion
            }), azureOpenAIEmbeddingModelId),
          supports: azureOpenAISupports,
          toolChoiceForTool: (toolName) => ({
            type: "tool",
            toolName
          })
        } satisfies IntegrationLanguageProvider
      ]
    : []),
  ...(anthropicCredentialsConfigured
    ? [
        {
          name: "anthropic",
          createModel: () =>
            createAnthropic({
              baseURL: anthropicBaseURL,
              anthropicVersion
            })(anthropicTextModelId),
          omitTemperature: usesModernAnthropicControls(anthropicTextModelId),
          supports: anthropicSupports,
          // Automatic selection lets the first step call the tool and the
          // follow-up step produce the final answer from its result.
          toolChoiceForTool: () => "auto",
          textMaxTokens: 128,
          omitTemperatureForReasoning: true,
          toolMaxTokens: 1024,
          reasoningMaxTokens: 2048
        } satisfies IntegrationLanguageProvider
      ]
    : []),
  ...(geminiApiKey
    ? [
        {
          name: "gemini",
          createModel: () =>
            createGemini({
              apiKey: geminiApiKey,
              baseURL: geminiBaseURL
            })(geminiTextModelId),
          createEmbeddingModel: () =>
            requireEmbeddingModel(createGemini({
              apiKey: geminiApiKey,
              baseURL: geminiBaseURL
            }), geminiEmbeddingModelId),
          omitTemperature: Object.hasOwn(geminiTextProfiles, geminiTextModelId)
            && geminiTextProfiles[geminiTextModelId]!.providerManagedSampling,
          supports: geminiSupports,
          toolChoiceForTool: (toolName) => ({
            type: "tool",
            toolName
          }),
          // Gemini 3.x counts thinking tokens against maxOutputTokens. The
          // generic 32/64-token integration limits can therefore finish before
          // any visible text or tool call is emitted.
          textMaxTokens: 256,
          toolMaxTokens: 512,
          reasoningMaxTokens: 512
        } satisfies IntegrationLanguageProvider
      ]
    : []),
  ...(openRouterApiKey
    ? [
        {
          name: "openrouter",
          createModel: () =>
            createOpenRouter({
              apiKey: openRouterApiKey,
              baseURL: openRouterBaseURL
            })(openRouterTextModelId),
          supports: openRouterSupports,
          toolChoiceForTool: (toolName) => ({
            type: "tool",
            toolName
          })
        } satisfies IntegrationLanguageProvider
      ]
    : []),
  ...(deepSeekApiKey
    ? [
        {
          name: "deepseek",
          createModel: () =>
            createDeepSeek({
              apiKey: deepSeekApiKey,
              baseURL: deepSeekBaseURL
            })(deepSeekTextModelId),
          omitTemperature: true,
          // Thinking shares the output budget with the visible answer.
          textMaxTokens: 256,
          toolMaxTokens: 256,
          reasoningMaxTokens: 512,
          supports: deepSeekSupports
        } satisfies IntegrationLanguageProvider
      ]
    : []),
  ...(miniMaxApiKey
    ? [
        {
          name: "minimax",
          createModel: () => createMiniMax({ apiKey: miniMaxApiKey })(miniMaxTextModelId),
          // MiniMax M4 fixes sampling, has no forced tool choice and counts
          // reasoning against the output budget.
          omitTemperature: true,
          textMaxTokens: 1024,
          toolMaxTokens: 1024,
          toolReasoning: { effort: "low" },
          reasoningMaxTokens: 1024,
          supports: miniMaxSupports
        } satisfies IntegrationLanguageProvider
      ]
    : []),
  ...(zaiApiKey
    ? [
        {
          name: "zai",
          createModel: () =>
            createZAI({
              apiKey: zaiApiKey,
              baseURL: zaiBaseURL,
              endpoint: zaiEndpoint
            })(zaiTextModelId),
          supports: zaiSupports,
          textMaxTokens: 256,
          toolMaxTokens: 512,
          reasoningMaxTokens: 512
        } satisfies IntegrationLanguageProvider
      ]
    : []),
  ...(qwenApiKey
    ? [
        {
          name: "qwen",
          createModel: () =>
            createQwen({
              apiKey: qwenApiKey,
              baseURL: qwenBaseURL,
              workspaceId: qwenWorkspaceId,
              region: qwenRegion
            })(qwenTextModelId),
          createEmbeddingModel: () =>
            requireEmbeddingModel(createQwen({
              apiKey: qwenApiKey,
              baseURL: qwenBaseURL,
              workspaceId: qwenWorkspaceId,
              region: qwenRegion
            }), qwenEmbeddingModelId),
          // Qwen thinking models need automatic tool selection and enough output
          // budget to emit complete JSON arguments before the follow-up answer.
          ...(isQwen38ProductionIntegrationModel ? { textMaxTokens: 128 } : {}),
          toolMaxTokens: 128,
          ...(isQwen38ProductionIntegrationModel
            ? { toolReasoning: { effort: "none" } satisfies ReasoningConfig }
            : {}),
          ...(isQwen38ProductionIntegrationModel
            ? {
                toolChoiceForStep: (toolName: string, step: number) =>
                  step === 1 ? { type: "tool" as const, toolName } : "auto"
              }
            : {}),
          supports: qwenSupports
        } satisfies IntegrationLanguageProvider
      ]
    : []),
  ...(kimiApiKey
    ? [
        {
          name: "kimi",
          createModel: () =>
            createKimi({
              apiKey: kimiApiKey,
              baseURL: kimiBaseURL
            })(kimiTextModelId),
          temperature: 1,
          supports: kimiSupports,
          toolChoiceForTool: isKimiK3Model
            ? () => "required"
            : (toolName) => ({
                type: "tool",
                toolName
              })
        } satisfies IntegrationLanguageProvider
      ]
    : []),
  ...(bedrockRegion
    ? [
        {
          name: "bedrock-converse",
          createModel: () =>
            createBedrock({
              region: bedrockRegion
            })(bedrockTextModelId),
          supports: bedrockConverseSupports,
          toolChoiceForTool: (toolName) => ({
            type: "tool",
            toolName
          })
        } satisfies IntegrationLanguageProvider
      ]
    : []),
  ...(bedrockOpenAIBaseURL && bedrockOpenAIApiKey
    ? [
        {
          name: "bedrock-openai",
          createModel: () =>
            createBedrock({
              runtime: "openai",
              baseURL: bedrockOpenAIBaseURL,
              apiKey: bedrockOpenAIApiKey
            })(bedrockOpenAITextModelId),
          supports: bedrockOpenAISupports,
          toolChoiceForTool: (toolName) => ({
            type: "tool",
            toolName
          })
        } satisfies IntegrationLanguageProvider
      ]
    : []),
  ...(ollamaIntegrationEnabled
    ? [
        {
          name: "ollama",
          createModel: () =>
            createOllama({
              baseURL: ollamaBaseURL
            })(ollamaTextModelId),
          createEmbeddingModel: () =>
            requireEmbeddingModel(createOllama({
              baseURL: ollamaBaseURL
            }), ollamaEmbeddingModelId),
          supports: ollamaSupports,
          textMaxTokens: 256,
          toolMaxTokens: 512,
          reasoningMaxTokens: 256
        } satisfies IntegrationLanguageProvider
      ]
    : []),
  ...(hasVertexCredentials
    ? [
        {
          name: "vertex",
          createModel: () =>
            createVertex(vertexCredentials.options)(vertexTextModelId),
          createEmbeddingModel: () =>
            createVertex(vertexCredentials.options).embeddingModel(vertexEmbeddingModelId),
          omitTemperature: vertexProfile.omitTemperature,
          supports: vertexSupports,
          toolChoiceForTool: vertexProfile.toolChoiceForTool,
          textMaxTokens: vertexProfile.textMaxTokens,
          toolMaxTokens: vertexProfile.toolMaxTokens,
          reasoningMaxTokens: vertexProfile.reasoningMaxTokens,
          omitTemperatureForReasoning: vertexProfile.omitTemperatureForReasoning
        } satisfies IntegrationLanguageProvider
      ]
    : [])
];

const integrationProviderFilter = process.env.ZHIVEX_INTEGRATION_PROVIDER?.trim();

export const integrationLanguageProviders: IntegrationLanguageProvider[] = integrationProviderFilter
  ? allIntegrationLanguageProviders.filter((provider) => provider.name === integrationProviderFilter)
  : allIntegrationLanguageProviders;
