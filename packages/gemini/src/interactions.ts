import {
  assertLongDecodeInteraction,
  createLongDecodeInteraction,
  shouldContinueLongDecodeInteraction,
  streamLongDecodeInteraction,
  toGenerateContentSchema
} from "./transport.js";
import { normalizeInteractionUsage } from "./usage.js";
import { assertCurrentGeminiInteractionBody } from "./model-profiles.js";
import {
  ProviderHTTPError,
  UnsupportedFeatureError,
  isCallableToolDefinition,
  toolInputJsonSchema,
  readBodyWithLimit,
  streamSSE,
  toToolSet,
  withRetry,
  withTimeoutSignal,
  type HostedToolDefinition,
  type Interaction,
  type InteractionCancelInput,
  type InteractionContent,
  type InteractionCreateInput,
  type InteractionDeleteInput,
  type InteractionGetInput,
  type InteractionResumeInput,
  type InteractionsClient,
  type JsonValue,
  type StreamEvent,
  type ToolSet
} from "@zhivex-ai/core/provider";
import { encodeGeminiPathSegment, MAX_JSON_RESPONSE_BYTES, parseJson, appendQuery } from "./shared.js";

const interactionContent = (step: any): InteractionContent[] =>
  Array.isArray(step?.content) ? step.content.filter((content: unknown) => content && typeof content === "object") : [];

const normalizeInteraction = (json: any): Interaction => {
  const steps = Array.isArray(json.steps) ? json.steps : undefined;
  const latestModelOutput = steps?.slice().reverse().find((step: any) => step?.type === "model_output");
  const latestContent = latestModelOutput
    ? interactionContent(latestModelOutput)
    : Array.isArray(json.outputs) ? interactionContent({ content: json.outputs }) : [];
  const derivedOutputs = latestContent.length
    ? latestContent
    : steps?.filter((step: any) => step?.type === "function_call");
  const text = latestContent
    .filter((content) => content.type === "text" && typeof content.text === "string")
    .map((content) => content.text)
    .join("");
  const findOutput = (type: string) => latestContent.slice().reverse().find((content) => content.type === type);

  return {
    id: json.id ?? json.name ?? "",
    name: json.name,
    model: json.model,
    agent: json.agent,
    status: json.status,
    object: json.object,
    createTime: json.created ?? json.createTime,
    updateTime: json.updated ?? json.updateTime,
    previousInteractionId: json.previous_interaction_id ?? json.previousInteractionId,
    ...(json.continuation_token ? { continuationToken: json.continuation_token } : {}),
    ...(json.usage?.initial_input_tokens !== undefined ? { initialInputTokens: json.usage.initial_input_tokens } : {}),
    environmentId: json.environment_id ?? json.environmentId,
    steps,
    outputs: Array.isArray(json.outputs) ? json.outputs : derivedOutputs,
    outputText: json.output_text ?? json.outputText ?? (text || undefined),
    outputImage: json.output_image ?? json.outputImage ?? findOutput("image"),
    outputAudio: json.output_audio ?? json.outputAudio ?? findOutput("audio"),
    outputVideo: json.output_video ?? json.outputVideo ?? findOutput("video"),
    usage: normalizeInteractionUsage(json.usage),
    error: json.error,
    rawResponse: json,
    providerMetadata: json
  };
};

const interactionHostedToolTypes: Record<string, string> = {
  googleSearch: "google_search",
  google_search: "google_search",
  googleMaps: "google_maps",
  google_maps: "google_maps",
  urlContext: "url_context",
  url_context: "url_context",
  fileSearch: "file_search",
  file_search: "file_search",
  codeExecution: "code_execution",
  code_execution: "code_execution",
  computerUse: "computer_use",
  computer_use: "computer_use"
};

const interactionConfigKey = (key: string) => key.replace(/[A-Z]/g, (character) => `_${character.toLowerCase()}`);

const mapInteractionConfigValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(mapInteractionConfigValue);
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, nestedValue]) => [
      interactionConfigKey(key),
      mapInteractionConfigValue(nestedValue)
    ])
  );
};

