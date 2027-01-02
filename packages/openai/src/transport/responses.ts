import {
  ConfigurationError,
  ProviderToolCallError,
  providerDataPart,
  withTimeoutSignal,
  type GenerateResult,
  type ModelMessage,
  type JsonValue,
  type ProviderOptions,
  type StreamEvent,
  type TokenUsage
} from "@zhivex-ai/core/provider";
import {
  createContext,
  createTransportModel,
  dispatch,
  prepareRequest,
  readJson,
  retryOptions,
  withEncryptedReasoning,
  type Engine,
  type PreparedRequest,
  type TransportContext
} from "./context.js";
import {
  extractResponsesImageOutputs,
  normalizeResponsesFinishReason,
  parseResponsesAssistantMessage,
  responsesUsage
} from "./responses-output.js";
import {
  assertResponsesOptionsSupported,
  assertResponsesToolsSupported,
  getProviderResponseId,
  hasProgrammaticToolCalling,
  localResponsesTools,
  mapResponsesReasoning,
  mapResponsesStructuredOutput,
  mapResponsesToolChoice,
  mapResponsesTools,
  responsesImageGenerationConfig,
  toResponsesInput
} from "./responses-request.js";
import { streamGenerateResult, streamResponses } from "./responses-stream.js";
import { addTokenUsage, extractAudioOutputs, extractMessageText, usageCounterInvalid } from "./shared.js";
import type { ResponsesInputOptions, ResponsesModelOptions, TransportModel, TransportSend } from "./types.js";

const responsesSampling = (ctx: TransportContext, input: PreparedRequest["input"]): Record<string, unknown> => {
  if (input.seed !== undefined) ctx.warn("seed", "The Responses API does not accept seed.");
  if (input.stopSequences !== undefined) {
    ctx.warn("stopSequences", "The Responses API does not accept stop sequences.");
  }
  return input.topP !== undefined ? { top_p: input.topP } : {};
};

