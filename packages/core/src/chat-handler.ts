import { createSecureId } from "#secure-id";
import {
  ChatRequestError,
  readChatRequest,
  resolveChatRequestLimits,
  type ChatRequest,
  type ChatRequestApproval,
  type ChatRequestMediaPart,
  type ParseChatRequestOptions
} from "./chat-request.js";
import { ConfigurationError, ConflictError, ValidationError } from "./errors.js";
import { getRunnerInternals, type Runner, type RunnerRunInput, type RunnerRunOutput, type RunnerStreamResult } from "./runner-runtime.js";
import { createMergedAbortSignal } from "./runtime.js";
import type { AgentSession } from "./session-service/shared.js";
import { toSSEResponse } from "./stream.js";
import type {
  AgentApprovalRequest,
  AgentApprovalResponse,
  AgentStreamEvent,
  AudioPart,
  FilePart,
  ImagePart,
  LanguageModel,
  ModelMessage,
  UIMessageChunk
} from "./types.js";
import { toUIMessageStream } from "./ui.js";
import { projectChunk, publicErrorMessage, resolvePublicProjection, type UIProjection } from "./ui-projection.js";

type MaybePromise<T> = T | Promise<T>;

export interface ChatHandlerContext {
  request: Request;
  /** Server-authenticated identity returned by `authenticate`. */
  userId: string;
  /** Existing session id, or the id generated for a new session. */
  sessionId: string;
  /** Validated client input. `body.metadata` remains untrusted. */
  body: ChatRequest;
  /** Server-side session snapshot, absent for a new session. */
  session?: AgentSession;
}

/** Trusted per-request run options. The handler owns identity, input, and approvals. */
export type ChatHandlerRunOptions<TModel extends LanguageModel = LanguageModel> = Omit<
  RunnerRunInput<TModel>,
  "userId" | "sessionId" | "prompt" | "messages" | "approvals" | "state" | "handoff" | "parentRunId" | "runId" | "idempotencyKey"
>;

export interface ChatHandlerResponseContext extends ChatHandlerContext {
  /**
   * Starts the run once and returns its UI chunks. Nothing runs until it is
   * called. The session is persisted even if the consumer stops reading.
   * Abort `signal` to stop the run.
   */
  start(signal?: AbortSignal): AsyncIterable<UIMessageChunk>;
}

export interface CreateChatHandlerOptions<TModel extends LanguageModel = LanguageModel> {
  /** Runner created by `createRunner()`. Its sessions hold the conversation history. */
  runner: Runner<TModel>;
  /** Returns the authenticated user id, or nothing to reject with 401. */
  authenticate(request: Request): MaybePromise<string | null | undefined>;
  /** Limits and accepted content for the request body. */
  parse?: ParseChatRequestOptions;
  /**
   * Lets clients choose ids for sessions that do not exist yet. By default an
   * unknown `sessionId` is rejected and the server generates new ids.
   */
  allowClientSessionIds?: boolean;
  /** Validates or rewrites each media part, for example to resolve an owned upload. */
  resolveMediaPart?(part: ChatRequestMediaPart, context: ChatHandlerContext): MaybePromise<ImagePart | AudioPart | FilePart>;
  /** Authorizes each decision against the server-side pending approval. Allowed by default. */
  authorizeApproval?(
    approval: AgentApprovalRequest,
    decision: ChatRequestApproval,
    context: ChatHandlerContext
  ): MaybePromise<boolean>;
  /** Supplies trusted run options such as `scope`, `context`, or `system`. */
  prepareRun?(context: ChatHandlerContext): MaybePromise<ChatHandlerRunOptions<TModel> | void>;
  /** Output projection. Defaults to `"public"`. */
  projection?: UIProjection;
  /** Extra headers for error responses and the default stream response. */
  headers?: ResponseInit["headers"];
  /** Replaces the default SSE response, for example to attach a replay store. */
  respond?(context: ChatHandlerResponseContext): MaybePromise<Response>;
  /** Observes the original server-side failure. */
  onError?(error: unknown, request: Request): MaybePromise<void>;
}

export type ChatHandler = (request: Request) => Promise<Response>;

const reservedRunOptions = [
  "userId", "sessionId", "prompt", "messages", "approvals", "state", "handoff", "parentRunId", "runId", "idempotencyKey"
];

const approvalKey = (provider: string, id: string) => JSON.stringify([provider, id]);

const isWaiting = (session: AgentSession | undefined) => {
  const state = session?.lastRunState;
  return Boolean(state && (state.status === "waiting_approval" || state.status === "suspended") && state.pendingApprovals.length);
};

/**
 * Creates a fetch-style chat endpoint over a Runner. Clients send one user
 * message or approval decisions; history and pending approvals come from the
 * authenticated user's session.
 */