const mapInteractionHostedTool = (tool: HostedToolDefinition) => {
  if (tool.provider && tool.provider !== "gemini") {
    throw new UnsupportedFeatureError(
      `Provider "gemini" does not support hosted tools declared for provider "${tool.provider}".`
    );
  }

  const type = interactionHostedToolTypes[tool.type];
  if (!type) {
    throw new UnsupportedFeatureError(
      `Provider "gemini" does not support hosted tool type "${tool.type}" through the Interactions API.`
    );
  }

  const rawConfig = tool.config && typeof tool.config === "object"
    ? { ...(tool.config as Record<string, unknown>) }
    : {};
  if (type === "computer_use" && rawConfig.environment === undefined && typeof rawConfig.screen === "string") {
    rawConfig.environment = rawConfig.screen;
  }
  delete rawConfig.screen;
  delete rawConfig.type;

  return {
    type,
    ...(mapInteractionConfigValue(rawConfig) as Record<string, unknown>)
  };
};

const mapInteractionTools = (tools: ToolSet) => {
  const mapped = Object.values(tools).map((tool) => {
    if (isCallableToolDefinition(tool)) {
      return {
        type: "function",
        name: tool.name,
        ...(tool.description ? { description: tool.description } : {}),
        parameters: toGenerateContentSchema(toolInputJsonSchema(tool.schema))
      };
    }
    return mapInteractionHostedTool(tool);
  });

  return mapped.length ? mapped : undefined;
};

