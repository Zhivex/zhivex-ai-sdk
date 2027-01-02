import { createOpenAIDecisionModel } from "./decision.js";
import { OpenAIRealtimeModel, resolveOpenAIRealtimeHeaders } from "./realtime.js";
import { OpenAIEmbeddingModel, OpenAITranscriptionModel, OpenAISpeechModel } from "./resource-models.js";
import { OpenAIAgentsClient } from "./agents.js";
import { OpenAILiveModel, isOpenAILiveModel } from "./live.js";
import { createOpenAIImageGenerationModel } from "./image-generation.js";
import {
  ConfigurationError,
  assertTrustedEndpoint,
  openWebSocketConnection,
  UnsupportedFeatureError,
  createProviderAdapter,
  withManualRedirect,
  type CallableProviderAdapter,
  type LanguageModel
} from "@zhivex-ai/core/provider";
import { RESPONSES_TOOL_CALL_ERROR_CODE } from "./transport/context.js";
import { OpenAILanguageModel, OpenAIGroundedLanguageModel } from "./language-model.js";
import {
  resolveOpenAIResponseLimits,
  type OpenAIProviderOptions,
  type OpenAILanguageModelOptions
} from "./types.js";

export type {
  OpenAIResponseLimits,
  OpenAIProviderOptions,
  OpenAIRealtimeProviderOptions,
  OpenAIPromptCacheTtl,
  OpenAIPromptCacheOptions,
  OpenAIMultiAgentOptions,
  OpenAIPromptCacheBreakpointData,
  OpenAIResponsesOutputData,
  OpenAIProviderData,
  OpenAIServiceTier,
  OpenAILanguageModelOptions
} from "./types.js";
export {
  openAIWebSearchTool,
  openAIFileSearchTool,
  openAICodeInterpreterTool,
  openAIToolSearchTool,
  openAIProgrammaticToolCallingTool,
  openAIProgrammaticTool,
  openAIRemoteMcpTool,
  openAIMcpApprovalResponse,
  openAIRealtimeMcpApprovalResult,
  openAIPromptCacheBreakpoint,
  openAIComputerUseTool,
  openAIHostedShellTool,
  openAIShellTool,
  openAIApplyPatchTool
} from "./tools.js";
export type {
  OpenAIWebSearchToolConfig,
  OpenAIFileSearchToolConfig,
  OpenAIMcpToolFilter,
  OpenAIMcpAllowedTools,
  OpenAIMcpRequireApproval,
  OpenAIConnectorId,
  OpenAIRemoteMcpToolConfig,
  OpenAIComputerUseToolConfig,
  OpenAICodeInterpreterToolConfig,
  OpenAIShellToolConfig,
  OpenAIHostedShellEnvironment,
  OpenAIHostedShellNetworkPolicy,
  OpenAILocalShellEnvironment,
  OpenAIShellEnvironment,
  OpenAIHostedShellToolConfig,
  OpenAIShellToolInput,
  OpenAIShellToolOutput,
  OpenAIApplyPatchOperation,
  OpenAIApplyPatchToolConfig,
  OpenAIApplyPatchToolInput,
  OpenAIApplyPatchToolOutput,
  OpenAIToolSearchToolConfig,
  OpenAIProgrammaticToolCaller,
  OpenAIProgrammaticToolOptions,
  OpenAIMcpApprovalRequest,
  OpenAIMcpApprovalResponse,
  OpenAIMcpCall,
  OpenAIMcpListTools,
  OpenAIRealtimeMcpMetadata,
  OpenAIRealtimeMcpApprovalResultOptions
} from "./tools.js";

export { openAIComputerTool, OpenAIComputerExecutionError } from "./computer.js";
export type { OpenAIComputerExecutionContext, OpenAIComputerAction, OpenAIComputerSafetyCheck, OpenAIComputerCallInput, OpenAIComputerScreenshotOutput, OpenAIComputerToolConfig } from "./computer.js";

export { OpenAIRealtimeModel, openAIRealtimeMcpMetadataKey } from "./realtime.js";

export { OpenAISpeechModel } from "./resource-models.js";
export type { OpenAICustomVoice, OpenAIRealtimeSession, OpenAIRealtimeSessionConfig, OpenAIRealtimeSessionFor, OpenAIVoice } from "./voice.js";

export { OpenAIAgentsClient } from "./agents.js";
export type { OpenAIAgentSessionInput, OpenAIAgentSession, OpenAIAgentEvent, OpenAIAgentsPage, OpenAIAgentsRequestOptions } from "./agents.js";

export { OpenAILiveModel } from "./live.js";

export const OPENAI_RESPONSES_TOOL_CALL_ERROR_CODE = RESPONSES_TOOL_CALL_ERROR_CODE;

