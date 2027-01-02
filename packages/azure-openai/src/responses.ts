import {
  ConfigurationError,
  ProviderToolCallError,
  UnsupportedFeatureError,
  isCallableToolDefinition,
  warnIgnoredCallOption,
  type ModelGenerateInput,
  type ModelMessage,
  type ProviderOptions,
  type ProviderToolCallErrorReason,
  type TokenUsage,
  type ToolDefinition
} from "@zhivex-ai/core/provider";
import {
  createResponsesModel,
  encodeResponsesInput,
  type ResponsesPolicy,
  type ResponsesStreamFailure,
  type TransportSend
} from "@zhivex-ai/openai/transport";
import { modelCapabilities, supportsAzureOpenAIHostedHarnessTools } from "./capabilities.js";

export const azureOpenAIResponsesToolMetadataKey = "azure-openai.responses_tool_type";

export const azureOpenAILocalResponsesToolType = (tool: ToolDefinition) => {
  const type = tool.metadata?.[azureOpenAIResponsesToolMetadataKey];
  return typeof type === "string" ? type : undefined;
};

const asRecord = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

const assertResponsesToolsSupported = (modelId: string, tools: ModelGenerateInput["tools"]) => {
  const currentCapabilities = modelCapabilities(modelId).agentCapabilities;
  for (const definition of Object.values(tools ?? {})) {
    const type = isCallableToolDefinition(definition) ? azureOpenAILocalResponsesToolType(definition) : definition.type;
    if (type === "tool_search" && !currentCapabilities?.toolSearch) {
      throw new UnsupportedFeatureError(`Provider "azure-openai" model "${modelId}" does not support the Responses tool_search tool.`);
    }
    if (type === "computer_use_preview" && !currentCapabilities?.computerUse) {
      throw new UnsupportedFeatureError(`Provider "azure-openai" model "${modelId}" does not support the Responses computer_use tool.`);
    }
    if ((type === "shell" || type === "apply_patch") && !supportsAzureOpenAIHostedHarnessTools(modelId)) {
      throw new UnsupportedFeatureError(`Provider "azure-openai" model "${modelId}" does not support the Responses ${type} tool.`);
    }
  }
};

const diagnosticCode = (reason: ProviderToolCallErrorReason) =>
  reason === "response_failed" ? "AZURE_OPENAI_RESPONSE_FAILED"
    : reason === "stream_truncated" ? "AZURE_OPENAI_STREAM_INTERRUPTED"
      : "AZURE_OPENAI_MALFORMED_TOOL_USE";

const streamError = ({ kind, effectsPossible, cause }: ResponsesStreamFailure): Error | undefined => {
  const error = kind === "truncated" ? new ConfigurationError("Azure OpenAI response stream ended without a terminal event.")
    : kind === "invalid-json" ? new ConfigurationError("Azure OpenAI response stream event was not valid JSON.", { cause })
      : kind === "error-event" ? new ConfigurationError("Azure OpenAI reported a response stream error.")
        : cause;
  if (error instanceof ProviderToolCallError || !effectsPossible) {
    // Undefined rethrows the original read failure.
    return kind === "interrupted" ? undefined : error as Error;
  }
  return new ProviderToolCallError({
    provider: "azure-openai",
    transport: "responses",
    diagnosticCode: "AZURE_OPENAI_STREAM_INTERRUPTED",
    reason: "stream_truncated",
    retryable: false,
    effectsPossible: true,
    cause: error
  });
};

const inputPolicy = {
  providerLabel: "Azure OpenAI",
  toolMetadataNamespace: "azure-openai",
  extensions: { computerCalls: false, hostedImages: false, programmaticToolCalling: false, multiAgent: false },
  inferToolTypeFromName: true,
  // Azure documents `output_text` only inside complete output items with `id` and `status`.
  assistantTextFormat: "string",
  normalizeShellOutput: true
} satisfies ResponsesPolicy;

const azureData = (part: ModelMessage["parts"][number]) =>
  part.type === "provider-data" && part.provider === "azure-openai" ? asRecord(part.data) : undefined;

