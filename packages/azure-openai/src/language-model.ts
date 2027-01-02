import { modelCapabilities, isAzureAstraModel, isKnownAzureModelFamily } from "./capabilities.js";
import { azureResponsesHeaders, createAzureResponsesModel } from "./responses.js";
import {
  UnsupportedFeatureError,
  normalizeFinishReason,
  streamChatCompletions,
  withTimeoutSignal,
  type GenerateResult,
  type LanguageModel,
  type ModelCapabilities,
  type ModelGenerateInput,
  type StreamEvent
} from "@zhivex-ai/core/provider";
import {
  mapMessages,
  hasResponsesOnlyTools,
  mapTools,
  mapToolChoice,
  mapStructuredOutput,
  mapReasoning,
  chatTokenFields,
  azureBodyOptions,
  parseAssistantMessage
} from "./chat.js";
import { type AzureAuth, sendAzure, azureUsage, parseJson, type AzurePath } from "./http.js";

export interface AzureOpenAILanguageModelOptions {
  /** Explicitly select Responses for opaque deployment names. */
  apiMode?: "auto" | "chat" | "responses";
  /**
   * Base model id when `modelId` is an opaque deployment name.
   * Overrides the provider `deployments` map for request shape on this call.
   * Reasoning validation uses it when core calls `resolveCapabilities`.
   * Core 1.30.1 does not, so set `deployments` for those checks.
   */
  baseModel?: string;
  top_p?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  stop?: string | string[];
  seed?: number;
  user?: string;
  /** Responses also accepts the flat `{ type: "function", name }` form and converts the nested one. */
  tool_choice?: "none" | "auto" | "required" | { type: "function"; function: { name: string } } | { type: "function"; name: string };
  /** Responses only. `false` replays earlier output items instead of sending `previous_response_id`. */
  store?: boolean;
  /** Responses only. Sent as request headers; credential headers are ignored. */
  headers?: Record<string, string>;
  [key: string]: unknown;
}

const warnedDeployments = new Set<string>();

