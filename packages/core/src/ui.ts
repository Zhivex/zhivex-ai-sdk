import type {
  AgentStep,
  AgentStreamEvent,
  GeneratedMedia,
  GenerateTextOutput,
  JsonValue,
  ModelMessage,
  StreamTextResult,
  UIAgentStepSummary,
  UIMessage,
  UIMessageChunk,
  UIMessageGeneratedMedia
} from "./types.js";
import { serializeJsonValue } from "./messages.js";
import { createSecureId } from "#secure-id";
import { projectChunks, projectParts, resolvePublicProjection, type UIProjection } from "./ui-projection.js";

export type { UIProjection, UIPublicErrorSource, UIPublicProjectionOptions } from "./ui-projection.js";

const randomId = () => createSecureId("msg");

export interface UIMessageOptions {
  /** Opt-in public projection for untrusted clients. Defaults to `"full"`. */
  projection?: UIProjection;
}

export interface UIMessageStreamOptions extends UIMessageOptions {
  messageId?: string;
  includeAgentRunFinish?: boolean;
}

const toJsonSafeMetadata = (
  metadata: Record<string, unknown> | undefined
): Record<string, JsonValue> | undefined => {
  if (!metadata) {
    return undefined;
  }

  try {
    const serialized = serializeJsonValue(metadata);
    return typeof serialized === "object" && serialized !== null && !Array.isArray(serialized)
      ? serialized
      : undefined;
  } catch {
    return undefined;
  }
};