export const createResponsesEngine = (
  ctx: TransportContext, send: TransportSend): Engine => {
  const bodyOptionsFor = (options: PreparedRequest) => {
    const responseBodyOptions = ctx.policy.includeEncryptedReasoning
      ? withEncryptedReasoning(options.bodyOptions)
      : options.bodyOptions;
    assertResponsesToolsSupported(ctx, options.input.tools, options.capabilities.agentCapabilities);
    assertResponsesOptionsSupported(ctx, responseBodyOptions, options.capabilities.agentCapabilities);
    return responseBodyOptions;
  };

  const generate = async (options: PreparedRequest, signal: AbortSignal): Promise<GenerateResult> => {
    const { input } = options;
    const responseBodyOptions = bodyOptionsFor(options);
    const previousResponse = responseBodyOptions.store === false ? undefined : getProviderResponseId(ctx, input.messages);
    const messages =
      previousResponse && previousResponse.index < input.messages.length - 1
        ? input.messages.slice(previousResponse.index + 1)
        : input.messages;
    let nextPreviousResponseId = previousResponse?.responseId;
    let nextInput = messages.length ? toResponsesInput(ctx, messages, input.toolResultFormat, input.messages, input.tools) : [];
    let accumulatedUsage: TokenUsage | undefined;
    const ptc = hasProgrammaticToolCalling(ctx, input.tools);
    const requestLimit = Math.min(input.maxProviderRequests ?? 8, 8);
    if (!Number.isSafeInteger(requestLimit) || requestLimit < 1) throw new ConfigurationError("maxProviderRequests must be a positive integer.");
    let providerRequestCount = 0;
    let usageComplete = true;
    const failure = (diagnosticCode: string, cause?: unknown) => new ProviderToolCallError({
      provider: ctx.provider, transport: "responses", diagnosticCode,
      reason: cause instanceof ProviderToolCallError ? cause.reason : "response_failed",
      retryable: false, effectsPossible: providerRequestCount > 0,
      confirmedUsage: accumulatedUsage, usageComplete, providerRequestCount
    });
    let statelessInternalOutputs: Array<Record<string, unknown>> = [];

    try {
      for (let continuation = 0; continuation < requestLimit; continuation += 1) {
        const remainingOutputTokens = input.maxTokens === undefined ? undefined
          : input.maxTokens - (accumulatedUsage?.outputTokens ?? 0);
        if (ptc && remainingOutputTokens !== undefined && remainingOutputTokens < 1) throw failure("OPENAI_PTC_OUTPUT_LIMIT");
        if (ptc) { signal?.throwIfAborted(); providerRequestCount++; usageComplete = false; }
        const response = await dispatch(
          send,
          { signal, stream: false, headers: options.headers, retry: retryOptions(input, signal, ptc) },
          () => ({
            ...responseBodyOptions,
            model: ctx.modelId,
            ...(nextPreviousResponseId ? { previous_response_id: nextPreviousResponseId } : {}),
            ...(nextInput.length ? { input: nextInput } : {}),
            tools: mapResponsesTools(ctx, input.tools),
            ...(input.toolChoice ? { tool_choice: mapResponsesToolChoice(input.toolChoice) } : {}),
            text: mapResponsesStructuredOutput(input) ?? responseBodyOptions.text,
            temperature: input.temperature,
            ...responsesSampling(ctx, input),
            max_output_tokens: ptc ? remainingOutputTokens : input.maxTokens,
            ...mapResponsesReasoning(ctx, input, responseBodyOptions.reasoning)
          })
        );

        const json = await readJson(ctx, response);
        const reportedUsage = responsesUsage(ctx, json.usage);
        if (ptc && (!reportedUsage || ![reportedUsage.inputTokens, reportedUsage.outputTokens, reportedUsage.totalTokens].every(
          value => typeof value === "number" && Number.isSafeInteger(value) && value >= 0
        ) || reportedUsage.totalTokens! < reportedUsage.inputTokens! + reportedUsage.outputTokens! || usageCounterInvalid(reportedUsage))) {
          throw failure("OPENAI_PTC_USAGE_UNKNOWN");
        }
        const nextUsage = addTokenUsage(accumulatedUsage, reportedUsage);
        if (ptc && usageCounterInvalid(nextUsage)) throw failure("OPENAI_PTC_USAGE_UNKNOWN");
        accumulatedUsage = nextUsage;
        if (ptc) usageComplete = true;
        if (ptc && input.maxTokens !== undefined && accumulatedUsage!.outputTokens! > input.maxTokens) throw failure("OPENAI_PTC_OUTPUT_LIMIT");
        const assistantMessage = parseResponsesAssistantMessage(
          ctx,
          json,
          options.multiAgentEnabled,
          localResponsesTools(ctx, input.tools),
          ctx.limits.toolCallArgumentChars
        );
        const currentOutput = Array.isArray(json.output)
          ? (json.output as Array<Record<string, unknown>>)
          : [];
        const completeStatelessOutput = [...statelessInternalOutputs, ...currentOutput];
        if (responseBodyOptions.store === false && completeStatelessOutput.length) {
          assistantMessage.parts = assistantMessage.parts.filter(
            (part) =>
              part.type !== "provider-data" ||
              part.provider !== ctx.provider ||
              !part.data ||
              typeof part.data !== "object" ||
              (part.data as Record<string, unknown>).type !== "responses_output"
          );
          assistantMessage.parts.push(
            providerDataPart(ctx.provider, {
              type: "responses_output",
              items: completeStatelessOutput
            } as unknown as JsonValue)
          );
        }
        const hasToolCalls = assistantMessage.parts.some((part) => part.type === "tool-call");
        const hasRefusal = (json.output ?? []).some((item: any) =>
          item?.type === "message" &&
          (item.content ?? []).some((content: any) => content?.type === "refusal")
        );
        const hasFinalMessage = (json.output ?? []).some(
          (item: any) =>
            item?.type === "message" &&
            (!options.multiAgentEnabled || (item.agent?.agent_name === "/root" && item.phase === "final_answer"))
        );
        const shouldContinueProgram =
          hasProgrammaticToolCalling(ctx, input.tools) &&
          json.status === "completed" &&
          !hasToolCalls &&
          !hasFinalMessage &&
          (json.output ?? []).some((item: any) => item?.type === "program" || item?.type === "program_output");

        if (!shouldContinueProgram) {
          return {
            messages: [assistantMessage],
            text: extractMessageText(assistantMessage),
            audio: extractAudioOutputs(assistantMessage),
            images: ctx.extensions.hostedImages
              ? extractResponsesImageOutputs(json, responsesImageGenerationConfig(ctx, input.tools)?.outputFormat)
              : [],
            finishReason: normalizeResponsesFinishReason(ctx, json, json.status, hasToolCalls, hasRefusal),
            providerFinishReason: json.status,
            usage: accumulatedUsage,
            ...(ptc ? { providerRequestCount } : {}),
            rawResponse: json
          };
        }

        if (responseBodyOptions.store === false) {
          statelessInternalOutputs = completeStatelessOutput;
          nextInput = [...nextInput, ...currentOutput];
        } else {
          nextPreviousResponseId = json.id;
          nextInput = [];
        }
      }

      throw failure("OPENAI_PTC_REQUEST_LIMIT");
    } catch (error) {
      if (!ptc) throw error;
      if (error instanceof ProviderToolCallError && error.providerRequestCount !== undefined) throw error;
      // Never replay a dispatched program; the receipt distinguishes a confirmed
      // prefix from a failed/uncertain request and intentionally omits raw payloads.
      throw failure(error instanceof ProviderToolCallError ? error.diagnosticCode : "OPENAI_PTC_REQUEST_FAILED", error);
    }
  };

  const stream = async (options: PreparedRequest): Promise<AsyncIterable<StreamEvent>> => {
    const { input } = options;
    const responseBodyOptions = bodyOptionsFor(options);
    const { signal, cleanup } = withTimeoutSignal(input);
    if (hasProgrammaticToolCalling(ctx, input.tools)) {
      try {
        const result = await generate(options, signal);
        return streamGenerateResult(ctx, result);
      } finally {
        // PTC is fully materialized before an iterator is returned.
        cleanup();
      }
    }
    const previousResponse = responseBodyOptions.store === false ? undefined : getProviderResponseId(ctx, input.messages);
    const messages =
      previousResponse && previousResponse.index < input.messages.length - 1
        ? input.messages.slice(previousResponse.index + 1)
        : input.messages;
    const response = await dispatch(
      send,
      { signal, stream: true, headers: options.headers, retry: retryOptions(input, signal) },
      () => ({
        ...responseBodyOptions,
        model: ctx.modelId,
        ...(previousResponse ? { previous_response_id: previousResponse.responseId } : {}),
        ...(messages.length ? { input: toResponsesInput(ctx, messages, input.toolResultFormat, input.messages, input.tools) } : {}),
        tools: mapResponsesTools(ctx, input.tools),
        ...(input.toolChoice ? { tool_choice: mapResponsesToolChoice(input.toolChoice) } : {}),
        text: mapResponsesStructuredOutput(input) ?? responseBodyOptions.text,
        temperature: input.temperature,
        ...responsesSampling(ctx, input),
        max_output_tokens: input.maxTokens,
        ...mapResponsesReasoning(ctx, input, responseBodyOptions.reasoning),
        stream: true
      })
    ).catch((error) => { cleanup(); throw error; });
    const imageGeneration = responsesImageGenerationConfig(ctx, input.tools, ctx.limits);
    const toolCallArgumentChars = ctx.limits.toolCallArgumentChars;

    return (async function* (): AsyncGenerator<StreamEvent> {
      try {
        yield* streamResponses(
          ctx,
          response,
          options.multiAgentEnabled,
          localResponsesTools(ctx, input.tools),
          imageGeneration,
          toolCallArgumentChars
        );
      } finally {
        cleanup();
      }
    })();
  };

  return {
    generate,
    stream
  };

};
/**
 * Creates a language model that speaks the OpenAI Responses protocol over a host-owned
 * HTTP sender. It reads no credentials and applies no model-family rules.
 */
export const createResponsesModel = <TProviderOptions extends ProviderOptions = ProviderOptions>(
  options: ResponsesModelOptions<TProviderOptions>
): TransportModel<TProviderOptions> => {
  const config = options as unknown as ResponsesModelOptions;
  const ctx = createContext(config);
  const engine = createResponsesEngine(ctx, config.send);
  return createTransportModel(config, (input) => {
    const request = prepareRequest(ctx, input, config.resolveCapabilities?.(input) ?? config.capabilities);
    return { engine, request };
  }) as unknown as TransportModel<TProviderOptions>;
};

/** Encodes messages as Responses `input` items, for hosts that build their own request body. */
export const encodeResponsesInput = (
  messages: ModelMessage[],
  options: ResponsesInputOptions
): Array<Record<string, unknown>> =>
  toResponsesInput(
    createContext({ provider: options.provider, modelId: options.modelId ?? "", policy: options.policy }),
    messages,
    options.toolResultFormat,
    messages,
    options.tools
  );
