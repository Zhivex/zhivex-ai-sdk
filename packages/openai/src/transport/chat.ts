import {
  UnsupportedFeatureError,
  imageInputToDataUrl,
  isCallableToolDefinition,
  normalizeFinishReason,
  streamChatCompletions,
  toolInputJsonSchema,
  toolResultPayload,
  withTimeoutSignal,
  type JsonValue,
  type ModelGenerateInput,
  type ModelMessage,
  type ProviderOptions,
  type StreamEvent
} from "@zhivex-ai/core/provider";
import {
  createContext,
  createTransportModel,
  dispatch,
  hasResponsesOnlyTools,
  prepareRequest,
  readJson,
  retryOptions,
  type BodyOptions,
  type Engine,
  type PreparedRequest,
  type TransportContext
} from "./context.js";
import {
  extractAudioOutputs,
  extractMessageText,
  getReasoning,
  imageDetailForPart,
  inferAudioFormat,
  isPromptCacheBreakpointPart,
  mapChatUsage,
  markLastContentBlockForPromptCaching,
  promptCacheBreakpointForContentPart,
  toBase64
} from "./shared.js";
import type { OpenAIChatCompletionsModelOptions, TransportModel, TransportSend } from "./types.js";

/** Chat Completions support for a 12-hour cache TTL is unconfirmed, so that value is ignored. */
const chatBodyOptions = (ctx: TransportContext, options: BodyOptions): BodyOptions => {
  const cache = options.prompt_cache_options;
  if (cache?.ttl !== "12h") return options;
  ctx.warn('prompt_cache_options.ttl "12h" on Chat Completions');
  const rest = { ...cache };
  delete rest.ttl;
  const next: BodyOptions = { ...options };
  if (Object.keys(rest).length === 0) delete next.prompt_cache_options;
  else next.prompt_cache_options = rest;
  return next;
};

const mapContentParts = (ctx: TransportContext, message: ModelMessage) => {
  const hasRichContent = message.parts.some(
    (part) =>
      part.type === "image" ||
      part.type === "audio" ||
      part.type === "file" ||
      Object.keys(promptCacheBreakpointForContentPart(ctx, part)).length > 0 ||
      isPromptCacheBreakpointPart(ctx, part)
  );
  if (!hasRichContent) {
    return message.parts
      .filter((part): part is Extract<ModelMessage["parts"][number], { type: "text" }> => part.type === "text")
      .map((part) => part.text)
      .join("");
  }

  const content: Array<Record<string, unknown>> = [];
  for (const part of message.parts) {
    if (part.type === "text") {
      content.push({ type: "text", text: part.text, ...promptCacheBreakpointForContentPart(ctx, part) });
    } else if (part.type === "image") {
      const detail = imageDetailForPart(part);
      content.push({
        type: "image_url",
        image_url: { url: imageInputToDataUrl(part), ...(detail ? { detail } : {}) },
        ...promptCacheBreakpointForContentPart(ctx, part)
      });
    } else if (part.type === "file") {
      content.push({
        type: "file",
        file: { file_id: part.data },
        ...promptCacheBreakpointForContentPart(ctx, part)
      });
    } else if (part.type === "audio") {
      content.push({
        type: "input_audio",
        input_audio: {
          data: toBase64(part.data),
          format: inferAudioFormat(part.mediaType, part.format)
        },
        ...promptCacheBreakpointForContentPart(ctx, part)
      });
    } else if (isPromptCacheBreakpointPart(ctx, part)) {
      markLastContentBlockForPromptCaching(ctx, content, part.data);
    }
  }

  return content;
};

