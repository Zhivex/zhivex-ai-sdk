import {
  type ModelCapabilityPolicyOptions,
  type ModelCapabilityDeclaration,
  withModelCapabilityPolicy
} from "./model-capability-policy.js";
import { isKnownAzureModelFamily } from "./capabilities.js";
import {
  ConfigurationError,
  assertTrustedEndpoint,
  resolveAudioResponseLimits,
  createProviderAdapter,
  type AudioResponseLimits,
  type CallableProviderAdapter,
  type LanguageModel,
  type RealtimeConnectionFactory
} from "@zhivex-ai/core/provider";
import { AzureOpenAIGroundedLanguageModel } from "./grounded.js";
import {
  type AzureAuth,
  rejectCredentialedRedirects,
  type AzurePath,
  encodeAzureDeployment
} from "./http.js";
import { type AzureOpenAILanguageModelOptions, AzureOpenAILanguageModel } from "./language-model.js";
import { AzureOpenAIEmbeddingModel, AzureOpenAITranscriptionModel, AzureOpenAISpeechModel } from "./media.js";
import { AzureOpenAIRealtimeModel } from "./realtime.js";

export {
  azureEntraTokenProvider,
  AzureOpenAIAuthenticationError,
  AzureOpenAIContentFilterError
} from "./http.js";
export type { AzureTokenCredential } from "./http.js";
export {
  azureOpenAIWebSearchTool,
  azureOpenAIFileSearchTool,
  azureOpenAICodeInterpreterTool,
  azureOpenAIToolSearchTool,
  azureOpenAIRemoteMcpTool,
  azureOpenAIMcpApprovalResponse,
  azureOpenAIComputerUseTool,
  azureOpenAIShellTool,
  azureOpenAIApplyPatchTool
} from "./tools.js";
export type {
  AzureOpenAIWebSearchToolConfig,
  AzureOpenAIFileSearchToolConfig,
  AzureOpenAIMcpToolFilter,
  AzureOpenAIMcpAllowedTools,
  AzureOpenAIMcpRequireApproval,
  AzureOpenAIRemoteMcpToolConfig,
  AzureOpenAIComputerUseToolConfig,
  AzureOpenAICodeInterpreterToolConfig,
  AzureOpenAIShellToolConfig,
  AzureOpenAIShellToolInput,
  AzureOpenAIShellToolOutput,
  AzureOpenAIApplyPatchOperation,
  AzureOpenAIApplyPatchToolInput,
  AzureOpenAIApplyPatchToolOutput,
  AzureOpenAIApplyPatchToolConfig,
  AzureOpenAIToolSearchToolConfig,
  AzureOpenAIMcpApprovalRequest,
  AzureOpenAIMcpApprovalResponse,
  AzureOpenAIMcpCall,
  AzureOpenAIMcpListTools,
  AzureOpenAIProviderData
} from "./tools.js";
export type { AzureOpenAILanguageModelOptions } from "./language-model.js";

export interface AzureOpenAIDeploymentConfig {
  /**
   * Base model id used for capabilities, Responses vs Chat, and token-limit fields.
   * The deployment name is still what gets sent as `model` on the v1 API.
   */
  model: string;
  /** Capability declarations for this deployment. They take precedence over `modelCapabilities`. */
  capabilities?: ModelCapabilityDeclaration;
}

const mergeDeclarations = (layers: ModelCapabilityDeclaration[]): ModelCapabilityDeclaration =>
  layers.reduce((merged, layer) => ({
    ...merged,
    ...layer,
    ...(merged.sampling && layer.sampling ? { sampling: { ...merged.sampling, ...layer.sampling } } : {}),
    ...(merged.agentCapabilities && layer.agentCapabilities
      ? { agentCapabilities: { ...merged.agentCapabilities, ...layer.agentCapabilities } }
      : {})
  }), {});

export interface AzureOpenAIProviderOptions extends ModelCapabilityPolicyOptions {
  apiKey?: string;
  /**
   * Entra ID (or other) bearer token factory. Called on every request.
   * Mutually exclusive with `apiKey`. When set, `AZURE_OPENAI_API_KEY` is ignored.
   */
  tokenProvider?: () => string | Promise<string>;
  /** Maps an opaque deployment name to the base model that should drive capabilities and request shape. */
  deployments?: Record<string, AzureOpenAIDeploymentConfig>;
  /**
   * Default retry count for this provider when a call omits `maxRetries`.
   * Azure throttling is common enough that the default is 2. Pass `0` to disable.
   */
  maxRetries?: number;
  endpoint?: string;
  apiVersion?: string;
  fetch?: typeof globalThis.fetch;
  realtimeConnectionFactory?: RealtimeConnectionFactory;
  realtimeURL?: string;
  browserTokenURL?: string;
  responseLimits?: AudioResponseLimits;
  /** Allow non-HTTPS/private or cross-origin credentialed endpoint overrides. Server-side only. */
  allowUnsafeEndpoints?: boolean;
}

const normalizeEndpoint = (endpoint: string) => endpoint.replace(/\/+$/, "");

