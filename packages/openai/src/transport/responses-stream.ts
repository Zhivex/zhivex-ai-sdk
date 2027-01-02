import {
  ProviderHTTPError,
  ProviderResponseTooLargeError,
  ProviderToolCallError,
  streamSSE,
  type GenerateResult,
  type GeneratedMedia,
  type JsonValue,
  type StreamEvent
} from "@zhivex-ai/core/provider";
import {
  DEFAULT_HOSTED_IMAGE_EVENT_BYTES,
  DEFAULT_HOSTED_IMAGE_TOTAL_BYTES,
  DEFAULT_TOOL_CALL_ARGUMENT_CHARS,
  HOSTED_IMAGE_EVENT_JSON_OVERHEAD_CHARS,
  attachTerminalUsage,
  type TransportContext
} from "./context.js";
import {
  normalizeImageGenerationCall,
  normalizeImageGenerationPartialImage,
  type OpenAIImageOutputFormat
} from "./image-events.js";
import {
  normalizeResponsesFinishReason,
  parseApplyPatchCallInput,
  parseComputerCallInput,
  parseResponsesProviderData,
  parseResponsesToolArguments,
  parseShellCallInput,
  responsesUsage
} from "./responses-output.js";
import type { ResponsesStreamFailure } from "./types.js";

