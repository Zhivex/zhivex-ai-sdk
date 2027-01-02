import {
  toUIMessage,
  toUIMessageStream,
  type AgentStreamEvent,
  type UIMessage,
  type UIMessageChunk,
  type UIProjection,
  type UIPublicErrorSource,
  type UIPublicProjectionOptions
} from "@zhivex-ai/core/ui";
import type { ChatStreamChunk, ChatTransport } from "./types.js";

export type { UIProjection, UIPublicErrorSource, UIPublicProjectionOptions };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isPublicProjection = (projection: UIProjection | undefined): projection is UIProjection =>
  projection !== undefined && projection !== "full";

async function* single(event: unknown): AsyncGenerator<AgentStreamEvent> {
  yield event as AgentStreamEvent;
}

/**
 * Applies the core public projection to one UI chunk. Core 1.44 exposes that
 * projection only through `toUIMessageStream()`, so the chunk is mapped again.
 */
export const projectChatChunk = async (
  chunk: ChatStreamChunk,
  projection: UIProjection
): Promise<ChatStreamChunk | undefined> => {
  if (!isPublicProjection(projection)) return chunk;
  if (!isRecord(chunk) || typeof chunk.type !== "string") return undefined;
  const replay = chunk.replay === undefined ? {} : { replay: chunk.replay };
  // A dropped chunk still advances the replay cursor.
  const dropped = chunk.replay === undefined ? undefined : { type: "stream-skip", ...replay };
  if (chunk.type === "stream-start" || chunk.type === "stream-end") return { type: chunk.type, ...replay };
  if (chunk.type === "session-finish") {
    return { type: "session-finish", sessionId: chunk.sessionId, status: chunk.status, ...replay } as ChatStreamChunk;
  }
  const messageId = typeof chunk.messageId === "string" ? chunk.messageId : "";
  let event: unknown = chunk;
  if (chunk.type === "error") event = { type: "error", error: chunk.error ?? {} };
  // Restore the event fields that core reads when it maps a chunk again.
  if (chunk.type === "agent-step-finish" && isRecord(chunk.step)) {
    event = { type: chunk.type, step: { ...chunk.step, response: { usage: chunk.step.usage } } };
  }
  const image = chunk.type === "image-generation" && isRecord(chunk.image) ? chunk.image : undefined;
  if (image) event = { ...chunk, image: { ...image, data: undefined } };
  for await (const projected of toUIMessageStream(single(event), {
    messageId, includeAgentRunFinish: true, projection
  })) {
    let output: UIMessageChunk = projected.type === "text-delta" || projected.type === "tool-call" ||
      projected.type === "tool-result" || projected.type === "tool-approval-request"
      ? { ...projected, role: (chunk.role ?? projected.role) as never }
      : projected;
    if (image && output.type === "image-generation" && typeof image.data === "string") {
      output = { ...output, image: { ...output.image, data: image.data, encoding: "base64" } };
    }
    return { ...output, ...replay };
  }
  return dropped;
};

/** Applies the core public projection to history loaded into chat state. `system` messages are omitted. */
export const projectChatMessages = <T extends UIMessage>(
  messages: readonly T[],
  projection: UIProjection = "public"
): T[] => {
  if (!isPublicProjection(projection)) return [...messages];
  return messages
    .filter((message) => message.role !== "system")
    .map((message) => ({ ...message, parts: toUIMessage(message, message.id, { projection }).parts }));
};

async function* projectStream(source: AsyncIterable<ChatStreamChunk>, projection: UIProjection) {
  for await (const chunk of source) {
    const projected = await projectChatChunk(chunk, projection);
    if (projected) yield projected;
  }
}

/**
 * Wraps a transport so chunks reach chat state through the core public
 * projection. Transport failures keep their type and code. Apply the
 * projection on the server to keep data out of the browser.
 */
export const createProjectedChatTransport = (
  transport: ChatTransport,
  projection: UIProjection = "public"
): ChatTransport => ({
  supportsReload: transport.supportsReload,
  supportsReconnect: transport.supportsReconnect,
  send: (request) => projectStream(transport.send(request), projection),
  ...(transport.reconnect ? { reconnect: (request) => projectStream(transport.reconnect!(request), projection) } : {}),
  ...(transport.cancel ? { cancel: (request) => transport.cancel!(request) } : {}),
  ...(transport.requestCancellation
    ? { requestCancellation: (request) => transport.requestCancellation!(request) }
    : {})
});
