import { ValidationError } from "./errors.js";
import type { ContentPart, MessageRole, UIMessage } from "./types.js";
import { readRequestTextWithLimit, positiveSafeInteger } from "./ui-request-body.js";
import { deserializeUIMessage, serializeUIMessage } from "./ui.js";

const DEFAULT_MAX_REQUEST_BYTES = 4 * 1024 * 1024;
const DEFAULT_MAX_MESSAGES = 1_000;
const DEFAULT_MAX_LINE_BYTES = 512 * 1024;
const messageRoles = new Set(["system", "user", "assistant", "tool"]);

export interface ParseUIMessageRequestOptions {
  maxBytes?: number;
  maxMessages?: number;
  maxLineBytes?: number;
  /**
   * Roles accepted from the request. Omitted accepts every role.
   * When set, `user` and `system` messages may contain only text, image,
   * audio, and file parts, and their `providerMetadata` is removed.
   * Use `["user"]` for untrusted clients.
   */
  allowedRoles?: readonly MessageRole[];
}

const validateUIMessage = (value: unknown, index: number): UIMessage => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ValidationError(`UI message at index ${index} must be an object.`);
  }
  const message = value as Record<string, unknown>;
  if (typeof message.id !== "string" || message.id.length === 0) {
    throw new ValidationError(`UI message at index ${index} must have a non-empty string "id".`);
  }
  if (typeof message.role !== "string" || !messageRoles.has(message.role)) {
    throw new ValidationError(`UI message at index ${index} has an unsupported "role".`);
  }
  if (!Array.isArray(message.parts)) {
    throw new ValidationError(`UI message at index ${index} must have a "parts" array.`);
  }
  message.parts.forEach((part, partIndex) => {
    if (!part || typeof part !== "object" || Array.isArray(part)) {
      throw new ValidationError(`UI message part at index ${index}.${partIndex} must be an object.`);
    }
    const current = part as Record<string, unknown>;
    const requireString = (field: string) => {
      if (typeof current[field] !== "string") {
        throw new ValidationError(`UI message part at index ${index}.${partIndex} must have a string "${field}".`);
      }
    };
    if (current.type === "text") {
      requireString("text");
    } else if (current.type === "image") {
      requireString("image");
    } else if (current.type === "audio") {
      requireString("data");
      requireString("mediaType");
    } else if (current.type === "file") {
      requireString("data");
      requireString("mediaType");
    } else if (current.type === "provider-data") {
      requireString("provider");
      if (!("data" in current)) {
        throw new ValidationError(`UI message part at index ${index}.${partIndex} must have "data".`);
      }
    } else if (current.type === "tool-call") {
      const call = current.toolCall;
      if (!call || typeof call !== "object" || Array.isArray(call)) {
        throw new ValidationError(`UI message part at index ${index}.${partIndex} must have a "toolCall" object.`);
      }
      const toolCall = call as Record<string, unknown>;
      if (typeof toolCall.id !== "string" || typeof toolCall.name !== "string" || !("input" in toolCall)) {
        throw new ValidationError(`UI message tool call at index ${index}.${partIndex} is malformed.`);
      }
    } else if (current.type === "tool-result") {
      const result = current.toolResult;
      if (!result || typeof result !== "object" || Array.isArray(result)) {
        throw new ValidationError(`UI message part at index ${index}.${partIndex} must have a "toolResult" object.`);
      }
      const toolResult = result as Record<string, unknown>;
      if (
        typeof toolResult.toolCallId !== "string" ||
        typeof toolResult.toolName !== "string" ||
        typeof toolResult.isError !== "boolean"
      ) {
        throw new ValidationError(`UI message tool result at index ${index}.${partIndex} is malformed.`);
      }
    } else {
      throw new ValidationError(`UI message part at index ${index}.${partIndex} has an unsupported "type".`);
    }
  });
  return value as UIMessage;
};

const validateUIMessageArray = (value: unknown, maxMessages: number): UIMessage[] => {
  if (!Array.isArray(value)) {
    throw new ValidationError("UI message request body must be an array.");
  }
  if (value.length > maxMessages) {
    throw new ValidationError(`UI message request exceeds the ${maxMessages}-message limit.`);
  }
  return value.map(validateUIMessage);
};

const userContentTypes = new Set<string>(["text", "image", "audio", "file"]);

