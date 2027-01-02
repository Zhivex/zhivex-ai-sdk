import {
  ProviderHTTPError, readErrorBodyWithLimit, readJsonWithLimit, streamSSE, toolInputJsonSchema, withTimeoutSignal
} from "@zhivex-ai/core/provider";
import type {
  GenerateResult, LanguageModel, ModelCapabilities, ModelGenerateInput, ModelMessage, ProviderOptions, StreamEvent
} from "@zhivex-ai/core/contracts";
import { usesGeminiLongDecode } from "../profiles.js";
import { generateLongDecodeContent, streamLongDecodeContent } from "./long-decode.js";
import {
  mapGenerateContentMessages, mapGenerateContentSystemInstruction, mapGenerateContentToolConfig,
  mapGenerateContentTools, toGenerateContentSchema, type GenerateContentToolOptions
} from "./messages.js";
import { mapGenerateContentThinking } from "./reasoning.js";
import { messageText, normalizeGenerateContentFinish, parseGenerateContentMessage, promptBlockReason, toolAwareFinishReason } from "./response.js";
import { requestsThoughts, thoughtPart } from "./thoughts.js";
import { normalizeGenerateContentUsage } from "./usage.js";
import { streamValidatedGenerateContent, validateGenerateContent } from "./validated.js";

const MAX_JSON_RESPONSE_BYTES = 128 * 1024 * 1024;

export type GenerateContentAction = "generateContent" | "streamGenerateContent?alt=sse";

export interface GenerateContentRequest<TProviderOptions extends ProviderOptions = ProviderOptions> {
  /** Method suffix for the model endpoint. */
  action: GenerateContentAction;
  /**
   * Request body. It is built when first read, so a host can reject an endpoint
   * before mapping errors surface and can build it inside its retry loop.
   */
  readonly body: Record<string, unknown>;
  /** Aborts with the caller's signal or timeout. */
  signal: AbortSignal;
  /** Original input, for retry settings and host checks. */
  input: ModelGenerateInput<TProviderOptions>;
  /** Token of a follow-up long decode segment. It is already part of `body`. */
  continuationToken?: string;
}

/** Host events interleaved with a stream. Each hook returns events to emit at that point. */
export interface GenerateContentStreamObserver {
  /** Before the first chunk. */
  start?(): Iterable<StreamEvent>;
  /** After the content of each chunk and before its `finish` event. */
  chunk?(chunk: any): Iterable<StreamEvent>;
  /** After each long decode segment that continues in another request. */
  segmentEnd?(segment: any): Iterable<StreamEvent>;
}

export interface GenerateContentPolicy<TProviderOptions extends ProviderOptions = ProviderOptions>
  extends Omit<GenerateContentToolOptions, "provider"> {
  /**
   * `immediate` (default) emits tool calls as they arrive. `validated` holds them
   * until a valid `STOP` and fails on truncated responses. Both report blocked
   * prompts and filtered candidates as `"content-filter"`.
   */
  responsePolicy?: "immediate" | "validated";
  /** Follows continuation tokens across segments. Defaults to `usesGeminiLongDecode(modelId)`. */
  longDecode?: boolean;
  /** Rejects unsupported input before any request. */
  validate?(input: ModelGenerateInput<TProviderOptions>): void;
  /** Builds `generationConfig`. Defaults to shared sampling, thinking and schema mapping. */
  generationConfig?(input: ModelGenerateInput<TProviderOptions>): Record<string, unknown>;
  /** Host fields merged over `providerOptions` and below the mapped fields. */
  bodyFields?(input: ModelGenerateInput<TProviderOptions>): Record<string, unknown>;
  /** Extra parts appended to a non-streaming result. Receives one response per segment. */
  resultParts?(input: ModelGenerateInput<TProviderOptions>, segments: any[]): ModelMessage["parts"];
  /** Creates the observer for one stream. */
  observeStream?(input: ModelGenerateInput<TProviderOptions>): GenerateContentStreamObserver;
}

export interface GenerateContentModelOptions<TProviderOptions extends ProviderOptions = ProviderOptions> {
  /** Identity used in `provider-data`, hosted tool checks and errors. */
  provider: string;
  modelId: string;
  capabilities: ModelCapabilities;
  /** Sends one request. The host owns the endpoint, authentication, retries and HTTP errors. */
  send(request: GenerateContentRequest<TProviderOptions>): Promise<Response>;
  policy?: GenerateContentPolicy<TProviderOptions>;
}

const diagnosticEndpoint = (response: Response): string | undefined => {
  if (!response.url) return undefined;
  try {
    const endpoint = new URL(response.url);
    endpoint.username = "";
    endpoint.password = "";
    endpoint.search = "";
    endpoint.hash = "";
    return endpoint.toString();
  } catch {
    return undefined;
  }
};