export class GeminiInteractionsClient implements InteractionsClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  private url(path: string, query: Record<string, string | number | undefined> = {}) {
    return appendQuery(`${this.baseURL}/${path}`, { key: this.apiKey, ...query });
  }

  private body(input: InteractionCreateInput, stream = false) {
    assertLongDecodeInteraction(input);
    const tools = input.tools ? toToolSet(input.tools) : undefined;
    const body = {
      ...(input.modelId ? { model: input.modelId } : {}),
      ...(input.agent ? { agent: input.agent } : {}),
      input: input.input,
      ...(input.previousInteractionId ? { previous_interaction_id: input.previousInteractionId } : {}),
      ...(tools ? { tools: mapInteractionTools(tools) } : {}),
      ...(input.systemInstruction ? { system_instruction: input.systemInstruction } : {}),
      ...(input.responseFormat !== undefined ? { response_format: input.responseFormat } : {}),
      ...(input.generationConfig !== undefined ? { generation_config: input.generationConfig } : {}),
      ...(input.agentConfig !== undefined ? { agent_config: input.agentConfig } : {}),
      ...(input.environment !== undefined ? { environment: input.environment } : {}),
      ...(input.labels !== undefined ? { labels: input.labels } : {}),
      ...(input.background !== undefined ? { background: input.background } : {}),
      ...(input.store !== undefined ? { store: input.store } : {}),
      ...(stream ? { stream: true } : {}),
      ...(input.providerOptions ?? {}),
      ...(input.continuationToken !== undefined ? { continuation_token: input.continuationToken } : {})
    };
    if (input.providerOptions?.max_tool_calls !== undefined) throw new UnsupportedFeatureError("Gemini Interactions max_tool_calls is not verified as an effective hosted-tool limit.");
    assertCurrentGeminiInteractionBody(body);
    return body;
  }

  async create(input: InteractionCreateInput) {
    const { signal, cleanup } = withTimeoutSignal(input);
    const send = async (segment: InteractionCreateInput) => {
      const body = JSON.stringify(this.body(segment));
      const response = await withRetry(
        () => this.fetcher(this.url("interactions"), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(segment.modelId === "lyria-4" ? { "Api-Revision": "2026-05-20" } : {})
          },
          signal,
          body
        }),
        { ...input, abortSignal: signal }
      );
      return normalizeInteraction(await parseJson(response));
    };
    try {
      return shouldContinueLongDecodeInteraction(input) ? await createLongDecodeInteraction(input, send, signal) : await send(input);
    } finally {
      cleanup();
    }
  }

  async get(input: InteractionGetInput) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(() => this.fetcher(this.url(`interactions/${encodeGeminiPathSegment(input.id, "Gemini interaction ID")}`), { method: "GET", signal }), input);
      return normalizeInteraction(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async cancel(input: InteractionCancelInput) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(this.url(`interactions/${encodeGeminiPathSegment(input.id, "Gemini interaction ID")}/cancel`), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal
          }),
        input
      );
      return normalizeInteraction(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async delete(input: InteractionDeleteInput) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () => this.fetcher(this.url(`interactions/${encodeGeminiPathSegment(input.id, "Gemini interaction ID")}`), { method: "DELETE", signal }),
        input
      );
      if (!response.ok) {
        await parseJson(response);
      }
      const bytes = await readBodyWithLimit(response, {
        maxBytes: MAX_JSON_RESPONSE_BYTES,
        provider: "gemini",
        endpoint: "interactions/delete"
      });
      const text = new TextDecoder().decode(bytes);
      return {
        id: input.id,
        rawResponse: text ? JSON.parse(text) : undefined
      };
    } finally {
      cleanup();
    }
  }

  private async requestInteractionStream(
    input: InteractionCreateInput | InteractionResumeInput
  ): Promise<AsyncIterable<StreamEvent>> {
    const { signal, cleanup } = withTimeoutSignal(input);
    const resumeInput = "id" in input ? input : undefined;
    const response = await withRetry(
      () =>
        resumeInput
          ? this.fetcher(
              this.url(`interactions/${encodeGeminiPathSegment(resumeInput.id, "Gemini interaction ID")}`, {
                stream: "true",
                last_event_id: resumeInput.lastEventId
              }),
              {
                method: "GET",
                headers: { accept: "text/event-stream" },
                signal
              }
            )
          : this.fetcher(this.url("interactions"), {
              method: "POST",
              headers: {
                accept: "text/event-stream",
                "content-type": "application/json"
              },
              signal,
              body: JSON.stringify(this.body(input as InteractionCreateInput, true))
            }),
      { ...input, abortSignal: signal }
    ).catch((error) => { cleanup(); throw error; });

    return (async function* () {
      const functionCalls = new Map<
        number,
        { id?: string; name?: string; arguments?: JsonValue; partialArguments: string }
      >();
      let finished = false;
      try {
        for await (const event of streamSSE(response)) {
          signal.throwIfAborted();
          if (event.data === "[DONE]") break;
          const json = JSON.parse(event.data);
          const eventType = json.event_type ?? json.type ?? event.event;
          if (eventType === "error") {
            const providerError = json.error;
            const providerMessage = typeof providerError?.message === "string" ? providerError.message : undefined;
            const providerStatus = typeof providerError?.code === "number" && providerError.code >= 400 && providerError.code <= 599
              ? providerError.code
              : 500;
            throw new ProviderHTTPError(
              providerMessage
                ? `Gemini Interactions stream failed: ${providerMessage}`
                : "Gemini Interactions stream failed.",
              providerStatus,
              { responseBody: JSON.stringify(json) }
            );
          }
          const index = typeof json.index === "number" ? json.index : -1;
          let normalized = false;

          if (eventType === "step.start") {
            const step = json.step;
            if (step?.type === "function_call" && index >= 0) {
              functionCalls.set(index, {
                id: step.id,
                name: step.name,
                arguments: step.arguments,
                partialArguments: ""
              });
            }
            for (const content of interactionContent(step)) {
              if (content.type === "text" && typeof content.text === "string" && content.text) {
                yield { type: "text-delta", textDelta: content.text } satisfies StreamEvent;
                normalized = true;
              }
            }
          } else if (eventType === "step.delta") {
            const delta = json.delta;
            if (delta?.type === "text" && typeof delta.text === "string" && delta.text) {
              yield { type: "text-delta", textDelta: delta.text } satisfies StreamEvent;
              normalized = true;
            } else if (delta?.type === "arguments" && index >= 0) {
              const call = functionCalls.get(index);
              if (call && typeof delta.partial_arguments === "string") {
                call.partialArguments += delta.partial_arguments;
              }
            }
          } else if (eventType === "step.stop" && index >= 0) {
            const call = functionCalls.get(index);
            if (call?.name) {
              let argumentsValue = call.arguments;
              if (argumentsValue === undefined && call.partialArguments) {
                try {
                  argumentsValue = JSON.parse(call.partialArguments) as JsonValue;
                } catch {
                  // Preserve malformed or partial provider arguments as provider data below.
                }
              }
              if (argumentsValue !== undefined) {
                yield {
                  type: "tool-call",
                  toolCall: {
                    id: call.id ?? `interaction-step-${index}`,
                    name: call.name,
                    input: argumentsValue,
                    providerMetadata: { interactionStepIndex: index }
                  }
                } satisfies StreamEvent;
                normalized = true;
              }
              functionCalls.delete(index);
            }
          }

          if (!normalized && !["step.start", "step.delta", "step.stop"].includes(eventType ?? "")) {
            const legacyText =
              json.text ??
              json.delta?.text ??
              json.output?.text ??
              (Array.isArray(json.outputs)
                ? json.outputs.find((output: any) => typeof output.text === "string")?.text
                : undefined);
            if (typeof legacyText === "string" && legacyText) {
              yield { type: "text-delta", textDelta: legacyText } satisfies StreamEvent;
              normalized = true;
            }
          }

          const emittedProviderEvent = typeof json.event_id === "string" && json.event_id.length > 0;
          if (emittedProviderEvent) {
            yield { type: "provider-data", provider: "gemini", data: json } satisfies StreamEvent;
          }

          if (!normalized && !emittedProviderEvent) {
            yield { type: "provider-data", provider: "gemini", data: json } satisfies StreamEvent;
          }

          const status = json.interaction?.status ?? json.status;
          const terminalStatus = eventType === "interaction.completed" ? status ?? "completed"
            : eventType === "interaction.requires_continuation" ? "requires_continuation" : status;
          const isStatusEvent = eventType === "interaction.status_update" || eventType === "interaction.requires_action";
          const isLegacyTerminalStatus = !eventType && [
            "requires_action",
            "requires_continuation",
            "completed",
            "failed",
            "cancelled",
            "incomplete",
            "budget_exceeded"
          ].includes(status);
          if (!finished && (eventType === "interaction.completed" || eventType === "interaction.requires_continuation" || isStatusEvent || isLegacyTerminalStatus || json.done)) {
            if (terminalStatus === "requires_continuation" && eventType === "interaction.status_update") continue;
            const finishReason = terminalStatus === "requires_action"
              ? "tool-calls"
              : terminalStatus === "incomplete" || terminalStatus === "budget_exceeded" || terminalStatus === "requires_continuation"
                ? "length"
                : terminalStatus === "failed" || terminalStatus === "cancelled"
                  ? "error"
                  : terminalStatus === "completed" || json.done
                    ? "stop"
                    : undefined;
            if (finishReason) {
              finished = true;
              yield {
                type: "finish",
                finishReason,
                providerFinishReason: terminalStatus,
                usage: normalizeInteractionUsage(json.interaction?.usage ?? json.metadata?.total_usage ?? json.usage)
              } satisfies StreamEvent;
            }
          }
        }
      } finally {
        await response.body?.cancel().catch(() => {});
        cleanup();
      }
    })();
  }

  async stream(input: InteractionCreateInput): Promise<AsyncIterable<StreamEvent>> {
    if (!shouldContinueLongDecodeInteraction(input)) return this.requestInteractionStream(input);
    const { signal, cleanup } = withTimeoutSignal(input);
    const send = (segment: InteractionCreateInput) => this.requestInteractionStream({
      ...segment, timeoutMs: undefined, abortSignal: signal
    });
    const first = await send(input).catch((error) => { cleanup(); throw error; });
    return (async function* () {
      try {
        yield* streamLongDecodeInteraction(input, first, send, signal);
      } finally {
        cleanup();
      }
    })();
  }

  async resume(input: InteractionResumeInput): Promise<AsyncIterable<StreamEvent>> {
    return this.requestInteractionStream(input);
  }
}
