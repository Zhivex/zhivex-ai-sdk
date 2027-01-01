import { ParseError, ProviderHTTPError } from "./errors.js";
import type { RunnerStreamResult } from "./runner-runtime.js";
import type { AgentStreamResult, StreamTextResult, UIMessageChunk } from "./types.js";
import { createSecureId } from "#secure-id";
import { toUIMessageStream, type UIMessageStreamOptions } from "./ui.js";
import { projectChunks, resolvePublicProjection } from "./ui-projection.js";

export interface UIMessageStreamResponseInit extends ResponseInit, UIMessageStreamOptions {
  onCancel?: (reason: unknown) => void | Promise<void>;
}

const encoder = new TextEncoder();

const DEFAULT_SSE_MAX_EVENT_CHARS = 1024 * 1024;
const DEFAULT_SSE_ERROR_BODY_MAX_CHARS = 64 * 1024;

export interface StreamSSEOptions {
  maxBufferChars?: number;
  maxEventChars?: number;
  maxErrorBodyChars?: number;
}

const normalizePositiveLimit = (value: number | undefined, fallback: number) => {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(1, Math.floor(value));
};

const appendTruncationNotice = (body: string, omittedChars: number) =>
  `${body}\n...[truncated after receiving ${omittedChars} additional characters]`;

const readBoundedResponseText = async (response: Response, maxChars: number) => {
  if (!response.body) {
    return "";
  }

  const reader = response.body.getReader();
  const errorDecoder = new TextDecoder();
  let body = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      const chunk = done ? errorDecoder.decode() : errorDecoder.decode(value, { stream: true });
      if (chunk) {
        const remainingChars = maxChars - body.length;
        if (remainingChars <= 0) {
          await reader.cancel("Provider error response body exceeded maximum size.").catch(() => {});
          return appendTruncationNotice(body, chunk.length);
        }

        if (chunk.length > remainingChars) {
          await reader.cancel("Provider error response body exceeded maximum size.").catch(() => {});
          return appendTruncationNotice(body + chunk.slice(0, remainingChars), chunk.length - remainingChars);
        }

        body += chunk;
      }

      if (done) {
        return body;
      }
    }
  } finally {
    reader.releaseLock();
  }
};

export async function* streamSSE(
  response: Response,
  options: StreamSSEOptions = {}
): AsyncGenerator<{ event?: string; data: string }, void, undefined> {
  const maxEventChars = normalizePositiveLimit(options.maxEventChars, DEFAULT_SSE_MAX_EVENT_CHARS);
  const maxBufferChars = normalizePositiveLimit(options.maxBufferChars, maxEventChars);
  const maxErrorBodyChars = normalizePositiveLimit(options.maxErrorBodyChars, DEFAULT_SSE_ERROR_BODY_MAX_CHARS);

  if (!response.ok) {
    const body = await readBoundedResponseText(response, maxErrorBodyChars);
    throw new ProviderHTTPError(`Streaming request failed with status ${response.status}.`, response.status, {
      responseBody: body,
      responseBodyMaxChars: maxErrorBodyChars
    });
  }

  if (!response.body) {
    throw new ParseError("Streaming response did not include a body.");
  }

  let buffer = "";
  let completed = false;
  const fragments: string[] = [];
  let fragmentChars = 0;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();

  const cancelForLimit = async (message: string): Promise<never> => {
    await reader.cancel(message).catch(() => {});
    throw new ParseError(message);
  };

  const parseEvent = (rawEvent: string) => {
    let event: string | undefined;
    const dataLines: string[] = [];

    for (const line of rawEvent.split(/\r?\n/)) {
      if (line.startsWith("event:")) {
        event = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }

    const data = dataLines.join("\n");
    return data.length ? { event, data } : undefined;
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      completed = done;
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });

      while (true) {
        const separatorMatch = buffer.match(/\r?\n\r?\n/);
        if (!separatorMatch) {
          if (fragmentChars + buffer.length > maxBufferChars) {
            await cancelForLimit(`SSE buffer exceeded ${maxBufferChars} characters before an event separator.`);
          }
          // Retain only the possible delimiter prefix for the next read. Joining
          // the complete event on every read would still copy it quadratically.
          if (!done && buffer.length > 3) {
            fragments.push(buffer.slice(0, -3));
            fragmentChars += buffer.length - 3;
            buffer = buffer.slice(-3);
          }
          break;
        }

        const separatorIndex = separatorMatch.index ?? 0;
        if (fragmentChars + separatorIndex > maxEventChars) {
          await cancelForLimit(`SSE event exceeded ${maxEventChars} characters.`);
        }

        const rawEvent = fragments.join("") + buffer.slice(0, separatorIndex);
        fragments.length = 0;
        fragmentChars = 0;
        buffer = buffer.slice(separatorIndex + separatorMatch[0].length);
        const parsed = parseEvent(rawEvent);
        if (parsed) {
          yield parsed;
        }
      }

      if (done) {
        if (fragmentChars + buffer.length > maxEventChars) {
          await cancelForLimit(`SSE event exceeded ${maxEventChars} characters.`);
        }

        const parsed = parseEvent(fragments.join("") + buffer);
        if (parsed) {
          yield parsed;
        }
        break;
      }
    }
  } finally {
    if (!completed) await reader.cancel("SSE consumption ended before EOF.").catch(() => {});
    reader.releaseLock();
  }
}