const toBase64 = (data: Uint8Array): string => {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(data).toString("base64");
  }

  let binary = "";
  const chunkSize = 32_768;
  for (let offset = 0; offset < data.length; offset += chunkSize) {
    binary += String.fromCharCode(...data.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
};

const toUIAgentStep = (step: AgentStep): UIAgentStepSummary => ({
  index: step.index,
  status: step.status,
  ...(step.startedAt !== undefined ? { startedAt: step.startedAt } : {}),
  ...(step.finishedAt !== undefined ? { finishedAt: step.finishedAt } : {}),
  ...(step.response?.usage ? { usage: step.response.usage } : {}),
  ...(step.error?.message ? { error: { message: step.error.message } } : {})
});

const toUIMessageGeneratedMedia = (media: GeneratedMedia): UIMessageGeneratedMedia => ({
  data: media.data ? toBase64(media.data) : undefined,
  encoding: media.data ? "base64" : undefined,
  uri: media.uri,
  mediaType: media.mediaType,
  text: media.text,
  providerMetadata: toJsonSafeMetadata(media.providerMetadata)
});

// Metering belongs to the server-side ledger, not the public conversation.
const isInternalToolUsage = (data: JsonValue) => data !== null && typeof data === "object" && !Array.isArray(data) &&
  data.type === "hosted-tool-usage" && data.audience === "internal";

export const toUIMessage = (message: ModelMessage, id: string = randomId(), options?: UIMessageOptions): UIMessage => {
  const projection = resolvePublicProjection(options?.projection);
  return {
    id,
    role: message.role,
    parts: projection
      ? projectParts(message.parts, projection)
      : message.parts.filter(part => !(part.type === "provider-data" && isInternalToolUsage(part.data)))
  };
};

/** With the public projection, `system` messages are omitted. */
export const toUIMessages = (messages: ModelMessage[], options?: UIMessageOptions): UIMessage[] => {
  const projection = resolvePublicProjection(options?.projection);
  return projection
    ? messages.filter((message) => message.role !== "system").map((message) => toUIMessage(message, undefined, { projection }))
    : messages.map((message) => toUIMessage(message));
};

export const fromUIMessage = (message: UIMessage): ModelMessage => ({
  role: message.role,
  parts: message.parts
});

export const fromUIMessages = (messages: UIMessage[]): ModelMessage[] => messages.map(fromUIMessage);

export const serializeUIMessage = (message: UIMessage): string => JSON.stringify(message);
export const deserializeUIMessage = (value: string): UIMessage => JSON.parse(value) as UIMessage;

type UIMessageStreamSource = StreamTextResult | { eventStream: AsyncIterable<AgentStreamEvent> } | AsyncIterable<AgentStreamEvent>;

/**
 * Maps generation or agent events to UI chunks. With the public projection, a
 * failure thrown by the source becomes one generic `error` chunk.
 */
export const toUIMessageStream = (
  source: UIMessageStreamSource,
  messageIdOrOptions: string | UIMessageStreamOptions = {}
): AsyncIterable<UIMessageChunk> => {
  const options: UIMessageStreamOptions = typeof messageIdOrOptions === "string"
    ? { messageId: messageIdOrOptions }
    : messageIdOrOptions;
  const messageId = options.messageId ?? randomId();
  const includeAgentRunFinish = options.includeAgentRunFinish ?? false;
  const eventStream = "eventStream" in source ? source.eventStream : source;
  const projection = resolvePublicProjection(options.projection);
  if (!projection) return mapUIMessageStream(eventStream, messageId, includeAgentRunFinish);

  let lastError: unknown;
  const observed = (async function* () {
    for await (const event of eventStream) {
      if (event.type === "error") lastError = event.error;
      yield event;
    }
  })();
  return projectChunks(mapUIMessageStream(observed, messageId, includeAgentRunFinish), projection, messageId, () => lastError);
};

const mapUIMessageStream = (
  eventStream: AsyncIterable<AgentStreamEvent>,
  messageId: string,
  includeAgentRunFinish: boolean
): AsyncIterable<UIMessageChunk> => {
  return (async function* () {
    for await (const event of eventStream) {
      if (event.type === "agent-run-update") yield event;
      if (event.type === "text-delta") {
        yield {
          type: "text-delta",
          messageId,
          role: "assistant",
          textDelta: event.textDelta
        } satisfies UIMessageChunk;
      }

      if (event.type === "tool-call") {
        yield {
          type: "tool-call",
          messageId,
          role: "assistant",
          toolCall: event.toolCall
        } satisfies UIMessageChunk;
      }

      if (event.type === "tool-result") {
        yield {
          type: "tool-result",
          messageId,
          role: "tool",
          toolResult: event.toolResult
        } satisfies UIMessageChunk;
      }

      if (event.type === "tool-approval-request") {
        yield {
          type: "tool-approval-request",
          messageId,
          role: "assistant",
          approval: event.approval
        } satisfies UIMessageChunk;
      }

      if (event.type === "provider-data") {
        if (isInternalToolUsage(event.data)) continue;
        yield {
          type: "provider-data",
          messageId,
          role: "assistant",
          provider: event.provider,
          data: event.data
        } satisfies UIMessageChunk;
      }

      if (event.type === "image-generation") {
        yield {
          type: "image-generation",
          messageId,
          role: "assistant",
          provider: event.provider,
          image: toUIMessageGeneratedMedia(event.image),
          partial: event.partial,
          id: event.id,
          index: event.index,
          providerMetadata: event.providerMetadata
        } satisfies UIMessageChunk;
      }

      if (event.type === "finish") {
        yield {
          type: "finish",
          messageId,
          finishReason: event.finishReason,
          providerFinishReason: event.providerFinishReason,
          usage: event.usage
        } satisfies UIMessageChunk;
      }

      if (event.type === "error") {
        yield {
          type: "error",
          messageId,
          error: {
            message: event.error.message
          }
        } satisfies UIMessageChunk;
      }

      if (event.type === "agent-run-start") {
        yield {
          type: "agent-run-start",
          currentStep: event.currentStep,
          maxSteps: event.maxSteps
        } satisfies UIMessageChunk;
      }

      if (event.type === "agent-step-start") {
        yield {
          type: "agent-step-start",
          stepIndex: event.stepIndex
        } satisfies UIMessageChunk;
      }

      if (event.type === "agent-step-finish") {
        yield {
          type: "agent-step-finish",
          step: toUIAgentStep(event.step)
        } satisfies UIMessageChunk;
      }

      if (event.type === "agent-approval-request") {
        yield {
          type: "agent-approval-request",
          approval: event.approval
        } satisfies UIMessageChunk;
      }

      if (event.type === "agent-approval-resolved") {
        yield {
          type: "agent-approval-resolved",
          approval: event.approval
        } satisfies UIMessageChunk;
      }

      if (event.type === "agent-compaction") {
        yield {
          type: "agent-compaction",
          compaction: event.compaction
        } satisfies UIMessageChunk;
      }

      if (event.type === "agent-run-finish" && includeAgentRunFinish) {
        yield {
          type: "agent-run-finish",
          status: event.status,
          state: event.state
        } satisfies UIMessageChunk;
      }
    }
  })();
};

export const collectUIMessage = (result: GenerateTextOutput, messageId: string = randomId(), options?: UIMessageOptions): UIMessage =>
  toUIMessage(result.messages.at(-1) ?? { role: "assistant", parts: [] }, messageId, options);