/**
 * Earlier releases stored reasoning items without the output they belong to and never sent
 * them back. Without encrypted content such an item only refers to server state that may be gone.
 */
const replayableHistory = (messages: ModelMessage[]) => messages.map((message) => {
  if (message.role !== "assistant" || message.parts.some((part) => azureData(part)?.type === "responses_output")) {
    return message;
  }
  const parts = message.parts.filter((part) => {
    const data = azureData(part);
    return data?.type !== "reasoning" || (typeof data.encrypted_content === "string" && data.encrypted_content.length > 0);
  });
  return parts.length === message.parts.length ? message : { ...message, parts };
});

const credentialHeaders = new Set(["api-key", "ocp-apim-subscription-key"]);

/** Per-call headers that cannot replace the configured credentials. */
export const azureResponsesHeaders = (headers: Record<string, string>) => ({
  ...Object.fromEntries(Object.entries(headers).filter(([name]) => !credentialHeaders.has(name.toLowerCase()))),
  "content-type": "application/json"
});

const bodyOptionsFor = (resolvedModel: string, input: ModelGenerateInput, options: Record<string, unknown>) => {
  assertResponsesToolsSupported(resolvedModel, input.tools);
  const { baseModel: _baseModel, reasoning_effort: effort, max_completion_tokens: _max, ...body } = options;
  if (effort !== undefined) {
    body.reasoning = { ...asRecord(body.reasoning), effort };
  }
  // The public option type documents the Chat Completions shape.
  const choice = asRecord(body.tool_choice);
  const name = asRecord(choice?.function)?.name;
  if (choice?.type === "function" && choice.name === undefined && typeof name === "string") {
    body.tool_choice = { type: "function", name };
  }
  return body;
};

export const createAzureResponsesModel = <T extends ProviderOptions>(
  modelId: string,
  resolvedModel: string,
  send: TransportSend,
  mapUsage: (usage: Record<string, any> | undefined) => TokenUsage | undefined
) => {
  const transport = createResponsesModel<T>({
    provider: "azure-openai",
    modelId,
    capabilities: modelCapabilities(resolvedModel),
    send,
    policy: {
      ...inputPolicy,
      acceptedHostedToolProviders: ["openai"],
      capabilityChecks: "none",
      prepareRequest: (input, options) => bodyOptionsFor(resolvedModel, input, options),
      mapUsage,
      mapIncompleteDetails: true,
      toolCallDiagnosticCode: diagnosticCode,
      retryableToolCallErrors: false,
      stream: {
        finishBeforeFailure: true,
        endAtTerminalEvent: true,
        hostedItemsImplyEffects: true,
        error: streamError
      }
    }
  });
  const prepare = (input: ModelGenerateInput<T>): ModelGenerateInput<T> => {
    // Core's once-per-provider notices, shared with the warning it emits for these options.
    const { seed, stopSequences, ...rest } = input;
    if (seed !== undefined) warnIgnoredCallOption("azure-openai", "seed", "The Responses API does not accept seed.");
    if (stopSequences !== undefined) {
      warnIgnoredCallOption("azure-openai", "stopSequences", "The Responses API does not accept stop sequences.");
    }
    return { ...rest, messages: replayableHistory(input.messages) };
  };
  return {
    generate: (input: ModelGenerateInput<T>) => transport.generate(prepare(input)),
    stream: (input: ModelGenerateInput<T>) => transport.stream(prepare(input))
  };
};

export const azureResponsesInput = (modelId: string, messages: ModelMessage[]) =>
  encodeResponsesInput(replayableHistory(messages), { provider: "azure-openai", modelId, policy: inputPolicy });

/** Raw REST responses may omit the `output_text` convenience field. */
export const azureResponsesText = (json: any): string => {
  if (typeof json.output_text === "string") return json.output_text;
  const output: any[] = Array.isArray(json.output) ? json.output : [];
  return output
    .filter((item) => item?.type === "message" && Array.isArray(item.content))
    .flatMap((item) => item.content)
    .map((content: any) => (typeof content?.text === "string" ? content.text : ""))
    .join("");
};
