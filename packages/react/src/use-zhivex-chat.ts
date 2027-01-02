"use client";

import type {
  AgentApprovalResponse,
  ContentPart,
  JsonValue,
  UIMessage
} from "@zhivex-ai/core";
import {
  useCallback,
  useEffect,
  useRef,
  useState
} from "react";
import {
  chatReducer,
  createInitialChatState
} from "./reducer.js";
import { validateChatInputParts } from "./input-capabilities.js";
import { selectPendingApproval } from "./approval.js";
import { isClosedApprovalError } from "./server-errors.js";
import { ChatTransportError, createFetchChatTransport } from "./transport.js";
import { ChatBusyError } from "./types.js";
import type {
  ChatAction,
  ChatCancellation,
  ChatCancellationResult,
  ChatReconnectRequest,
  ChatInputMessage,
  ChatInputPart,
  ChatMessage,
  ChatMessagesUpdate,
  ChatResetOptions,
  ChatSendInput,
  ChatSendResult,
  ChatState,
  ChatStreamChunk,
  ChatTransport,
  UseZhivexChatOptions,
  UseZhivexChatResult
} from "./types.js";

let fallbackId = 0;
const DEFAULT_STREAM_BATCH_MS = 16;

const createMessageId = () => {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `msg_${globalThis.crypto.randomUUID()}`;
  }
  fallbackId += 1;
  return `msg_${Date.now().toString(36)}_${fallbackId.toString(36)}`;
};

const isChatMessage = (message: UIMessage | ChatMessage): message is ChatMessage =>
  typeof (message as Partial<ChatMessage>).createdAt === "number" &&
  typeof (message as Partial<ChatMessage>).status === "string";

const normalizeInitialMessages = (
  messages: readonly (UIMessage | ChatMessage)[] | undefined
): ChatMessage[] => {
  const now = Date.now();
  return (messages ?? []).map((message, index) =>
    isChatMessage(message)
      ? { ...message, parts: [...message.parts] }
      : {
          ...message,
          parts: [...message.parts],
          createdAt: now + index,
          status: "complete"
        }
  );
};

const isChatInputMessage = (input: ChatSendInput): input is ChatInputMessage =>
  typeof input === "object" &&
  input !== null &&
  !Array.isArray(input) &&
  "parts" in input;

const toInputParts = (input: ChatSendInput): readonly ChatInputPart[] => {
  if (typeof input === "string") {
    return [{ type: "text", text: input }];
  }
  return isChatInputMessage(input) ? input.parts : input;
};

const hasInputContent = (parts: readonly ContentPart[]): boolean =>
  parts.some((part) => part.type !== "text" || part.text.trim().length > 0);

const createUserMessage = (input: ChatSendInput): ChatMessage => {
  const details = isChatInputMessage(input) ? input : undefined;
  return {
    id: details?.id ?? createMessageId(),
    role: "user",
    parts: [...toInputParts(input)],
    createdAt: details?.createdAt ?? Date.now(),
    status: "pending",
    metadata: details?.metadata
  };
};

interface ActiveRequest {
  controller: AbortController;
  sessionId?: string;
  flushPending?: () => void;
  discardPending?: () => void;
}

interface RunRequest {
  messages: readonly ChatMessage[];
  message?: ChatMessage;
  approvals?: readonly AgentApprovalResponse[];
  reconnect?: boolean;
}