export const createAzureOpenAI = (
  options: AzureOpenAIProviderOptions = {}
): CallableProviderAdapter<LanguageModel<AzureOpenAILanguageModelOptions>> & {
  rawFetch: typeof globalThis.fetch;
} => {
  if (options.tokenProvider && options.apiKey) {
    throw new ConfigurationError("Azure OpenAI tokenProvider and apiKey are mutually exclusive.");
  }
  const apiKey = options.tokenProvider ? undefined : options.apiKey ?? process.env.AZURE_OPENAI_API_KEY;
  if (!options.tokenProvider && !apiKey) {
    throw new ConfigurationError("Missing Azure OpenAI API key.");
  }
  if (options.maxRetries !== undefined && (!Number.isSafeInteger(options.maxRetries) || options.maxRetries < 0)) {
    throw new ConfigurationError('Azure OpenAI "maxRetries" must be a non-negative safe integer.');
  }
  const auth: AzureAuth = {
    maxRetries: options.maxRetries ?? 2,
    headers: async (extra = {}) => {
      if (options.tokenProvider) {
        const token = await options.tokenProvider();
        if (!token) {
          throw new ConfigurationError("Azure OpenAI token provider returned an empty token.");
        }
        return { ...extra, authorization: `Bearer ${token}` };
      }
      return { ...extra, "api-key": apiKey! };
    }
  };

  const endpoint = options.endpoint ?? process.env.AZURE_OPENAI_ENDPOINT;
  if (!endpoint) {
    throw new ConfigurationError("Missing Azure OpenAI endpoint.");
  }

  const normalizedTrustedEndpoint = assertTrustedEndpoint(endpoint, {
    label: "Azure OpenAI endpoint",
    protocols: ["https"],
    allowUnsafe: options.allowUnsafeEndpoints
  }).toString().replace(/\/+$/, "");
  const trustedHost = new URL(normalizedTrustedEndpoint).hostname;
  const realtimeURL = options.realtimeURL
    ? assertTrustedEndpoint(options.realtimeURL, {
        label: "Azure OpenAI realtimeURL",
        protocols: ["wss"],
        allowedHosts: [trustedHost],
        allowUnsafe: options.allowUnsafeEndpoints
      }).toString()
    : undefined;
  const browserTokenURL = options.browserTokenURL
    ? assertTrustedEndpoint(options.browserTokenURL, {
        label: "Azure OpenAI browserTokenURL",
        protocols: ["https"],
        allowedHosts: [trustedHost],
        allowUnsafe: options.allowUnsafeEndpoints
      }).toString()
    : undefined;
  const apiVersion = options.apiVersion ?? process.env.AZURE_OPENAI_API_VERSION;
  const baseURL = apiVersion
    ? `${normalizedTrustedEndpoint}/openai/deployments/{deployment}?api-version=${encodeURIComponent(apiVersion)}`
    : `${normalizedTrustedEndpoint}/openai/v1`;
  const rawFetch = options.fetch ?? globalThis.fetch;
  const fetcher = rejectCredentialedRedirects(rawFetch);
  const responseLimits = resolveAudioResponseLimits(options.responseLimits);

  const resolveURL = (modelId: string, path: AzurePath) => {
    if (path === "responses") {
      return `${normalizedTrustedEndpoint}/openai/v1/responses`;
    }
    return baseURL.includes("{deployment}")
      ? baseURL.replace("{deployment}", encodeAzureDeployment(modelId)).replace(/\?api-version=.*$/, `/${path}?api-version=${encodeURIComponent(apiVersion!)}`)
      : `${baseURL}/${path}`;
  };
  const baseModelFor = (modelId: string) => options.deployments?.[modelId]?.model ?? modelId;

  const declarations = options.modelCapabilities ?? {};
  const declaredFor = (id: string) => Object.hasOwn(declarations, id) ? declarations[id] : undefined;
  const hasRouteDeclarations = Object.values(options.deployments ?? {}).some((entry) => entry?.capabilities);
  const capabilityRoute = (modelId: string, providerOptions?: { baseModel?: string }) => {
    const override = providerOptions?.baseModel;
    const id = typeof override === "string" && override.trim() ? override.trim() : baseModelFor(modelId);
    const layers = [declaredFor(id), declaredFor(modelId), options.deployments?.[modelId]?.capabilities].filter((layer) => layer !== undefined);
    return { id, declared: layers.length ? mergeDeclarations(layers) : undefined };
  };

  return createProviderAdapter({
    name: "azure-openai",
    languageModel: withModelCapabilityPolicy(options, isKnownAzureModelFamily, (modelId) =>
      new AzureOpenAILanguageModel(modelId, auth, baseURL, fetcher, resolveURL, baseModelFor(modelId)),
      { route: capabilityRoute, hasRouteDeclarations }),
    embeddingModel: (modelId) =>
      new AzureOpenAIEmbeddingModel(modelId, auth, baseURL, fetcher, resolveURL),
    transcriptionModel: (modelId) => new AzureOpenAITranscriptionModel(modelId, auth, resolveURL, fetcher, responseLimits),
    speechModel: (modelId) => new AzureOpenAISpeechModel(modelId, auth, resolveURL, fetcher, responseLimits),
    realtimeModel: (modelId) =>
      new AzureOpenAIRealtimeModel(
        modelId,
        auth,
        normalizedTrustedEndpoint,
        apiVersion,
        fetcher,
        options.realtimeConnectionFactory,
        realtimeURL,
        browserTokenURL,
        options.allowUnsafeEndpoints
      ),
    groundedLanguageModel: (modelId) => new AzureOpenAIGroundedLanguageModel(modelId, auth, resolveURL, fetcher),
    rawFetch
  });
};