export const streamResponses = async function* (
  ctx: TransportContext,
  response: Response,
  multiAgentEnabled = false,
  localTools: Map<string, string> = new Map(),
  imageGeneration?: {
    outputFormat: OpenAIImageOutputFormat;
    eventMaxBytes?: number;
    totalMaxBytes?: number;
  },
  toolCallArgumentChars = DEFAULT_TOOL_CALL_ARGUMENT_CHARS
): AsyncGenerator<StreamEvent, void, undefined> {
  type ToolBuffer = {
    itemId?: string;
    callId?: string;
    name?: string;
    deltaArguments: string;
    finalArguments?: string;
    argumentsDone: boolean;
    outputItemDone: boolean;
    itemStatus?: string;
    outputIndex?: number;
    caller?: JsonValue;
    emitted: boolean;
    order: number;
  };

  const toolBuffers = new Map<string, ToolBuffer>();
  const toolBuffersByOutputIndex = new Map<number, ToolBuffer>();
  const pendingExecutableEvents: StreamEvent[] = [];
  const pendingExecutableProviderEvents: StreamEvent[] = [];
  const outputAgents = new Map<number, { agentName?: string }>();
  const hostedImageEventMaxBytes = imageGeneration?.eventMaxBytes ?? DEFAULT_HOSTED_IMAGE_EVENT_BYTES;
  const hostedImageTotalMaxBytes = imageGeneration?.totalMaxBytes ?? DEFAULT_HOSTED_IMAGE_TOTAL_BYTES;
  let hostedImageBytes = 0;
  let sawToolCalls = false;
  let sawRefusal = false;
  let sawTerminalResponse = false;
  let deferredToolError: ProviderToolCallError | undefined;
  let nextToolOrder = 0;
  let sawHostedItem = false;
  const streamPolicy = ctx.policy.stream ?? {};
  const effectsPossible = () => sawToolCalls || (streamPolicy.hostedItemsImplyEffects === true && sawHostedItem);
  const pendingToolCalls = () => deferredToolError !== undefined || toolBuffers.size > 0 || pendingExecutableEvents.length > 0 || sawToolCalls;
  const hostError = (kind: ResponsesStreamFailure["kind"], detail: Partial<ResponsesStreamFailure> = {}) =>
    streamPolicy.error?.({ kind, pendingToolCalls: pendingToolCalls(), effectsPossible: effectsPossible(), ...detail });
  const withUsage = (error: ProviderToolCallError, raw: unknown) => attachTerminalUsage(error, responsesUsage(ctx, raw));

  const recordHostedImageBytes = (image: GeneratedMedia) => {
    const receivedBytes = hostedImageBytes + (image.data?.byteLength ?? 0);
    if (receivedBytes > hostedImageTotalMaxBytes) {
      throw new ProviderResponseTooLargeError({
        maxBytes: hostedImageTotalMaxBytes,
        receivedBytes,
        provider: ctx.provider,
        endpoint: "hosted image generation stream"
      });
    }
    hostedImageBytes = receivedBytes;
  };

  const toolBufferKey = (itemId: unknown, outputIndex: unknown) => {
    if (typeof itemId === "string" && itemId.length > 0) {
      return `item:${itemId}`;
    }
    if (typeof outputIndex === "number" && Number.isSafeInteger(outputIndex) && outputIndex >= 0) {
      return `output:${outputIndex}`;
    }
    throw ctx.toolCallError("inconsistent_metadata", effectsPossible());
  };

  const getToolBuffer = (key: string, itemId: unknown, outputIndex: unknown): ToolBuffer => {
    const canonicalItemId = typeof itemId === "string" && itemId.length > 0 ? itemId : undefined;
    const canonicalOutputIndex =
      typeof outputIndex === "number" && Number.isSafeInteger(outputIndex) && outputIndex >= 0
        ? outputIndex
        : undefined;
    const bindItemId = (toolCall: ToolBuffer) => {
      if (
        canonicalItemId !== undefined &&
        toolCall.itemId !== undefined &&
        toolCall.itemId !== canonicalItemId
      ) {
        throw ctx.toolCallError("inconsistent_metadata", effectsPossible());
      }
      if (canonicalItemId !== undefined) {
        toolCall.itemId = canonicalItemId;
      }
    };
    const bindOutputIndex = (toolCall: ToolBuffer) => {
      if (canonicalOutputIndex === undefined) {
        return;
      }
      if (toolCall.outputIndex !== undefined && toolCall.outputIndex !== canonicalOutputIndex) {
        throw ctx.toolCallError("inconsistent_metadata", effectsPossible());
      }
      const indexed = toolBuffersByOutputIndex.get(canonicalOutputIndex);
      if (indexed && indexed !== toolCall) {
        throw ctx.toolCallError("inconsistent_metadata", effectsPossible());
      }
      toolCall.outputIndex = canonicalOutputIndex;
      toolBuffersByOutputIndex.set(canonicalOutputIndex, toolCall);
    };

    const existing = toolBuffers.get(key);
    if (existing) {
      bindItemId(existing);
      bindOutputIndex(existing);
      return existing;
    }

    if (canonicalOutputIndex !== undefined) {
      const indexed = toolBuffersByOutputIndex.get(canonicalOutputIndex);
      if (indexed) {
        bindItemId(indexed);
        toolBuffers.set(key, indexed);
        return indexed;
      }
    }

    const created: ToolBuffer = {
      ...(canonicalItemId !== undefined ? { itemId: canonicalItemId } : {}),
      deltaArguments: "",
      argumentsDone: false,
      outputItemDone: false,
      emitted: false,
      order: nextToolOrder++,
      ...(canonicalOutputIndex !== undefined ? { outputIndex: canonicalOutputIndex } : {})
    };
    toolBuffers.set(key, created);
    if (created.outputIndex !== undefined) {
      toolBuffersByOutputIndex.set(created.outputIndex, created);
    }
    return created;
  };

  const mergeToolString = (toolCall: ToolBuffer, field: "callId" | "name", value: unknown) => {
    if (typeof value !== "string" || value.length === 0) {
      return;
    }
    if (toolCall[field] !== undefined && toolCall[field] !== value) {
      throw ctx.toolCallError("inconsistent_metadata", effectsPossible());
    }
    toolCall[field] = value;
  };

  const ensureArgumentLimit = (argumentsValue: string) => {
    if (argumentsValue.length > toolCallArgumentChars) {
      throw ctx.toolCallError("arguments_too_large", effectsPossible());
    }
  };

  const setFinalArguments = (toolCall: ToolBuffer, argumentsValue: unknown) => {
    if (typeof argumentsValue !== "string") {
      return;
    }
    ensureArgumentLimit(argumentsValue);
    if (toolCall.finalArguments !== undefined && toolCall.finalArguments !== argumentsValue) {
      throw ctx.toolCallError("inconsistent_metadata", effectsPossible());
    }
    if (toolCall.deltaArguments.length > 0 && toolCall.deltaArguments !== argumentsValue) {
      throw ctx.toolCallError("inconsistent_metadata", effectsPossible());
    }
    toolCall.finalArguments = argumentsValue;
  };

  const materializeToolCalls = (): StreamEvent[] => {
    const pending = [...new Set(toolBuffers.values())]
      .filter((toolCall) => !toolCall.emitted)
      .sort((left, right) =>
        (left.outputIndex ?? Number.MAX_SAFE_INTEGER) - (right.outputIndex ?? Number.MAX_SAFE_INTEGER) ||
        left.order - right.order
      );

    const events = pending.map((toolCall) => {
      if (
        !toolCall.callId ||
        !toolCall.name ||
        (!toolCall.argumentsDone && !toolCall.outputItemDone)
      ) {
        throw ctx.toolCallError("incomplete_arguments", effectsPossible());
      }
      if (toolCall.itemStatus === "failed" || toolCall.itemStatus === "incomplete") {
        throw ctx.toolCallError(
          toolCall.itemStatus === "failed" ? "response_failed" : "incomplete_arguments",
          effectsPossible()
        );
      }

      const rawArguments = toolCall.finalArguments ?? toolCall.deltaArguments;
      const input = parseResponsesToolArguments(ctx, rawArguments, toolCallArgumentChars, effectsPossible());
      return {
        type: "tool-call",
        toolCall: {
          id: toolCall.callId,
          name: toolCall.name,
          input,
          ...(toolCall.caller !== undefined ? { providerMetadata: { caller: toolCall.caller } } : {})
        }
      } satisfies StreamEvent;
    });

    for (const toolCall of pending) {
      toolCall.emitted = true;
    }
    if (events.length > 0) {
      sawToolCalls = true;
    }
    return events;
  };

  const maxHostedImageEventChars = Math.min(
    Number.MAX_SAFE_INTEGER,
    4 * Math.ceil(hostedImageEventMaxBytes / 3) + HOSTED_IMAGE_EVENT_JSON_OVERHEAD_CHARS
  );
  const events = streamSSE(response, imageGeneration
    ? { maxEventChars: maxHostedImageEventChars, maxBufferChars: maxHostedImageEventChars }
    : undefined);
  const guarded = async function* () {
    try {
      yield* events;
    } catch (cause) {
      throw hostError("interrupted", { cause }) ?? cause;
    }
  };
  for await (const event of streamPolicy.error ? guarded() : events) {
    if (event.data === "[DONE]") {
      break;
    }

    let json: any;
    try {
      json = JSON.parse(event.data);
    } catch (error) {
      const custom = hostError("invalid-json", { cause: error });
      if (custom) throw custom;
      if (toolBuffers.size > 0 || sawToolCalls) {
        throw ctx.toolCallError("stream_truncated", effectsPossible());
      }
      throw error;
    }
    const type = json.type as string | undefined;
    if (deferredToolError) {
      if (type === "response.completed" || type === "response.failed" || type === "response.incomplete") {
        const status = typeof json.response?.status === "string" ? json.response.status : type.slice("response.".length);
        if (!streamPolicy.finishBeforeFailure || (status !== "failed" && status !== "incomplete")) {
          throw withUsage(deferredToolError, json.response?.usage);
        }
        deferredToolError = undefined;
      } else {
        continue;
      }
    }

    if (sawTerminalResponse) {
      continue;
    }

    if (type === "response.image_generation_call.partial_image" && ctx.extensions.hostedImages) {
      const normalized = normalizeImageGenerationPartialImage(
        json,
        imageGeneration?.outputFormat ?? "png",
        hostedImageEventMaxBytes,
        ctx.provider
      );
      if (normalized) {
        recordHostedImageBytes(normalized.image);
        sawHostedItem = true;
        yield {
          type: "image-generation",
          provider: ctx.provider,
          image: normalized.image,
          partial: true,
          id: normalized.callId,
          index: normalized.partialImageIndex,
          providerMetadata: normalized.providerMetadata as Record<string, JsonValue>
        } satisfies StreamEvent;
      }
      continue;
    }

    if (type === "error") {
      const custom = hostError("error-event", { event: json });
      if (custom) throw custom;
      if (toolBuffers.size > 0 || pendingExecutableEvents.length > 0 || sawToolCalls) {
        throw ctx.toolCallError("response_failed", effectsPossible());
      }
      throw new ProviderHTTPError(
        `${ctx.label} Responses stream failed: ${json.error?.message ?? json.message ?? "unknown error"}`,
        500,
        { responseBody: JSON.stringify(json) }
      );
    }

    if (
      type === "response.output_text.delta" &&
      typeof json.delta === "string" &&
      (!multiAgentEnabled ||
        (outputAgents.get(json.output_index)?.agentName ?? "/root") === "/root")
    ) {
      yield { type: "text-delta", textDelta: json.delta } satisfies StreamEvent;
      continue;
    }

    if (
      type === "response.refusal.delta" &&
      typeof json.delta === "string" &&
      (!multiAgentEnabled ||
        (outputAgents.get(json.output_index)?.agentName ?? "/root") === "/root")
    ) {
      sawRefusal = true;
      yield { type: "text-delta", textDelta: json.delta } satisfies StreamEvent;
      continue;
    }

    if (type === "response.output_item.added" || type === "response.output_item.done") {
      const item = json.item;
      let handledLocalToolCall = false;
      const isLocalExecutableItem =
        item?.type === "function_call" ||
        (item?.type === "shell_call" && localTools.has("shell")) ||
        (item?.type === "apply_patch_call" && localTools.has("apply_patch")) ||
        (item?.type === "computer_call" && ctx.extensions.computerCalls);

      if (
        type === "response.output_item.done" &&
        isLocalExecutableItem &&
        typeof item.status === "string" &&
        item.status !== "completed"
      ) {
        deferredToolError = ctx.toolCallError(
          item.status === "failed" ? "response_failed" : "incomplete_arguments",
          effectsPossible()
        );
        continue;
      }

      if (item?.type === "image_generation_call" && type === "response.output_item.done" && ctx.extensions.hostedImages) {
        sawHostedItem = true;
        const normalized = normalizeImageGenerationCall(
          item,
          imageGeneration?.outputFormat ?? "png",
          hostedImageEventMaxBytes,
          ctx.provider
        );
        if (normalized?.image) {
          recordHostedImageBytes(normalized.image);
          yield {
            type: "image-generation",
            provider: ctx.provider,
            image: normalized.image,
            partial: false,
            id: normalized.id,
            providerMetadata: normalized.providerMetadata as Record<string, JsonValue>
          } satisfies StreamEvent;
        }
      }
      if (typeof json.output_index === "number" && item?.type === "message") {
        outputAgents.set(json.output_index, {
          agentName: item.agent?.agent_name
        });
      }
      if (item?.type === "function_call") {
        const itemId = item.id ?? json.item_id;
        const key = toolBufferKey(itemId, json.output_index);
        const existing = getToolBuffer(key, itemId, json.output_index);
        mergeToolString(existing, "callId", item.call_id);
        mergeToolString(existing, "name", item.name);
        if (ctx.extensions.programmaticToolCalling && item.caller && typeof item.caller === "object") {
          existing.caller = item.caller as JsonValue;
        }
        if (type === "response.output_item.done") {
          existing.outputItemDone = true;
          existing.itemStatus = typeof item.status === "string" ? item.status : existing.itemStatus;
          setFinalArguments(existing, item.arguments);
        } else if (typeof item.arguments === "string" && item.arguments.length > 0) {
          ensureArgumentLimit(item.arguments);
          existing.deltaArguments = item.arguments;
        }
      }

      if (item?.type === "shell_call" && type === "response.output_item.done" && localTools.has("shell")) {
        pendingExecutableEvents.push({
          type: "tool-call",
          toolCall: {
            id: item.call_id ?? item.id ?? `${json.output_index ?? "shell"}`,
            name: localTools.get("shell")!,
            input: parseShellCallInput(item) as JsonValue,
            providerMetadata: { responsesToolType: "shell" }
          }
        } satisfies StreamEvent);
        handledLocalToolCall = true;
      }

      if (item?.type === "apply_patch_call" && type === "response.output_item.done" && localTools.has("apply_patch")) {
        pendingExecutableEvents.push({
          type: "tool-call",
          toolCall: {
            id: item.call_id ?? item.id ?? `${json.output_index ?? "apply_patch"}`,
            name: localTools.get("apply_patch")!,
            input: parseApplyPatchCallInput(item) as JsonValue,
            providerMetadata: { responsesToolType: "apply_patch" }
          }
        } satisfies StreamEvent);
        handledLocalToolCall = true;
      }

      if (item?.type === "computer_call" && ctx.extensions.computerCalls && type === "response.output_item.done") {
        pendingExecutableEvents.push({
          type: "tool-call",
          toolCall: {
            id: item.call_id ?? item.id ?? `${json.output_index ?? "computer"}`,
            name: localTools.get("computer") ?? "computer",
            input: parseComputerCallInput(item) as JsonValue,
            providerMetadata: { responsesToolType: "computer", computerCallInput: JSON.stringify(parseComputerCallInput(item)) }
          }
        } satisfies StreamEvent);
        handledLocalToolCall = true;
      }

      const providerData = parseResponsesProviderData(ctx, item);
      if (providerData && type === "response.output_item.done" && !handledLocalToolCall) {
        sawHostedItem = true;
        yield {
          type: "provider-data",
          provider: ctx.provider,
          data: providerData
        } satisfies StreamEvent;
      }
      if (item && type === "response.output_item.done") {
        const outputEvent = {
          type: "provider-data",
          provider: ctx.provider,
          data: {
            type: "responses_output",
            items: [item]
          } as JsonValue
        } satisfies StreamEvent;
        if (item.type === "function_call" || handledLocalToolCall) {
          pendingExecutableProviderEvents.push(outputEvent);
        } else {
          yield outputEvent;
        }
      }
      continue;
    }

    if (type === "response.function_call_arguments.delta") {
      const key = toolBufferKey(json.item_id, json.output_index);
      const existing = getToolBuffer(key, json.item_id, json.output_index);
      mergeToolString(existing, "callId", json.call_id);
      mergeToolString(existing, "name", json.name);
      if (typeof json.delta === "string") {
        const nextArguments = existing.deltaArguments + json.delta;
        ensureArgumentLimit(nextArguments);
        existing.deltaArguments = nextArguments;
      }
      continue;
    }

    if (type === "response.function_call_arguments.done") {
      const key = toolBufferKey(json.item_id, json.output_index);
      const existing = getToolBuffer(key, json.item_id, json.output_index);
      mergeToolString(existing, "callId", json.call_id);
      mergeToolString(existing, "name", json.name);
      existing.argumentsDone = true;
      setFinalArguments(existing, json.arguments);
      continue;
    }

    if (type === "response.completed" || type === "response.failed" || type === "response.incomplete") {
      const responseData = json.response ?? {};
      const responseStatus = typeof responseData.status === "string"
        ? responseData.status
        : type.slice("response.".length);
      sawTerminalResponse = true;

      if (responseStatus === "completed") {
        let materialized: StreamEvent[];
        try { materialized = materializeToolCalls(); }
        catch (error) {
          if (error instanceof ProviderToolCallError) throw withUsage(error, responseData.usage);
          throw error;
        }
        for (const toolCallEvent of materialized) yield toolCallEvent;
        if (pendingExecutableEvents.length > 0) {
          sawToolCalls = true;
          for (const toolCallEvent of pendingExecutableEvents) {
            yield toolCallEvent;
          }
        }
        for (const providerEvent of pendingExecutableProviderEvents) {
          yield providerEvent;
        }
      } else if (
        !streamPolicy.finishBeforeFailure &&
        (responseStatus === "failed" || responseStatus === "incomplete") &&
        (toolBuffers.size > 0 || pendingExecutableEvents.length > 0 || sawToolCalls)
      ) {
        throw withUsage(ctx.toolCallError(
          responseStatus === "failed" ? "response_failed" : "response_incomplete",
          effectsPossible()
        ), responseData.usage);
      }

      if (typeof responseData.id === "string") {
        yield {
          type: "provider-data",
          provider: ctx.provider,
          data: { responseId: responseData.id }
        } satisfies StreamEvent;
      }
      yield {
        type: "finish",
        finishReason: normalizeResponsesFinishReason(ctx, responseData, responseStatus, sawToolCalls, sawRefusal),
        providerFinishReason: responseStatus,
        usage: responsesUsage(ctx, responseData.usage)
      } satisfies StreamEvent;
      if (streamPolicy.finishBeforeFailure && responseStatus === "failed") {
        throw withUsage(ctx.toolCallError("response_failed", effectsPossible()), responseData.usage);
      }
      if (streamPolicy.endAtTerminalEvent) return;
      continue;
    }
  }

  if (!sawTerminalResponse) {
    const custom = hostError("truncated");
    if (custom) throw custom;
  }
  if (
    !sawTerminalResponse &&
    (deferredToolError || toolBuffers.size > 0 || pendingExecutableEvents.length > 0 || sawToolCalls)
  ) {
    throw ctx.toolCallError("stream_truncated", effectsPossible());
  }
};

export const streamGenerateResult = async function* (ctx: TransportContext, result: GenerateResult): AsyncGenerator<StreamEvent, void, undefined> {
  for (const message of result.messages ?? (result.message ? [result.message] : [])) {
    for (const part of message.parts) {
      if (part.type === "text" && part.text) {
        yield { type: "text-delta", textDelta: part.text } satisfies StreamEvent;
      } else if (part.type === "tool-call") {
        yield { type: "tool-call", toolCall: part.toolCall } satisfies StreamEvent;
      } else if (part.type === "provider-data") {
        yield {
          type: "provider-data",
          provider: part.provider,
          data: part.data
        } satisfies StreamEvent;
      }
    }
  }
  for (const image of result.images ?? []) {
    yield {
      type: "image-generation",
      provider: ctx.provider,
      image,
      partial: false
    } satisfies StreamEvent;
  }
  yield {
    type: "finish",
    finishReason: result.finishReason,
    providerFinishReason: result.providerFinishReason,
    usage: result.usage,
    providerRequestCount: result.providerRequestCount
  } satisfies StreamEvent;
};