export const useZhivexChat = (
  options: UseZhivexChatOptions = {}
): UseZhivexChatResult => {
  const controlledSessionId =
    options.sessionId === null ? undefined : options.sessionId;
  const [state, setState] = useState<ChatState>(() => ({
    ...createInitialChatState({
      messages: normalizeInitialMessages(options.initialMessages),
      sessionId: options.sessionId === undefined ? options.initialSessionId : controlledSessionId
    }),
    checkpoint: options.initialCheckpoint
  }));
  const [input, setInputState] = useState("");
  const [cancellation, setCancellation] = useState<ChatCancellation>();
  const cancellationEpoch = useRef(0);
  const cancellationTarget = useRef<{
    transport: ChatTransport;
    request: ChatReconnectRequest;
  } | undefined>(undefined);
  const pendingCancellation = useRef<{
    epoch: number;
    promise: Promise<ChatCancellationResult>;
  } | undefined>(undefined);

  const stateRef = useRef(state);
  stateRef.current = state;
  const draftRevisionRef = useRef(0);
  const inputRef = useRef(input);
  inputRef.current = input;
  const activeRef = useRef<ActiveRequest | undefined>(undefined);
  const callbackRef = useRef({
    onError: options.onError,
    onFinish: options.onFinish,
    onSessionChange: options.onSessionChange
  });
  callbackRef.current = {
    onError: options.onError,
    onFinish: options.onFinish,
    onSessionChange: options.onSessionChange
  };
  const capabilitiesRef = useRef(options.inputCapabilities);
  capabilitiesRef.current = options.inputCapabilities;
  const metadataRef = useRef<Record<string, JsonValue> | undefined>(
    options.metadata
  );
  metadataRef.current = options.metadata;
  const activityLimitRef = useRef(options.activityLimit);
  activityLimitRef.current = options.activityLimit;
  const reconnectAttemptsRef = useRef(options.maxReconnectAttempts ?? 0);
  reconnectAttemptsRef.current = Math.min(5, Math.max(0, Math.floor(options.maxReconnectAttempts ?? 0) || 0));
  const streamBatchMsRef = useRef(options.streamBatchMs);
  streamBatchMsRef.current = options.streamBatchMs;
  const controlledSessionRef = useRef<{
    enabled: boolean;
    sessionId?: string;
  }>({
    enabled: options.sessionId !== undefined,
    sessionId: controlledSessionId
  });
  controlledSessionRef.current = {
    enabled: options.sessionId !== undefined,
    sessionId: controlledSessionId
  };

  const defaultTransportRef = useRef<
    { endpoint: string; transport: ChatTransport } | undefined
  >(undefined);
  const endpoint = options.endpoint ?? "/api/chat";
  if (
    !defaultTransportRef.current ||
    defaultTransportRef.current.endpoint !== endpoint
  ) {
    defaultTransportRef.current = {
      endpoint,
      transport: createFetchChatTransport({ endpoint })
    };
  }
  const transportRef = useRef<ChatTransport>(
    options.transport ?? defaultTransportRef.current.transport
  );
  transportRef.current =
    options.transport ?? defaultTransportRef.current.transport;

  const commit = useCallback((action: ChatAction): ChatState => {
    const next = chatReducer(stateRef.current, action);
    stateRef.current = next;
    setState(next);
    return next;
  }, []);

  const clearCancellation = useCallback(() => {
    cancellationEpoch.current += 1;
    cancellationTarget.current = undefined;
    pendingCancellation.current = undefined;
    setCancellation(undefined);
  }, []);

  const runRequest = useCallback(
    async (request: RunRequest): Promise<ChatSendResult> => {
      if (activeRef.current) {
        throw new ChatBusyError("send");
      }

      clearCancellation();
      const controller = new AbortController();
      const active: ActiveRequest = {
        controller,
        sessionId: stateRef.current.sessionId
      };
      activeRef.current = active;
      const transport = transportRef.current;
      const rememberExecution = () => {
        const checkpoint = stateRef.current.checkpoint;
        if (checkpoint) cancellationTarget.current = {
          transport,
          request: {
            checkpoint: { ...checkpoint }, messages: stateRef.current.messages,
            sessionId: stateRef.current.sessionId, signal: new AbortController().signal
          }
        };
      };
      if (request.reconnect) rememberExecution();
      commit(request.reconnect ? { type: "request-reconnect" } : { type: "request-start", messages: request.messages });

      let streamReportedError = false;
      let streamFailure: Error | undefined;
      let pending:
        | {
            chunks: ChatStreamChunk[];
            timer: ReturnType<typeof setTimeout>;
            promise: Promise<void>;
            resolve: () => void;
          }
        | undefined;

      const isCurrentRequest = () =>
        activeRef.current === active &&
        (!controlledSessionRef.current.enabled ||
          controlledSessionRef.current.sessionId === active.sessionId);

      const applyChunks = (chunks: readonly ChatStreamChunk[]) => {
        if (!isCurrentRequest() || chunks.length === 0) {
          return;
        }
        const previousSessionId = stateRef.current.sessionId;
        let next: ChatState;
        try {
          next = commit({ type: "stream-chunks", chunks, activityLimit: activityLimitRef.current });
        } catch (cause) {
          streamFailure = cause instanceof Error ? cause : new Error(String(cause));
          commit({ type: "request-error", error: streamFailure });
          controller.abort(streamFailure);
          if (!streamReportedError) callbackRef.current.onError?.(streamFailure);
          streamReportedError = true;
          return;
        }
        rememberExecution();
        if (
          next.sessionId !== previousSessionId &&
          next.sessionId !== undefined
        ) {
          callbackRef.current.onSessionChange?.(next.sessionId);
        }
        if (next.status === "error" && next.error && !streamReportedError) {
          streamReportedError = true;
          callbackRef.current.onError?.(next.error);
        }
      };

      const flushPending = () => {
        const current = pending;
        if (!current) {
          return;
        }
        pending = undefined;
        clearTimeout(current.timer);
        applyChunks(current.chunks);
        current.resolve();
      };

      const enqueueChunk = (chunk: ChatStreamChunk) => {
        if (pending) {
          pending.chunks.push(chunk);
          return;
        }
        let resolve: () => void = () => {};
        const promise = new Promise<void>((done) => {
          resolve = () => done();
        });
        const configured = streamBatchMsRef.current;
        const delay =
          configured === undefined ||
          !Number.isFinite(configured) ||
          configured < 0
            ? DEFAULT_STREAM_BATCH_MS
            : configured;
        if (delay === 0) {
          applyChunks([chunk]);
          return;
        }
        const timer = setTimeout(flushPending, delay);
        pending = {
          chunks: [chunk],
          timer,
          promise,
          resolve
        };
      };

      const discardPending = () => {
        const current = pending;
        pending = undefined;
        if (current) {
          clearTimeout(current.timer);
          current.resolve();
        }
      };
      active.flushPending = flushPending;
      active.discardPending = discardPending;

      try {
        const transportRequest = {
          message: request.message, messages: request.messages, sessionId: active.sessionId,
          approvals: request.approvals, metadata: metadataRef.current, signal: controller.signal
        };
        let source = request.reconnect
          ? transport.reconnect!({ ...transportRequest, checkpoint: stateRef.current.checkpoint! })
          : transport.send(transportRequest);
        for (let attempt = 0; ; attempt += 1) {
          try {
            for await (const chunk of source) {
              if (!isCurrentRequest()) return { status: "stopped" };
              enqueueChunk(chunk);
              if (chunk.type === "error" || chunk.type === "session-finish") flushPending();
            }
            break;
          } catch (error) {
            flushPending();
            const checkpoint = stateRef.current.checkpoint;
            const retryable = error instanceof ChatTransportError &&
              (error.code === "network_error" || error.code === "stream_idle_timeout");
            if (!isCurrentRequest() || controller.signal.aborted || !retryable || !checkpoint ||
                !transport.supportsReconnect || !transport.reconnect || attempt >= reconnectAttemptsRef.current) throw error;
            commit({ type: "request-reconnect" });
            source = transport.reconnect({ ...transportRequest, checkpoint });
          }
        }

        if (!isCurrentRequest()) {
          return { status: "stopped" };
        }
        const pendingPromise = pending?.promise;
        flushPending();
        await pendingPromise;
        if (!isCurrentRequest()) {
          return { status: "stopped" };
        }
        const next = commit({ type: "request-finish" });
        callbackRef.current.onFinish?.(next);
        return next.error && next.status === "error"
          ? { status: "error", error: next.error }
          : { status: "completed" };
      } catch (error) {
        if (streamFailure) return { status: "error", error: streamFailure };
        if (controller.signal.aborted) {
          if (activeRef.current === active) {
            const next = commit({ type: "request-stop" });
            callbackRef.current.onFinish?.(next);
          }
          return { status: "stopped" };
        }
        if (activeRef.current !== active) {
          return { status: "stopped" };
        }
        const normalized =
          error instanceof Error ? error : new Error(String(error));
        flushPending();
        controller.abort(normalized);
        commit({
          type: "request-error",
          error: normalized,
          ...(request.approvals?.length && isClosedApprovalError(normalized) ? { closedApprovals: request.approvals } : {})
        });
        callbackRef.current.onError?.(normalized);
        return { status: "error", error: normalized };
      } finally {
        discardPending();
        if (activeRef.current === active) {
          activeRef.current = undefined;
        }
      }
    },
    [commit, clearCancellation]
  );

  const setInput = useCallback((value: string) => {
    draftRevisionRef.current += 1;
    inputRef.current = value;
    setInputState(value);
  }, []);

  const sendMessageWithResult = useCallback(
    async (input: ChatSendInput): Promise<ChatSendResult> => {
      if (activeRef.current) {
        throw new ChatBusyError("send");
      }
      const parts = toInputParts(input);
      validateChatInputParts(parts, capabilitiesRef.current);
      if (!hasInputContent(parts)) {
        return { status: "skipped", reason: "empty" };
      }

      const message = createUserMessage(input);
      const messages = [...stateRef.current.messages, message];
      const draft = inputRef.current;
      const draftSession = controlledSessionRef.current;
      setInput("");
      const revision = draftRevisionRef.current;
      const result = await runRequest({ messages, message });
      if (
        result.status !== "completed" &&
        draftRevisionRef.current === revision &&
        draftSession.enabled === controlledSessionRef.current.enabled &&
        draftSession.sessionId === controlledSessionRef.current.sessionId
      ) {
        setInput(draft);
      }
      return result;
    },
    [runRequest, setInput]
  );

  const sendMessage = useCallback(
    async (input: ChatSendInput): Promise<void> => {
      await sendMessageWithResult(input);
    },
    [sendMessageWithResult]
  );

  const send = useCallback(
    async (value?: string): Promise<void> => {
      if (activeRef.current) {
        return;
      }
      const text = value ?? inputRef.current;
      await sendMessage(text);
    },
    [sendMessage]
  );

  const detach = useCallback(() => {
    const active = activeRef.current;
    if (!active) return;
    active.flushPending?.();
    activeRef.current = undefined;
    active.controller.abort();
    const next = commit({ type: "request-stop" });
    callbackRef.current.onFinish?.(next);
  }, [commit]);

  const cancel = useCallback((): Promise<ChatCancellationResult> => {
    if (controlledSessionRef.current.enabled &&
        controlledSessionRef.current.sessionId !== stateRef.current.sessionId) {
      return Promise.resolve({ status: "uncertain" });
    }
    activeRef.current?.flushPending?.();
    const epoch = cancellationEpoch.current;
    if (pendingCancellation.current?.epoch === epoch) return pendingCancellation.current.promise;
    const target = cancellationTarget.current ?? (stateRef.current.checkpoint ? {
      transport: transportRef.current,
      request: { checkpoint: { ...stateRef.current.checkpoint }, messages: stateRef.current.messages,
        sessionId: stateRef.current.sessionId, signal: new AbortController().signal }
    } : undefined);
    const session = controlledSessionRef.current;
    detach();
    const isCurrent = () => cancellationEpoch.current === epoch &&
      session.enabled === controlledSessionRef.current.enabled &&
      session.sessionId === controlledSessionRef.current.sessionId;
    if (!target || (!target.transport.cancel && !target.transport.requestCancellation)) {
      const result: ChatCancellationResult = { status: "uncertain", checkpoint: target?.request.checkpoint };
      if (isCurrent()) setCancellation(result);
      return Promise.resolve(result);
    }
    if (isCurrent()) setCancellation({ status: "pending", checkpoint: target.request.checkpoint });
    const promise = Promise.resolve().then<void | ChatCancellationResult>(() => target.transport.requestCancellation
      ? target.transport.requestCancellation(target.request) : target.transport.cancel!(target.request)).then(
      (acknowledgement): ChatCancellationResult => ({
        status: acknowledgement?.status ?? "uncertain",
        error: acknowledgement?.error,
        checkpoint: target.request.checkpoint
      }),
      (cause: unknown): ChatCancellationResult => ({
        // Network errors and timeouts cannot establish whether the server stopped.
        status: cause instanceof ChatTransportError && cause.code === "http_error" &&
          cause.status !== undefined && cause.status >= 400 && cause.status < 500 &&
          cause.status !== 408 ? "failed" : "uncertain",
        error: cause instanceof Error ? cause : new Error(String(cause)),
        checkpoint: target.request.checkpoint
      })
    ).then((result) => {
      if (isCurrent()) {
        setCancellation(result);
        pendingCancellation.current = undefined;
        if (result.error) callbackRef.current.onError?.(result.error);
      }
      return result;
    });
    if (isCurrent()) pendingCancellation.current = { epoch, promise };
    return promise;
  }, [detach]);

  const stop = useCallback(() => {
    if (activeRef.current) void cancel();
  }, [cancel]);

  const reconnect = useCallback(async (): Promise<ChatSendResult> => {
    if (activeRef.current) throw new ChatBusyError("send");
    if (stateRef.current.replayComplete || !stateRef.current.checkpoint || !transportRef.current.supportsReconnect || !transportRef.current.reconnect) {
      throw new Error("No resumable chat stream is available.");
    }
    return runRequest({ messages: stateRef.current.messages, reconnect: true });
  }, [runRequest]);

  const reload = useCallback(async (): Promise<void> => {
    if (activeRef.current) {
      throw new ChatBusyError("reload");
    }
    if (transportRef.current.supportsReload !== true) {
      throw new Error(
        "Reload is disabled for this transport because replaying the last message can duplicate durable session history."
      );
    }
    const messages = stateRef.current.messages;
    let userIndex = -1;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index]?.role === "user") {
        userIndex = index;
        break;
      }
    }
    if (userIndex === -1) {
      return;
    }

    const nextMessages = messages
      .slice(0, userIndex + 1)
      .map((message, index) => ({
        ...message,
        parts: [...message.parts],
        status: index === userIndex ? ("pending" as const) : message.status
      }));
    await runRequest({
      messages: nextMessages,
      message: nextMessages[userIndex]
    });
  }, [runRequest]);

  const setMessages = useCallback(
    (update: ChatMessagesUpdate) => {
      clearCancellation();
      if (activeRef.current) {
        const active = activeRef.current;
        activeRef.current = undefined;
        active.discardPending?.();
        active.controller.abort();
      }
      draftRevisionRef.current += 1;
      const next =
        typeof update === "function"
          ? update(stateRef.current.messages)
          : update;
      commit({ type: "set-messages", messages: next });
    },
    [commit, clearCancellation]
  );

  const reset = useCallback(
    (resetOptions: ChatResetOptions = {}) => {
      clearCancellation();
      const active = activeRef.current;
      if (active) {
        activeRef.current = undefined;
        active.discardPending?.();
        active.controller.abort();
      }
      setInput("");
      const previousSessionId = stateRef.current.sessionId;
      const nextSessionId = resetOptions.sessionId;
      commit({
        type: "reset",
        messages: normalizeInitialMessages(resetOptions.messages),
        sessionId: nextSessionId
      });
      if (previousSessionId !== nextSessionId) {
        callbackRef.current.onSessionChange?.(nextSessionId);
      }
    },
    [commit, setInput, clearCancellation]
  );

  const resolveApproval = useCallback(
    async (
      approvalRequestId: string,
      approve: boolean,
      reason?: string,
      provider?: string
    ): Promise<void> => {
      if (activeRef.current) {
        throw new ChatBusyError("approval");
      }
      const pending = selectPendingApproval(
        stateRef.current.pendingApprovals,
        approvalRequestId,
        provider
      );
      const approval: AgentApprovalResponse = {
        provider: pending.provider,
        approvalRequestId,
        approve,
        reason
      };
      await runRequest({
        messages: stateRef.current.messages,
        approvals: [approval]
      });
    },
    [runRequest]
  );

  useEffect(
    () => () => {
      cancellationEpoch.current += 1;
      draftRevisionRef.current += 1;
      const active = activeRef.current;
      activeRef.current = undefined;
      active?.discardPending?.();
      active?.controller.abort();
    },
    []
  );

  useEffect(() => {
    if (options.sessionId === undefined) {
      return;
    }
    const nextSessionId =
      options.sessionId === null ? undefined : options.sessionId;
    const active = activeRef.current;
    if (active && active.sessionId !== nextSessionId) {
      draftRevisionRef.current += 1;
      activeRef.current = undefined;
      active.discardPending?.();
      active.controller.abort();
      const next = commit({ type: "request-stop" });
      callbackRef.current.onFinish?.(next);
    }
    if (stateRef.current.sessionId !== nextSessionId) {
      clearCancellation();
      commit({ type: "set-session", sessionId: nextSessionId });
    }
  }, [commit, clearCancellation, options.sessionId, state.sessionId]);

  return {
    state,
    messages: state.messages,
    status: state.status,
    error: state.error,
    sessionId: state.sessionId,
    usage: state.usage,
    pendingApprovals: state.pendingApprovals,
    activity: state.activity,
    input,
    setInput,
    send,
    sendMessage,
    inputCapabilities: options.inputCapabilities,
    sendMessageWithResult,
    stop,
    detach,
    cancel,
    cancellation,
    canReconnect: Boolean(!state.replayComplete && state.checkpoint && transportRef.current.supportsReconnect && transportRef.current.reconnect),
    reconnect,
    canReload: transportRef.current.supportsReload === true,
    reload,
    setMessages,
    reset,
    resolveApproval
  };
};
