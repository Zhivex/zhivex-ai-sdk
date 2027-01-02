import { registerErrorClass } from "./error-identity.js";
import { ValidationError } from "./errors.js";
import type { AgentApprovalResponse, JsonValue, UIMessage } from "./types.js";
import { positiveSafeInteger, readRequestTextWithLimit } from "./ui-request-body.js";

const DEFAULT_MAX_BYTES = 1024 * 1024;
const DEFAULT_MAX_PARTS = 32;
const DEFAULT_MAX_TEXT_CHARS = 32_000;
const DEFAULT_MAX_APPROVALS = 20;
const DEFAULT_MAX_METADATA_BYTES = 8 * 1024;
const MAX_ID_CHARS = 256;
const MAX_APPROVAL_ID_CHARS = 1_024;
const MAX_REASON_CHARS = 1_000;
const MAX_FIELD_CHARS = 255;
const MAX_METADATA_DEPTH = 8;

const bodyFields = new Set(["message", "sessionId", "approvals", "metadata"]);
const partTypes = new Set<string>(["text", "image", "audio", "file"]);
const forbiddenKeys = new Set(["__proto__", "constructor", "prototype"]);

/** Stable machine-readable failures of the chat request boundary. */
export type ChatRequestErrorCode =
  | "INVALID_REQUEST"
  | "METHOD_NOT_ALLOWED"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "REQUEST_TOO_LARGE"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "SESSION_NOT_FOUND"
  | "SESSION_BUSY"
  | "APPROVAL_NOT_PENDING"
  | "CONFLICT";

const statusByCode: Record<ChatRequestErrorCode, number> = {
  INVALID_REQUEST: 400,
  METHOD_NOT_ALLOWED: 405,
  UNSUPPORTED_MEDIA_TYPE: 415,
  REQUEST_TOO_LARGE: 413,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  SESSION_NOT_FOUND: 404,
  SESSION_BUSY: 409,
  APPROVAL_NOT_PENDING: 409,
  CONFLICT: 409
};

/**
 * Rejection raised at the chat request boundary. `createChatHandler()` returns
 * its message to the client, so keep internal details out of it.
 */
export class ChatRequestError extends ValidationError {
  readonly code: ChatRequestErrorCode;
  readonly status: number;

  constructor(message: string, code: ChatRequestErrorCode = "INVALID_REQUEST", options?: { cause?: unknown }) {
    super(message, options);
    this.code = code;
    this.status = Object.hasOwn(statusByCode, code) ? statusByCode[code] : 400;
  }
}

registerErrorClass(ChatRequestError, "ChatRequestError",
  (fields) => typeof fields.code === "string" && Object.hasOwn(statusByCode, fields.code) && typeof fields.status === "number");

/** User-authored content accepted from a chat client. */
export type ChatRequestPart =
  | { type: "text"; text: string }
  | { type: "image"; image: string; mediaType?: string }
  | { type: "audio"; data: string; mediaType: string; filename?: string; format?: string }
  | { type: "file"; data: string; mediaType: string; filename?: string };

export type ChatRequestMediaPart = Exclude<ChatRequestPart, { type: "text" }>;

export interface ChatRequestMessage extends UIMessage {
  role: "user";
  parts: ChatRequestPart[];
}

export type ChatRequestApproval = Pick<AgentApprovalResponse, "provider" | "approvalRequestId" | "approve" | "reason">;

/** Validated body sent by the `@zhivex-ai/react` chat transport. */
export interface ChatRequest {
  message?: ChatRequestMessage;
  sessionId?: string;
  approvals?: ChatRequestApproval[];
  /** Untrusted client metadata. Validate it before use. */
  metadata?: Record<string, JsonValue>;
}

export interface ParseChatRequestOptions {
  /** Maximum request body size. Defaults to 1 MiB. */
  maxBytes?: number;
  /** Maximum parts in one message. Defaults to 32. */
  maxParts?: number;
  /** Maximum characters across all text parts. Defaults to 32,000. */
  maxTextChars?: number;
  /** Maximum approval decisions in one request. Defaults to 20. */
  maxApprovals?: number;
  /** Maximum serialized metadata size. Defaults to 8 KiB. */
  maxMetadataBytes?: number;
  /**
   * Accepted content part types. Defaults to `["text"]`. Enable media only
   * when the server validates references, because providers may treat media
   * data as URLs or as account-wide file identifiers.
   */
  allowedPartTypes?: readonly ChatRequestPart["type"][];
}

