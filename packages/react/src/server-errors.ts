import type { AgentApprovalQueueErrorCode } from "@zhivex-ai/core";
import type { ChatRequestErrorCode } from "@zhivex-ai/core/ui";

/** Stable codes a chat or approval endpoint can return in `{ code }`. */
export type ChatServerErrorCode = ChatRequestErrorCode | AgentApprovalQueueErrorCode | "INTERNAL_ERROR";

// Mirrors the codes published in @zhivex-ai/core 1.44 without loading core at runtime.
const serverErrorCodes: Record<ChatServerErrorCode, true> = {
  INVALID_REQUEST: true,
  METHOD_NOT_ALLOWED: true,
  UNSUPPORTED_MEDIA_TYPE: true,
  REQUEST_TOO_LARGE: true,
  UNAUTHENTICATED: true,
  FORBIDDEN: true,
  SESSION_NOT_FOUND: true,
  SESSION_BUSY: true,
  APPROVAL_NOT_PENDING: true,
  CONFLICT: true,
  INTERNAL_ERROR: true,
  APPROVAL_QUEUE_ITEM_INVALID: true,
  APPROVAL_TOKEN_INVALID: true,
  APPROVAL_DECISION_INVALID: true,
  APPROVAL_EXPIRED: true,
  APPROVAL_STORE_REQUIRED: true,
  APPROVAL_RUN_NOT_FOUND: true,
  APPROVAL_AGENT_MISMATCH: true,
  APPROVAL_ALREADY_CONSUMED: true,
  APPROVAL_REQUEST_MISMATCH: true,
  APPROVAL_FINGERPRINT_MISMATCH: true,
  APPROVAL_KIND_MISMATCH: true
};

const closedApprovalCodes = new Set<ChatServerErrorCode>([
  "APPROVAL_NOT_PENDING",
  "APPROVAL_EXPIRED",
  "APPROVAL_RUN_NOT_FOUND",
  "APPROVAL_AGENT_MISMATCH",
  "APPROVAL_ALREADY_CONSUMED",
  "APPROVAL_REQUEST_MISMATCH",
  "APPROVAL_FINGERPRINT_MISMATCH",
  "APPROVAL_KIND_MISMATCH"
]);

export const toChatServerErrorCode = (value: unknown): ChatServerErrorCode | undefined =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(serverErrorCodes, value)
    ? value as ChatServerErrorCode
    : undefined;

export const readServerErrorCode = (body: string | undefined): ChatServerErrorCode | undefined => {
  if (!body || !body.trimStart().startsWith("{")) return undefined;
  try {
    return toChatServerErrorCode((JSON.parse(body) as { code?: unknown }).code);
  } catch {
    return undefined;
  }
};

/**
 * Returns the known server code of a chat or approval failure, including a
 * `ChatRequestError` or approval queue error thrown by an in-process transport.
 */
export const getChatServerErrorCode = (error: unknown): ChatServerErrorCode | undefined => {
  if (typeof error !== "object" || error === null) return undefined;
  const fields = error as { serverCode?: unknown; code?: unknown };
  return toChatServerErrorCode(fields.serverCode) ?? toChatServerErrorCode(fields.code);
};

/** True when the approval can no longer be decided and should leave the pending list. */
export const isClosedApprovalError = (errorOrCode: unknown): boolean => {
  const code = toChatServerErrorCode(errorOrCode) ?? getChatServerErrorCode(errorOrCode);
  return code !== undefined && closedApprovalCodes.has(code);
};