const resolveAllowedRoles = (roles: readonly MessageRole[] | undefined): Set<string> | undefined => {
  if (roles === undefined) return undefined;
  if (!Array.isArray(roles) || roles.length === 0 || roles.some((role) => !messageRoles.has(role))) {
    throw new ValidationError('The "allowedRoles" UI message request option must list one or more supported roles.');
  }
  return new Set(roles);
};

const restrictUIMessages = (messages: UIMessage[], allowed: Set<string> | undefined): UIMessage[] => {
  if (!allowed) return messages;
  return messages.map((message, index) => {
    if (!allowed.has(message.role)) {
      throw new ValidationError(`UI message at index ${index} has a "role" that is not allowed.`);
    }
    if (message.role !== "user" && message.role !== "system") return message;
    return {
      id: message.id,
      role: message.role,
      parts: message.parts.map((part, partIndex): ContentPart => {
        // Unresolved tool calls execute regardless of role, and provider data
        // on a user message can carry approval responses.
        if (!userContentTypes.has(part.type)) {
          throw new ValidationError(`UI message part at index ${index}.${partIndex} is not allowed for role "${message.role}".`);
        }
        const { providerMetadata: _providerMetadata, ...rest } = part as Extract<ContentPart, { type: "text" | "image" | "audio" | "file" }>;
        return rest as ContentPart;
      })
    };
  });
};

/**
 * Parses an array of UI messages from a JSON or JSONL request body.
 *
 * @deprecated Without `allowedRoles`, this parser accepts `system` messages and
 * client-supplied tool calls, so it is deprecated for untrusted input. Use
 * `parseChatRequest()` or `createChatHandler()` for chat endpoints, or pass
 * `allowedRoles` (for example `["user"]`).
 */
export function parseUIMessageRequest(
  request: Request,
  options?: ParseUIMessageRequestOptions & { allowedRoles?: undefined }
): Promise<UIMessage[]>;
/** Parses an array of UI messages and enforces `allowedRoles`. */
export function parseUIMessageRequest(
  request: Request,
  options: ParseUIMessageRequestOptions
): Promise<UIMessage[]>;
export async function parseUIMessageRequest(
  request: Request,
  options: ParseUIMessageRequestOptions = {}
): Promise<UIMessage[]> {
  const allowedRoles = resolveAllowedRoles(options.allowedRoles);
  return restrictUIMessages(await readUIMessages(request, options), allowedRoles);
}

const readUIMessages = async (
  request: Request,
  options: ParseUIMessageRequestOptions
): Promise<UIMessage[]> => {
  const maxBytes = positiveSafeInteger(options.maxBytes, DEFAULT_MAX_REQUEST_BYTES, "maxBytes");
  const maxMessages = positiveSafeInteger(options.maxMessages, DEFAULT_MAX_MESSAGES, "maxMessages");
  const maxLineBytes = positiveSafeInteger(options.maxLineBytes, DEFAULT_MAX_LINE_BYTES, "maxLineBytes");
  const contentType = request.headers.get("content-type") ?? "";
  const text = await readRequestTextWithLimit(request, maxBytes);

  if (contentType.includes("application/json")) {
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch (error) {
      throw new ValidationError("UI message request body must contain valid JSON.", { cause: error });
    }
    return validateUIMessageArray(body, maxMessages);
  }

  if (!text.trim()) {
    return [];
  }

  const lines = text.trim().split("\n");
  if (lines.length > maxMessages) {
    throw new ValidationError(`UI message request exceeds the ${maxMessages}-message limit.`);
  }
  const encoder = new TextEncoder();
  return lines.map((line, index) => {
    if (encoder.encode(line).byteLength > maxLineBytes) {
      throw new ValidationError(`UI message line ${index + 1} exceeds the ${maxLineBytes}-byte limit.`);
    }
    try {
      return validateUIMessage(deserializeUIMessage(line), index);
    } catch (error) {
      if (error instanceof ValidationError) {
        throw error;
      }
      throw new ValidationError(`UI message line ${index + 1} must contain valid JSON.`, { cause: error });
    }
  });
};

export const createUIMessageJsonResponse = (messages: UIMessage[], init: ResponseInit = {}): Response =>
  Response.json(messages, init);

export const createUIMessageLinesResponse = (messages: UIMessage[], init: ResponseInit = {}): Response =>
  new Response(messages.map((message) => serializeUIMessage(message)).join("\n"), {
    ...init,
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      ...Object.fromEntries(new Headers(init.headers).entries())
    }
  });