const invalid = (message: string): never => {
  throw new ChatRequestError(message);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isAbsent = (value: unknown): value is undefined | null => value === undefined || value === null;

const boundedString = (value: unknown, field: string, maxChars: number): string => {
  if (typeof value !== "string" || !value.trim() || value.length > maxChars) {
    return invalid(`"${field}" must be a non-empty string of at most ${maxChars} characters.`);
  }
  return value;
};

const optionalString = <K extends string>(source: Record<string, unknown>, field: K, maxChars = MAX_FIELD_CHARS) =>
  (isAbsent(source[field]) || source[field] === "" ? {} : { [field]: boundedString(source[field], field, maxChars) }) as
    { [P in K]?: string };

const mediaData = (value: unknown, field: string): string =>
  typeof value === "string" && value.trim() ? value : invalid(`"${field}" must be a non-empty string.`);

const parsePart = (value: unknown, index: number, allowed: Set<string>): ChatRequestPart => {
  if (!isRecord(value)) return invalid(`Message part ${index} must be an object.`);
  if (typeof value.type !== "string" || !allowed.has(value.type)) {
    return invalid(`Message part ${index} has a type that is not allowed.`);
  }
  switch (value.type) {
    case "text":
      if (typeof value.text !== "string") return invalid(`Message part ${index} must have a string "text".`);
      return { type: "text", text: value.text };
    case "image":
      return { type: "image", image: mediaData(value.image, "image"), ...optionalString(value, "mediaType") };
    case "audio":
      return {
        type: "audio",
        data: mediaData(value.data, "data"),
        mediaType: boundedString(value.mediaType, "mediaType", MAX_FIELD_CHARS),
        ...optionalString(value, "filename"),
        ...optionalString(value, "format")
      };
    default:
      return {
        type: "file",
        data: mediaData(value.data, "data"),
        mediaType: boundedString(value.mediaType, "mediaType", MAX_FIELD_CHARS),
        ...optionalString(value, "filename")
      };
  }
};

const parseMessage = (value: unknown, limits: ChatRequestLimits): ChatRequestMessage => {
  if (!isRecord(value)) return invalid('"message" must be an object.');
  if (value.role !== "user") return invalid('"message.role" must be "user".');
  const id = boundedString(value.id, "message.id", MAX_ID_CHARS);
  if (!Array.isArray(value.parts) || value.parts.length === 0) {
    return invalid('"message.parts" must be a non-empty array.');
  }
  if (value.parts.length > limits.maxParts) {
    return invalid(`"message.parts" exceeds the ${limits.maxParts}-part limit.`);
  }
  const parts = value.parts.map((part, index) => parsePart(part, index, limits.allowedPartTypes));
  let textChars = 0;
  let hasContent = false;
  for (const part of parts) {
    if (part.type === "text") {
      textChars += part.text.length;
      hasContent ||= part.text.trim().length > 0;
    } else {
      hasContent = true;
    }
  }
  if (textChars > limits.maxTextChars) {
    return invalid(`Message text exceeds the ${limits.maxTextChars}-character limit.`);
  }
  if (!hasContent) return invalid('"message" must contain content.');
  return { id, role: "user", parts };
};

const parseApprovals = (value: unknown, maxApprovals: number): ChatRequestApproval[] => {
  if (!Array.isArray(value)) return invalid('"approvals" must be an array.');
  if (value.length > maxApprovals) return invalid(`"approvals" exceeds the ${maxApprovals}-item limit.`);
  const seen = new Set<string>();
  return value.map((item, index) => {
    if (!isRecord(item)) return invalid(`Approval ${index} must be an object.`);
    const provider = boundedString(item.provider, "provider", MAX_ID_CHARS);
    const approvalRequestId = boundedString(item.approvalRequestId, "approvalRequestId", MAX_APPROVAL_ID_CHARS);
    if (typeof item.approve !== "boolean") return invalid(`Approval ${index} must have a boolean "approve".`);
    const key = JSON.stringify([provider, approvalRequestId]);
    if (seen.has(key)) return invalid(`Approval ${index} repeats an earlier decision.`);
    seen.add(key);
    const reason = item.reason;
    if (!isAbsent(reason) && (typeof reason !== "string" || reason.length > MAX_REASON_CHARS)) {
      return invalid(`"reason" must be a string of at most ${MAX_REASON_CHARS} characters.`);
    }
    return { provider, approvalRequestId, approve: item.approve, ...(reason ? { reason } : {}) };
  });
};

const assertMetadataShape = (value: unknown, depth: number): void => {
  if (typeof value === "number" && !Number.isFinite(value)) invalid('"metadata" must contain finite numbers.');
  if (typeof value !== "object" || value === null) return;
  if (depth > MAX_METADATA_DEPTH) invalid(`"metadata" exceeds the ${MAX_METADATA_DEPTH}-level depth limit.`);
  for (const [key, child] of Object.entries(value)) {
    if (!Array.isArray(value) && forbiddenKeys.has(key)) invalid('"metadata" contains a reserved key.');
    assertMetadataShape(child, depth + 1);
  }
};

const parseMetadata = (value: unknown, maxBytes: number): Record<string, JsonValue> => {
  if (!isRecord(value)) return invalid('"metadata" must be an object.');
  assertMetadataShape(value, 1);
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > maxBytes) {
    return invalid(`"metadata" exceeds the ${maxBytes}-byte limit.`);
  }
  return value as Record<string, JsonValue>;
};