const defaultGenerationConfig = (provider: string, modelId: string, input: ModelGenerateInput) => ({
  temperature: input.temperature,
  maxOutputTokens: input.maxTokens,
  ...(input.reasoning ? { thinkingConfig: mapGenerateContentThinking(modelId, input.reasoning, { provider }) } : {}),
  ...(input.structuredOutput?.mode === "native"
    ? { responseMimeType: "application/json", responseSchema: toGenerateContentSchema(toolInputJsonSchema(input.structuredOutput.schema)) }
    : {})
});

async function* streamImmediate(
  provider: string,
  chunks: AsyncIterable<any>,
  signal: AbortSignal,
  longDecode: boolean,
  keepThoughts: boolean,
  observer?: GenerateContentStreamObserver
): AsyncGenerator<StreamEvent> {
  let hasToolCalls = false;
  let finished = false;
  let promptBlock: string | undefined;
  let latestUsage: ReturnType<typeof normalizeGenerateContentUsage>;
  let providerRequestCount: number | undefined;
  yield* observer?.start?.() ?? [];
  for await (const json of chunks) {
    signal.throwIfAborted();
    if (longDecode && json.longDecodeContinuationToken) {
      yield { type: "provider-data", provider, data: {
        type: "generate-content-continuation", continuationToken: json.longDecodeContinuationToken
      } };
      continue;
    }
    if (longDecode && json.longDecodeSegmentEnd) {
      yield* observer?.segmentEnd?.(json.longDecodeSegmentEnd) ?? [];
      continue;
    }
    const candidate = json.candidates?.[0];
    const parts = candidate?.content?.parts ?? [];

    for (const [index, part] of parts.entries()) {
      if (part.thought) {
        if (keepThoughts && typeof part.text === "string" && part.text) yield thoughtPart(provider, part.text);
      } else if (part.text) {
        yield { type: "text-delta", textDelta: part.text,
          ...(longDecode && typeof part.thoughtSignature === "string"
            ? { providerMetadata: { geminiThoughtSignature: part.thoughtSignature } } : {})
        };
      }

      if (part.functionCall) {
        hasToolCalls = true;
        yield {
          type: "tool-call",
          toolCall: {
            id: part.functionCall.id ?? `${part.functionCall.name}-${index}`,
            name: part.functionCall.name,
            input: part.functionCall.args ?? {},
            ...(typeof part.thoughtSignature === "string"
              ? { providerMetadata: { geminiThoughtSignature: part.thoughtSignature } }
              : {})
          }
        };
      }
    }

    yield* observer?.chunk?.(json) ?? [];

    promptBlock = promptBlockReason(json) ?? promptBlock;
    latestUsage = normalizeGenerateContentUsage(json.usageMetadata ?? json.usage_metadata) ?? latestUsage;
    if (promptBlock) {
      if (longDecode && json.segmentCount > 1) providerRequestCount = json.segmentCount;
    } else if (candidate?.finishReason) {
      signal.throwIfAborted();
      finished = true;
      yield {
        type: "finish",
        finishReason: toolAwareFinishReason(candidate.finishReason, hasToolCalls),
        providerFinishReason: candidate.finishReason,
        usage: normalizeGenerateContentUsage(json.usageMetadata ?? json.usage_metadata),
        ...(longDecode && json.segmentCount > 1 ? { providerRequestCount: json.segmentCount } : {})
      };
    }
  }
  // Long decode repeats prompt feedback and reports cumulative usage in its last chunk.
  if (promptBlock && !finished) {
    signal.throwIfAborted();
    yield {
      type: "finish",
      finishReason: "content-filter",
      providerFinishReason: promptBlock,
      usage: latestUsage,
      ...(providerRequestCount !== undefined ? { providerRequestCount } : {})
    };
  }
}

class GenerateContentModel<TProviderOptions extends ProviderOptions> implements LanguageModel<TProviderOptions> {
  readonly provider: string;
  readonly modelId: string;
  readonly capabilities: ModelCapabilities;
  readonly #options: GenerateContentModelOptions<TProviderOptions>;
  readonly #policy: GenerateContentPolicy<TProviderOptions>;
  readonly #longDecode: boolean;

  constructor(options: GenerateContentModelOptions<TProviderOptions>) {
    this.provider = options.provider;
    this.modelId = options.modelId;
    this.capabilities = options.capabilities;
    this.#options = options;
    this.#policy = options.policy ?? {};
    this.#longDecode = this.#policy.longDecode ?? usesGeminiLongDecode(options.modelId);
  }