const normalizeSSEData = (value: unknown) => {
  const payload = typeof value === "string" ? value : JSON.stringify(value);
  return payload
    .split("\n")
    .map((line) => `data: ${line}`)
    .join("\n");
};

// A cancelled consumer must not wait for an uncooperative pending next().
// The explicit hook lets sources abort pending I/O before iterator cleanup.
const iterableReadableStream = <T>(
  source: AsyncIterable<T>,
  encode: (value: T) => Uint8Array,
  onCancel?: (reason: unknown) => void | Promise<void>
): ReadableStream<Uint8Array> => {
  const iterator = source[Symbol.asyncIterator]();
  let stopped = false;
  const cleanup = (reason: unknown) => {
    if (stopped) return;
    stopped = true;
    try { void Promise.resolve(onCancel?.(reason)).catch(() => {}); } catch { /* Continue iterator cleanup. */ }
    try { void Promise.resolve(iterator.return?.()).catch(() => {}); } catch { /* Preserve the original failure. */ }
  };
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const item = await iterator.next();
        if (stopped) return;
        if (item.done) {
          stopped = true;
          controller.close();
        } else {
          controller.enqueue(encode(item.value));
        }
      } catch (error) {
        if (!stopped) {
          cleanup(error);
          controller.error(error);
        }
      }
    },
    cancel: cleanup
  });
};

export const toSSEStream = <TValue>(
  source: AsyncIterable<TValue>,
  options: {
    event?: string | ((value: TValue) => string | undefined);
    /** Abort source I/O when the HTTP consumer cancels or encoding fails. */
    onCancel?: (reason: unknown) => void | Promise<void>;
  } = {}
): ReadableStream<Uint8Array> => iterableReadableStream(source, value => {
  const eventName = typeof options.event === "function" ? options.event(value) : options.event;
  const eventLine = eventName ? `event: ${eventName}\n` : "";
  return encoder.encode(`${eventLine}${normalizeSSEData(value)}\n\n`);
}, options.onCancel);

export const toSSEResponse = <TValue>(
  source: AsyncIterable<TValue>,
  options: ResponseInit & {
    event?: string | ((value: TValue) => string | undefined);
    onCancel?: (reason: unknown) => void | Promise<void>;
  } = {}
): Response => {
  const { event, onCancel, headers, ...init } = options;
  return new Response(toSSEStream(source, { event, onCancel }), {
    ...init,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      ...Object.fromEntries(new Headers(headers).entries())
    }
  });
};

export const toTextReadableStream = (result: StreamTextResult): ReadableStream<Uint8Array> =>
  iterableReadableStream(result.textStream, chunk => encoder.encode(chunk), reason => result.cancel?.(reason));

export const toTextStreamResponse = (result: StreamTextResult, init: ResponseInit = {}): Response =>
  new Response(toTextReadableStream(result), {
    ...init,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      ...Object.fromEntries(new Headers(init.headers).entries())
    }
  });

export const toUIMessageStreamResponse = (
  source: StreamTextResult | AgentStreamResult | AsyncIterable<UIMessageChunk>,
  init: UIMessageStreamResponseInit = {}
): Response => {
  const { messageId, includeAgentRunFinish, projection, onCancel, headers, ...rest } = init;
  const publicProjection = resolvePublicProjection(projection);
  const uiStream =
    "eventStream" in source
      ? toUIMessageStream(source, { messageId, includeAgentRunFinish, projection })
      : publicProjection
        ? projectChunks(source, publicProjection, messageId ?? createSecureId("msg"))
        : source;

  return toSSEResponse(uiStream, {
    ...rest,
    headers,
    onCancel: reason => Promise.allSettled([
      Promise.resolve().then(() => {
        if ("cancel" in source && typeof source.cancel === "function") return source.cancel(reason);
      }),
      Promise.resolve().then(() => onCancel?.(reason))
    ]).then(() => undefined),
    event: (chunk) => chunk.type
  });
};

export const toUIAgentStreamResponse = (
  source: AgentStreamResult | AsyncIterable<UIMessageChunk>,
  init: UIMessageStreamResponseInit = {}
): Response => toUIMessageStreamResponse(source, init);

export const toUIRunnerStreamResponse = (
  source: RunnerStreamResult,
  init: UIMessageStreamResponseInit = {}
): Response => {
  const { messageId: requestedId, includeAgentRunFinish, projection, ...responseInit } = init;
  const publicProjection = resolvePublicProjection(projection);
  const messageId = publicProjection ? requestedId ?? createSecureId("msg") : requestedId;
  let lastError: unknown;
  const events = publicProjection
    ? (async function* () {
        for await (const event of source.eventStream) {
          if (event.type === "error") lastError = event.error;
          yield event;
        }
      })()
    : source.eventStream;
  const uiStream = (async function* (): AsyncGenerator<UIMessageChunk> {
    let hasStreamError = false;
    let streamError: unknown;
    try {
      for await (const chunk of toUIMessageStream(events, {
        messageId,
        includeAgentRunFinish: includeAgentRunFinish ?? false
      })) {
        yield chunk;
      }
    } catch (error) {
      hasStreamError = true;
      streamError = error;
    }

    const result = await source.collect();
    if (hasStreamError) {
      throw streamError;
    }

    yield {
      type: "session-finish",
      sessionId: result.session.sessionId,
      status: result.output.status
    };
  })();

  return toUIMessageStreamResponse(
    publicProjection ? projectChunks(uiStream, publicProjection, messageId!, () => lastError) : uiStream,
    responseInit
  );
};