interface ChatRequestLimits {
  maxBytes: number;
  maxParts: number;
  maxTextChars: number;
  maxApprovals: number;
  maxMetadataBytes: number;
  allowedPartTypes: Set<string>;
}

/** @internal */
export const resolveChatRequestLimits = (options: ParseChatRequestOptions = {}): ChatRequestLimits => {
  const allowed = options.allowedPartTypes ?? ["text"];
  if (!Array.isArray(allowed) || allowed.length === 0 || allowed.some((type) => !partTypes.has(type))) {
    throw new ValidationError('The "allowedPartTypes" chat request option accepts only "text", "image", "audio", and "file".');
  }
  return {
    maxBytes: positiveSafeInteger(options.maxBytes, DEFAULT_MAX_BYTES, "maxBytes"),
    maxParts: positiveSafeInteger(options.maxParts, DEFAULT_MAX_PARTS, "maxParts"),
    maxTextChars: positiveSafeInteger(options.maxTextChars, DEFAULT_MAX_TEXT_CHARS, "maxTextChars"),
    maxApprovals: positiveSafeInteger(options.maxApprovals, DEFAULT_MAX_APPROVALS, "maxApprovals"),
    maxMetadataBytes: positiveSafeInteger(options.maxMetadataBytes, DEFAULT_MAX_METADATA_BYTES, "maxMetadataBytes"),
    allowedPartTypes: new Set(allowed)
  };
};

/**
 * Validates an already decoded `{ message, sessionId, approvals, metadata }` body.
 * The body must carry either one user message or approval decisions.
 */
export const validateChatRequest = (body: unknown, options: ParseChatRequestOptions = {}): ChatRequest =>
  validateWithLimits(body, resolveChatRequestLimits(options));

const validateWithLimits = (body: unknown, limits: ChatRequestLimits): ChatRequest => {
  if (!isRecord(body)) return invalid("Chat request body must be a JSON object.");
  if (Object.keys(body).some((key) => !bodyFields.has(key))) {
    return invalid('Chat request body accepts only "message", "sessionId", "approvals", and "metadata".');
  }
  const message = isAbsent(body.message) ? undefined : parseMessage(body.message, limits);
  const approvals = isAbsent(body.approvals) ? [] : parseApprovals(body.approvals, limits.maxApprovals);
  if (!message && !approvals.length) return invalid('Chat request requires "message" or "approvals".');
  if (message && approvals.length) return invalid('Chat request accepts either "message" or "approvals", not both.');
  return {
    ...(message ? { message } : {}),
    ...(isAbsent(body.sessionId) ? {} : { sessionId: boundedString(body.sessionId, "sessionId", MAX_ID_CHARS) }),
    ...(approvals.length ? { approvals } : {}),
    ...(isAbsent(body.metadata) ? {} : { metadata: parseMetadata(body.metadata, limits.maxMetadataBytes) })
  };
};

/** @internal */
export const readChatRequest = async (request: Request, limits: ChatRequestLimits): Promise<ChatRequest> => {
  const mediaType = (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (mediaType !== "application/json") {
    throw new ChatRequestError("Content-Type must be application/json.", "UNSUPPORTED_MEDIA_TYPE");
  }
  const text = await readRequestTextWithLimit(request, limits.maxBytes,
    () => new ChatRequestError(`Chat request body exceeds the ${limits.maxBytes}-byte limit.`, "REQUEST_TOO_LARGE"));
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch (error) {
    throw new ChatRequestError("Chat request body must contain valid JSON.", "INVALID_REQUEST", { cause: error });
  }
  return validateWithLimits(body, limits);
};

/**
 * Reads and validates the untrusted body of a chat request. Only user content
 * and approval decisions are accepted; conversation history stays on the server.
 */
export const parseChatRequest = async (request: Request, options: ParseChatRequestOptions = {}): Promise<ChatRequest> =>
  readChatRequest(request, resolveChatRequestLimits(options));