const mapMessages = (ctx: TransportContext, messages: ModelMessage[], format?: ModelGenerateInput["toolResultFormat"]) =>
  messages.flatMap<Record<string, unknown>>((message) => {
    if (message.role === "tool") {
      return message.parts
        .filter((part) => part.type === "tool-result")
        .map((part) => ({
          role: "tool",
          tool_call_id: part.toolResult.toolCallId,
          content: JSON.stringify(format === "envelope"
            ? toolResultPayload(part.toolResult)
            : part.toolResult.isError ? part.toolResult.error : part.toolResult.output)
        }));
    }

    const toolCalls = message.parts
      .filter((part) => part.type === "tool-call")
      .map((part) => ({
        id: part.toolCall.id,
        type: "function",
        function: {
          name: part.toolCall.name,
          arguments: JSON.stringify(part.toolCall.input)
        }
      }));

    const payload: Record<string, unknown> = {
      role: message.role,
      content: mapContentParts(ctx, message)
    };

    if (toolCalls.length) {
      payload.tool_calls = toolCalls;
    }

    return [payload];
  });

const mapTools = (ctx: TransportContext, input: ModelGenerateInput["tools"]) =>
  input
    ? Object.values(input).map((tool) => {
        if (isCallableToolDefinition(tool)) {
          return {
            type: "function",
            function: {
              name: tool.name,
              description: tool.description,
              parameters: toolInputJsonSchema(tool.schema)
            }
          };
        }

        ctx.assertToolProvider(tool.provider);

        return {
          type: tool.type,
          ...(tool.config && typeof tool.config === "object" ? tool.config : {})
        };
      })
    : undefined;

const mapToolChoice = (toolChoice: ModelGenerateInput["toolChoice"]) => {
  if (!toolChoice) {
    return undefined;
  }

  if (typeof toolChoice === "string") {
    return toolChoice;
  }

  return {
    type: "function",
    function: {
      name: toolChoice.toolName
    }
  };
};

const mapStructuredOutput = (input: ModelGenerateInput) => {
  if (!input.structuredOutput || input.structuredOutput.mode !== "native") {
    return undefined;
  }

  return {
    type: "json_schema",
    json_schema: {
      name: input.structuredOutput.name ?? "response",
      strict: true,
      schema: toolInputJsonSchema(input.structuredOutput.schema)
    }
  };
};

const mapChatReasoningAndTokenLimit = (ctx: TransportContext, useMaxCompletionTokens: boolean | undefined, input: ModelGenerateInput) => {
  const reasoning = getReasoning(ctx, input);
  if (reasoning?.mode !== undefined || reasoning?.context !== undefined) {
    throw new UnsupportedFeatureError(
      `Provider "${ctx.provider}" only supports "reasoning.mode" and "reasoning.context" through the Responses API.`
    );
  }

  const tokenLimit = useMaxCompletionTokens
    ? (input.maxTokens === undefined ? {} : { max_completion_tokens: input.maxTokens })
    : reasoning ? { max_completion_tokens: input.maxTokens } : { max_tokens: input.maxTokens };
  return {
    ...tokenLimit,
    ...(reasoning?.effort !== undefined ? { reasoning_effort: reasoning.effort } : {})
  };
};

const parseMessageAudio = (message: any): ModelMessage["parts"] => {
  const audio = message.audio;
  if (!audio || typeof audio !== "object" || typeof audio.data !== "string") {
    return [];
  }

  const format = typeof audio.format === "string" ? audio.format : undefined;
  const transcript = typeof audio.transcript === "string" ? audio.transcript : undefined;
  return [
    {
      type: "audio",
      data: audio.data,
      mediaType: format ? `audio/${format}` : "audio/wav",
      format,
      transcript,
      providerMetadata: audio as Record<string, JsonValue>
    }
  ];
};

const parseAssistantMessage = (message: any): ModelMessage => ({
  role: "assistant",
  parts: [
    ...(typeof message.content === "string" && message.content
      ? [{ type: "text", text: message.content } as const]
      : typeof message.audio?.transcript === "string" && message.audio.transcript
        ? [{ type: "text", text: message.audio.transcript } as const]
      : []),
    ...parseMessageAudio(message),
    ...((message.tool_calls ?? []).map((call: any) => ({
      type: "tool-call" as const,
      toolCall: {
        id: call.id,
        name: call.function.name,
        input: JSON.parse(call.function.arguments ?? "{}")
      }
    })) ?? [])
  ]
});