export interface OpenAIProvider extends CallableProviderAdapter<LanguageModel<OpenAILanguageModelOptions>> {
  rawFetch: typeof globalThis.fetch;
  agents: OpenAIAgentsClient;
  /** GA Decisions API. `experimentalDecisionModel` remains a deprecated alias. */
  decisionModel(modelId?: string): import("@zhivex-ai/core").DecisionModel;
  /** @deprecated Decisions is generally available. Use `decisionModel`. */
  experimentalDecisionModel(modelId?: string): import("@zhivex-ai/core").DecisionModel;
  speechModel(modelId: string): OpenAISpeechModel;
  realtimeModel(modelId: string): OpenAIRealtimeModel | OpenAILiveModel;
}

export const createOpenAI = (
  options: OpenAIProviderOptions = {}
): OpenAIProvider => {
  const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new ConfigurationError("Missing OpenAI API key.");
  }

  const baseURL = assertTrustedEndpoint(options.baseURL ?? "https://api.openai.com/v1", {
    label: "OpenAI baseURL",
    protocols: ["https"],
    allowUnsafe: options.allowUnsafeEndpoints
  }).toString().replace(/\/+$/, "");
  const trustedHost = new URL(baseURL).hostname;
  const realtimeURL = options.realtimeURL
    ? assertTrustedEndpoint(options.realtimeURL, {
        label: "OpenAI realtimeURL",
        protocols: ["wss"],
        allowedHosts: [trustedHost],
        allowUnsafe: options.allowUnsafeEndpoints
      }).toString()
    : undefined;
  const browserTokenURL = options.browserTokenURL
    ? assertTrustedEndpoint(options.browserTokenURL, {
        label: "OpenAI browserTokenURL",
        protocols: ["https"],
        allowedHosts: [trustedHost],
        allowUnsafe: options.allowUnsafeEndpoints
      }).toString()
    : undefined;
  const rawFetch = options.fetch ?? globalThis.fetch;
  const fetcher = withManualRedirect(rawFetch);
  const responseLimits = resolveOpenAIResponseLimits(options.responseLimits);

  return createProviderAdapter({
    name: "openai",
    decisionModel: (modelId = "gpt-6-luna") => createOpenAIDecisionModel(modelId, { apiKey, baseURL, fetch: fetcher, allowUnsafeEndpoints: options.allowUnsafeEndpoints }),
    experimentalDecisionModel: (modelId = "gpt-6-luna") => createOpenAIDecisionModel(modelId, { apiKey, baseURL, fetch: fetcher, allowUnsafeEndpoints: options.allowUnsafeEndpoints }),
    languageModel: (modelId) => {
      if (modelId.startsWith("gpt-live-")) throw new UnsupportedFeatureError("GPT-Live is a voice model; use openai.realtimeModel(modelId).");
      return new OpenAILanguageModel(modelId, apiKey, baseURL, fetcher, responseLimits, options);
    },
    embeddingModel: (modelId) => new OpenAIEmbeddingModel(modelId, apiKey, baseURL, fetcher),
    transcriptionModel: (modelId) => new OpenAITranscriptionModel(modelId, apiKey, baseURL, fetcher, responseLimits),
    speechModel: (modelId) => new OpenAISpeechModel(modelId, apiKey, baseURL, fetcher, responseLimits),
    imageGenerationModel: (modelId) =>
      createOpenAIImageGenerationModel({
        modelId,
        apiKey,
        baseURL,
        fetch: fetcher,
        allowUnsafeEndpoints: options.allowUnsafeEndpoints
      }),
    realtimeModel: (modelId) => {
      if (modelId.startsWith("gpt-live-") && !isOpenAILiveModel(modelId)) {
        throw new UnsupportedFeatureError(`Unsupported GPT-Live model "${modelId}". Use gpt-live-1, its dated snapshot, gpt-live-1.1 or gpt-live-1.2.`);
      }
      return isOpenAILiveModel(modelId) ? new OpenAILiveModel(
        modelId, baseURL, (providerOptions) => resolveOpenAIRealtimeHeaders(apiKey, providerOptions),
        options.realtimeConnectionFactory ?? openWebSocketConnection, realtimeURL, options.allowUnsafeEndpoints
      ) : new OpenAIRealtimeModel(
        modelId,
        apiKey,
        baseURL,
        fetcher,
        options.realtimeConnectionFactory,
        realtimeURL,
        browserTokenURL,
        options.allowUnsafeEndpoints
      );
    },
    groundedLanguageModel: (modelId) => new OpenAIGroundedLanguageModel(modelId, apiKey, baseURL, fetcher),
    rawFetch,
    agents: new OpenAIAgentsClient(baseURL, apiKey, fetcher, options.allowUnsafeEndpoints)
  });
};

export * from "./image-generation.js";