const noteOpaqueDeployment = (deployment: string, resolvedModel: string) => {
  if (
    resolvedModel !== deployment ||
    isKnownAzureModelFamily(deployment) ||
    warnedDeployments.has(deployment) ||
    !deployment ||
    deployment === "." ||
    deployment === ".." ||
    /[\\/?#\s]/.test(deployment)
  ) {
    return;
  }
  warnedDeployments.add(deployment);
  console.warn(
    `Azure OpenAI deployment "${deployment}" does not match a known model id. Pass deployments or providerOptions.baseModel so capabilities and token limits are not inferred from the deployment name.`
  );
};

const useAzureResponses = (modelId: string, input: ModelGenerateInput) => {
  const options = input.providerOptions ?? {};
  if (isAzureAstraModel(modelId)) {
    const effort = input.reasoning?.effort ?? options.reasoning_effort ?? (options.reasoning as { effort?: string } | undefined)?.effort;
    if (effort !== undefined && !["low", "medium", "high", "xhigh", "max"].includes(String(effort))) {
      throw new UnsupportedFeatureError(`Azure GPT-6 Astra does not support reasoning effort "${effort}".`);
    }
    if (input.temperature !== undefined || input.topP !== undefined || options.temperature !== undefined || options.top_p !== undefined) {
      throw new UnsupportedFeatureError("Azure GPT-6 Astra does not support temperature or top_p.");
    }
    if (options.apiMode === "chat" && Object.keys(input.tools ?? {}).length) {
      throw new UnsupportedFeatureError("Azure GPT-6 Astra tool calling requires Responses.");
    }
  }
  const required = hasResponsesOnlyTools(input.tools);
  if (options.apiMode === "chat" && required) {
    throw new UnsupportedFeatureError("Responses-only tools cannot use Azure Chat Completions.");
  }
  return options.apiMode === "responses" || required || (isAzureAstraModel(modelId) && options.apiMode !== "chat");
};

export class AzureOpenAILanguageModel implements LanguageModel<AzureOpenAILanguageModelOptions> {
  readonly provider = "azure-openai";
  readonly capabilities: ModelCapabilities;

  constructor(
    readonly modelId: string,
    private readonly auth: AzureAuth,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly resolveURL: (modelId: string, path: AzurePath) => string,
    private readonly baseModel: string
  ) {
    this.capabilities = modelCapabilities(baseModel);
  }

  resolveCapabilities(input: { providerOptions?: { baseModel?: string; apiMode?: string } }) {
    const model = this.resolvedModel(input);
    const resolved = modelCapabilities(model);
    // Only the Responses route sends `topP`.
    return input.providerOptions?.apiMode === "responses" && !isAzureAstraModel(model)
      ? { ...resolved, sampling: { ...resolved.sampling, topP: true } }
      : resolved;
  }

  private responses(resolvedModel: string) {
    return createAzureResponsesModel<AzureOpenAILanguageModelOptions>(
      this.modelId,
      resolvedModel,
      ({ body, signal, headers, retry }) => sendAzure(
        async () =>
          this.fetcher(this.resolveURL(this.modelId, "responses"), {
            method: "POST",
            headers: await this.auth.headers(azureResponsesHeaders(headers)),
            signal,
            body: JSON.stringify(body)
          }),
        retry,
        this.auth.maxRetries
      ),
      azureUsage
    );
  }

  private resolvedModel(input: { providerOptions?: { baseModel?: string } }) {
    const override = input.providerOptions?.baseModel;
    const model = typeof override === "string" && override.trim() ? override.trim() : this.baseModel;
    noteOpaqueDeployment(this.modelId, model);
    return model;
  }

  async generate(input: ModelGenerateInput<AzureOpenAILanguageModelOptions>): Promise<GenerateResult> {
    const { signal, cleanup } = withTimeoutSignal(input);
    const resolvedModel = this.resolvedModel(input);
    try {
      if (useAzureResponses(resolvedModel, input)) {
        return await this.responses(resolvedModel).generate(input);
      }

      const response = await sendAzure(
        async () =>
          this.fetcher(this.resolveURL(this.modelId, "chat/completions"), {
            method: "POST",
            headers: await this.auth.headers({ "content-type": "application/json" }),
            signal,
            body: JSON.stringify({
              ...azureBodyOptions(input),
              model: this.baseURL.endsWith("/openai/v1") ? this.modelId : undefined,
              messages: mapMessages(input.messages),
              tools: mapTools(input.tools),
              tool_choice: mapToolChoice(input.toolChoice),
              response_format: mapStructuredOutput(input),
              temperature: input.temperature,
              ...chatTokenFields(resolvedModel, input),
              ...mapReasoning(input),
              stream: false
            })
          }),
        { ...input, abortSignal: signal },
        this.auth.maxRetries
      );

      const json = await parseJson(response);
      const choice = json.choices?.[0];
      const message = choice?.message ?? {};
      const assistantMessage = parseAssistantMessage(message);

      return {
        messages: [assistantMessage],
        text: assistantMessage.parts.filter((part) => part.type === "text").map((part) => part.text).join(""),
        finishReason: normalizeFinishReason(choice?.finish_reason),
        providerFinishReason: choice?.finish_reason,
        usage: azureUsage(json.usage),
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }

  async stream(input: ModelGenerateInput<AzureOpenAILanguageModelOptions>): Promise<AsyncIterable<StreamEvent>> {
    const { signal, cleanup } = withTimeoutSignal(input);
    const resolvedModel = this.resolvedModel(input);
    try {
      if (useAzureResponses(resolvedModel, input)) {
        // The transport owns the lifetime of its own timeout.
        cleanup();
        return await this.responses(resolvedModel).stream(input);
      }


      const response = await sendAzure(
        async () =>
          this.fetcher(this.resolveURL(this.modelId, "chat/completions"), {
            method: "POST",
            headers: await this.auth.headers({ "content-type": "application/json" }),
            signal,
            body: JSON.stringify({
              ...azureBodyOptions(input),
              model: this.baseURL.endsWith("/openai/v1") ? this.modelId : undefined,
              messages: mapMessages(input.messages),
              tools: mapTools(input.tools),
              tool_choice: mapToolChoice(input.toolChoice),
              response_format: mapStructuredOutput(input),
              temperature: input.temperature,
              ...chatTokenFields(resolvedModel, input),
              ...mapReasoning(input),
              stream: true,
              stream_options: { include_usage: true }
            })
          }),
        { ...input, abortSignal: signal },
        this.auth.maxRetries
      );

      return (async function* () {
        try {
          yield* streamChatCompletions(response, "azure-openai");
        } finally {
          cleanup();
        }
      })();
    } catch (error) {
      cleanup();
      throw error;
    }
  }
}