  #body(input: ModelGenerateInput<TProviderOptions>, continuationToken?: string): Record<string, unknown> {
    const policy = this.#policy;
    const tools: GenerateContentToolOptions = {
      provider: this.provider,
      mapHostedTool: (tool) => policy.mapHostedTool?.(tool),
      retrievalConfig: (value) => policy.retrievalConfig?.(value)
    };
    return {
      ...input.providerOptions,
      ...policy.bodyFields?.(input),
      contents: mapGenerateContentMessages(input.messages, { longDecode: this.#longDecode, provider: this.provider }),
      systemInstruction: mapGenerateContentSystemInstruction(input.messages),
      tools: mapGenerateContentTools(input.tools, tools),
      toolConfig: mapGenerateContentToolConfig(input.toolChoice, input.tools, input.messages, tools),
      generationConfig: policy.generationConfig
        ? policy.generationConfig(input)
        : defaultGenerationConfig(this.provider, this.modelId, input as ModelGenerateInput),
      ...(continuationToken !== undefined ? { continuationToken } : {})
    };
  }

  async #send(
    input: ModelGenerateInput<TProviderOptions>,
    action: GenerateContentAction,
    signal: AbortSignal,
    continuationToken?: string
  ): Promise<Response> {
    let body: Record<string, unknown> | undefined;
    const build = () => (body ??= this.#body(input, continuationToken));
    const response = await this.#options.send({
      action, get body() { return build(); }, signal, input,
      ...(continuationToken !== undefined ? { continuationToken } : {})
    });
    if (!response.ok) {
      throw new ProviderHTTPError(`${this.provider} request failed with status ${response.status}.`, response.status, {
        responseBody: await readErrorBodyWithLimit(response)
      });
    }
    return response;
  }

  async generate(input: ModelGenerateInput<TProviderOptions>): Promise<GenerateResult> {
    const policy = this.#policy;
    const provider = this.provider;
    const longDecode = this.#longDecode;
    policy.validate?.(input);
    const { signal, cleanup } = withTimeoutSignal(input);

    try {
      const send = async (token?: string) => {
        const response = await this.#send(input, "generateContent", signal, token);
        return readJsonWithLimit<any>(response, {
          maxBytes: MAX_JSON_RESPONSE_BYTES, provider, endpoint: diagnosticEndpoint(response)
        });
      };
      const { json, segments } = longDecode ? await generateLongDecodeContent(send, signal) : { json: await send(), segments: [] };
      const candidate = json.candidates?.[0];
      const usage = normalizeGenerateContentUsage(json.usageMetadata ?? json.usage_metadata);
      const validated = policy.responsePolicy === "validated"
        ? validateGenerateContent(provider, candidate, input.messages, usage, json.promptFeedback?.blockReason)
        : undefined;
      const assistantMessage = parseGenerateContentMessage(candidate, { provider, longDecode, keepThoughts: requestsThoughts(input) });
      if (validated) {
        // Replace only function-call parts; retain text, images and other existing message mapping.
        let nextCall = 0;
        assistantMessage.parts = assistantMessage.parts.map((part) => part.type === "tool-call"
          ? { type: "tool-call", toolCall: validated.calls[nextCall++]! }
          : part);
      }
      assistantMessage.parts.push(...(policy.resultParts?.(input, longDecode ? segments : [json]) ?? []));
      const finish = validated ?? normalizeGenerateContentFinish(json, {
        hasToolCalls: assistantMessage.parts.some((part) => part.type === "tool-call")
      });

      return {
        messages: [assistantMessage],
        text: messageText(assistantMessage),
        finishReason: finish.finishReason,
        providerFinishReason: finish.providerFinishReason,
        usage,
        ...(segments.length > 1 ? { providerRequestCount: segments.length } : {}),
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }

  async stream(input: ModelGenerateInput<TProviderOptions>): Promise<AsyncIterable<StreamEvent>> {
    const policy = this.#policy;
    const provider = this.provider;
    const longDecode = this.#longDecode;
    policy.validate?.(input);
    const { signal, cleanup } = withTimeoutSignal(input);
    const send = (token?: string) => this.#send(input, "streamGenerateContent?alt=sse", signal, token);
    const response = await send().catch((error) => { cleanup(); throw error; });
    const keepThoughts = requestsThoughts(input);
    const segments = longDecode ? streamLongDecodeContent(response, send, signal) : undefined;

    return (async function* () {
      try {
        const observer = policy.observeStream?.(input);
        if (policy.responsePolicy === "validated") {
          yield* streamValidatedGenerateContent(provider, response, input.messages, signal, segments, keepThoughts, observer);
        } else {
          const chunks = segments ?? (async function* () {
            for await (const event of streamSSE(response)) yield JSON.parse(event.data);
          })();
          yield* streamImmediate(provider, chunks, signal, longDecode, keepThoughts, observer);
        }
      } finally {
        cleanup();
      }
    })();
  }
}

/** Creates a language model over the GenerateContent protocol of any host. */
export const createGenerateContentModel = <TProviderOptions extends ProviderOptions = ProviderOptions>(
  options: GenerateContentModelOptions<TProviderOptions>
): LanguageModel<TProviderOptions> => new GenerateContentModel(options);