export const assertChatSupported = (ctx: TransportContext, request: PreparedRequest) => {
  if (hasResponsesOnlyTools(request.input.tools, ctx.metadata) || request.multiAgentEnabled) {
    throw new UnsupportedFeatureError(
      `Provider "${ctx.provider}" cannot use apiMode "chat" with Responses-only tools or Multi-agent.`
    );
  }
};

export const createChatEngine = (
  ctx: TransportContext, send: TransportSend): Engine => {
  const { policy } = ctx;

  const chatSampling = (input: ModelGenerateInput, bodyOptions: BodyOptions): Record<string, unknown> => {
    const rejected = policy.samplingRejection?.(input, bodyOptions);
    if (rejected) {
      if (input.seed !== undefined) ctx.warn("seed", `${rejected} does not support seed.`);
      if (input.stopSequences !== undefined) {
        ctx.warn("stopSequences", `${rejected} does not support stop sequences.`);
      }
    }
    return {
      ...(input.topP !== undefined ? { top_p: input.topP } : {}),
      ...(!rejected && input.seed !== undefined ? { seed: input.seed } : {}),
      ...(!rejected && input.stopSequences !== undefined ? { stop: [...input.stopSequences] } : {})
    };
  };

  const open = ({ input, bodyOptions, headers }: PreparedRequest, signal: AbortSignal, stream: boolean) =>
    dispatch(send, { signal, stream, headers, retry: retryOptions(input, signal) }, () => ({
      ...chatBodyOptions(ctx, bodyOptions),
      model: ctx.modelId,
      messages: mapMessages(ctx, input.messages, input.toolResultFormat),
      tools: mapTools(ctx, input.tools),
      ...(input.toolChoice ? { tool_choice: mapToolChoice(input.toolChoice) } : {}),
      response_format: mapStructuredOutput(input) ?? bodyOptions.response_format,
      temperature: input.temperature,
      ...chatSampling(input, bodyOptions),
      ...mapChatReasoningAndTokenLimit(ctx, policy.useMaxCompletionTokens, input),
      ...(stream ? { stream: true, stream_options: { include_usage: true } } : { stream: false })
    }));

  return {
    async generate(request, signal) {
      const response = await open(request, signal, false);
      const json = await readJson(ctx, response);
      const choice = json.choices?.[0];
      const message = choice?.message ?? {};
      const assistantMessage = parseAssistantMessage(message);

      return {
        messages: [assistantMessage],
        text: extractMessageText(assistantMessage),
        audio: extractAudioOutputs(assistantMessage),
        finishReason: normalizeFinishReason(choice?.finish_reason),
        providerFinishReason: choice?.finish_reason,
        usage: mapChatUsage(json.usage),
        rawResponse: json
      };
    },
    async stream(request) {
      const { signal, cleanup } = withTimeoutSignal(request.input);
      const response = await open(request, signal, true).catch((error) => { cleanup(); throw error; });

      return (async function* (): AsyncGenerator<StreamEvent> {
        try {
          yield* streamChatCompletions(response, ctx.provider);
        } finally {
          cleanup();
        }
      })();
    }
  };
};

/**
 * Creates a language model that speaks the OpenAI Chat Completions protocol over a
 * host-owned HTTP sender. It rejects requests that need the Responses API.
 */
export const createOpenAIChatCompletionsModel = <TProviderOptions extends ProviderOptions = ProviderOptions>(
  options: OpenAIChatCompletionsModelOptions<TProviderOptions>
): TransportModel<TProviderOptions> => {
  const config = options as unknown as OpenAIChatCompletionsModelOptions;
  const ctx = createContext(config);
  const engine = createChatEngine(ctx, config.send);
  return createTransportModel(config, (input) => {
    const request = prepareRequest(ctx, input, config.resolveCapabilities?.(input) ?? config.capabilities);
    assertChatSupported(ctx, request);
    return { engine, request };
  }) as unknown as TransportModel<TProviderOptions>;
};