export const createChatHandler = <TModel extends LanguageModel = LanguageModel>(
  options: CreateChatHandlerOptions<TModel>
): ChatHandler => {
  const runner = options?.runner && getRunnerInternals(options.runner);
  if (!runner) throw new ConfigurationError('createChatHandler() requires a "runner" created by createRunner().');
  if (typeof options.authenticate !== "function") {
    throw new ConfigurationError('createChatHandler() requires an "authenticate" function.');
  }
  const limits = resolveChatRequestLimits(options.parse);
  const projection = resolvePublicProjection(options.projection ?? "public");
  const extraHeaders = new Headers(options.headers);
  const activeSessions = new Set<string>();

  const report = (error: unknown, request: Request) => {
    try {
      void Promise.resolve(options.onError?.(error, request)).catch(() => undefined);
    } catch { /* Observers cannot change the response. */ }
  };

  const headers = (extra: Record<string, string> = {}) => {
    const result = new Headers({ "cache-control": "no-store, no-transform" });
    extraHeaders.forEach((value, key) => result.set(key, value));
    for (const [key, value] of Object.entries(extra)) result.set(key, value);
    return result;
  };

  const errorResponse = (error: unknown, request: Request): Response => {
    report(error, request);
    const known = error instanceof ChatRequestError
      ? error
      : error instanceof ConflictError
        ? new ChatRequestError("The chat session changed. Try again.", "CONFLICT")
        : undefined;
    if (known) {
      return Response.json({ error: known.message, code: known.code }, {
        status: known.status,
        headers: headers(known.code === "METHOD_NOT_ALLOWED" ? { allow: "POST" } : {})
      });
    }
    return Response.json({ error: publicErrorMessage(projection ?? {}, error, "run"), code: "INTERNAL_ERROR" }, {
      status: 500,
      headers: headers()
    });
  };

  const resolveMessage = async (context: ChatHandlerContext): Promise<ModelMessage | undefined> => {
    if (!context.body.message) return undefined;
    const parts: ModelMessage["parts"] = [];
    for (const part of context.body.message.parts) {
      if (part.type === "text" || !options.resolveMediaPart) {
        parts.push(part);
        continue;
      }
      try {
        parts.push(await options.resolveMediaPart(part, context));
      } catch (error) {
        if (error instanceof ValidationError && !(error instanceof ChatRequestError)) {
          throw new ChatRequestError("Invalid media attachment.", "INVALID_REQUEST", { cause: error });
        }
        throw error;
      }
    }
    return { role: "user", parts };
  };

  const resolveApprovals = async (context: ChatHandlerContext): Promise<AgentApprovalResponse[] | undefined> => {
    const decisions = context.body.approvals;
    if (!decisions) return undefined;
    const pending = isWaiting(context.session) ? context.session!.lastRunState!.pendingApprovals : [];
    const byKey = new Map(pending.map((approval) => [approvalKey(approval.provider, approval.id), approval]));
    for (const decision of decisions) {
      const approval = byKey.get(approvalKey(decision.provider, decision.approvalRequestId));
      if (!approval) throw new ChatRequestError("The approval is no longer pending.", "APPROVAL_NOT_PENDING");
      if (options.authorizeApproval && (await options.authorizeApproval(approval, decision, context)) !== true) {
        throw new ChatRequestError("This approval decision is not allowed.", "FORBIDDEN");
      }
    }
    return decisions.map((decision) => ({ ...decision }));
  };

  const toChunks = async function* (
    stream: RunnerStreamResult,
    collected: Promise<RunnerRunOutput>,
    approvals: AgentApprovalResponse[],
    request: Request
  ): AsyncGenerator<UIMessageChunk> {
    const messageId = createSecureId("msg");
    const resolved = new Set<string>();
    const announced = new Set<string>();
    let reported = false;
    const observed = (async function* (): AsyncGenerator<AgentStreamEvent> {
      for await (const event of stream.eventStream) {
        if (event.type === "error") {
          if (!reported) report(event.error, request);
          reported = true;
        } else if (event.type === "agent-approval-resolved") {
          resolved.add(approvalKey(event.approval.provider, event.approval.approvalRequestId));
        } else if (event.type === "agent-approval-request" || event.type === "tool-approval-request") {
          announced.add(approvalKey(event.approval.provider, event.approval.id));
        }
        yield event;
      }
    })();
    const map = (events: AsyncIterable<AgentStreamEvent>) =>
      toUIMessageStream(events, { messageId, projection: projection ?? "full" });
    const fail = (error: unknown): UIMessageChunk => {
      report(error, request);
      const message = projection
        ? publicErrorMessage(projection, error, "stream")
        : error instanceof Error ? error.message : String(error);
      return { type: "error", messageId, error: { message } };
    };

    try {
      for await (const chunk of map(observed)) yield chunk;
    } catch (error) {
      if (!reported) yield fail(error);
      return;
    }
    let result: RunnerRunOutput;
    try {
      result = await collected;
    } catch (error) {
      if (!reported) yield fail(error);
      return;
    }

    // A partial decision batch, or a run that stops before executing, emits no events.
    const stillPending = result.output.state.pendingApprovals ?? [];
    const pendingKeys = new Set(stillPending.map((approval) => approvalKey(approval.provider, approval.id)));
    const missing: UIMessageChunk[] = [];
    for (const approval of approvals) {
      const key = approvalKey(approval.provider, approval.approvalRequestId);
      if (!resolved.has(key) && !pendingKeys.has(key)) missing.push({ type: "agent-approval-resolved", approval });
    }
    if (result.output.status === "failed" && !reported) {
      report(result.output.error ?? new Error("Agent run failed."), request);
    }
    if (isWaiting(result.session)) {
      for (const approval of stillPending) {
        if (!announced.has(approvalKey(approval.provider, approval.id))) missing.push({ type: "agent-approval-request", approval });
      }
    }
    for (const chunk of missing) {
      const output = projection ? projectChunk(chunk, projection) : chunk;
      if (output) yield output;
    }
    yield { type: "session-finish", sessionId: result.session.sessionId, status: result.output.status };
  };

  return async (request) => {
    let release = () => {};
    let running = false;
    try {
      if (request.method !== "POST") throw new ChatRequestError("Method not allowed.", "METHOD_NOT_ALLOWED");
      const userId = await options.authenticate(request);
      if (typeof userId !== "string" || !userId) throw new ChatRequestError("Authentication required.", "UNAUTHENTICATED");
      const body = await readChatRequest(request, limits);
      if (body.approvals && !body.sessionId) throw new ChatRequestError('"approvals" requires "sessionId".');

      const sessionId = body.sessionId ?? createSecureId("sess");
      const lockKey = JSON.stringify([userId, sessionId]);
      if (activeSessions.has(lockKey)) throw new ChatRequestError("Another request is active for this session.", "SESSION_BUSY");
      activeSessions.add(lockKey);
      let held = true;
      const unlock = () => {
        if (held) activeSessions.delete(lockKey);
        held = false;
      };
      release = unlock;

      const session = body.sessionId ? await runner.loadSession({ userId, sessionId }) : undefined;
      if (body.sessionId && !session && !options.allowClientSessionIds) {
        throw new ChatRequestError("Chat session not found.", "SESSION_NOT_FOUND");
      }
      const context: ChatHandlerContext = { request, userId, sessionId, body, ...(session ? { session } : {}) };
      const approvals = await resolveApprovals(context);
      const message = await resolveMessage(context);
      const prepared: Record<string, unknown> = { ...(await options.prepareRun?.(context)) };
      for (const key of reservedRunOptions) delete prepared[key];
      for (const key of Object.keys(prepared)) if (prepared[key] === undefined) delete prepared[key];

      let started = false;
      const begin = (signal: AbortSignal | undefined) => {
        if (started) throw new ConflictError("This chat request has already started.");
        started = true;
        const abort = createMergedAbortSignal(signal, prepared.abortSignal as AbortSignal | undefined);
        const input = {
          ...prepared,
          userId,
          sessionId,
          ...(message ? { messages: [message] } : { approvals }),
          ...(abort.signal ? { abortSignal: abort.signal } : {})
        } as RunnerRunInput<TModel>;
        const stream = runner.stream(input, session);
        void stream.session.catch(() => undefined);
        // collect() persists the outcome, so it runs once regardless of the consumer.
        const collected = stream.collect();
        running = true;
        void collected.catch(() => undefined).finally(() => {
          abort.cleanup();
          unlock();
        });
        return { stream, chunks: toChunks(stream, collected, approvals ?? [], request) };
      };

      if (options.respond) {
        const start = (signal?: AbortSignal) => {
          if (!started && !held) {
            // A lazy consumer claims the session again when it starts reading.
            if (activeSessions.has(lockKey)) throw new ChatRequestError("Another request is active for this session.", "SESSION_BUSY");
            activeSessions.add(lockKey);
            held = true;
          }
          return begin(signal).chunks;
        };
        try {
          return await options.respond({ ...context, start });
        } catch (error) {
          started = true;
          throw error;
        } finally {
          if (!started) release();
        }
      }

      const controller = new AbortController();
      const { stream, chunks } = begin(controller.signal);
      await stream.session;
      return toSSEResponse(chunks, {
        headers: headers(),
        event: (chunk) => chunk.type,
        onCancel: (reason) => controller.abort(reason)
      });
    } catch (error) {
      if (!running) release();
      return errorResponse(error, request);
    }
  };
};
