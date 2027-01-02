import { isPendingParse, parseSchema } from "./standard-schema.js";
import { BoundedReplayBroadcast } from "./bounded-broadcast.js";
import { ConflictError, GuardrailTriggeredError, ValidationError } from "./errors.js";
import { AGENT_RUN_STATE_SCHEMA_VERSION, normalizeAgentRunState } from "./agent-state.js";
import {
  notifyCheckpoint,
  projectAgentTaskOutcome,
  saveStateWithRevision,
  unresolvedToolOperation,
  type UnresolvedToolOperation
} from "./agent/checkpoint.js";
import { canonicalJson, executeAgentTool, hasToolJournal, journalIndeterminateError } from "./agent/journal.js";
import {
  applyGuardrailFailure,
  cloneMetadata,
  cloneState,
  emitRunFinishEvent,
  emitRunStartEvents,
  ensureValidIdempotencyInput,
  ensureValidScope,
  evaluateGuardrails,
  indeterminateRunError,
  injectContextMessages,
  joinInstructions,
  toAgentRunError,
  type EmitAgentTelemetry
} from "./agent/shared.js";
import { hasExternalEffects, isUnknownToolExecution, trackToolDispatch, unknownToolExecution, type ToolDispatchTracker } from "./tool-execution-outcome.js";
import { assertToolEnabled, handleToolFailure, runToolGuardrails, type ToolHookCall } from "./tool-hooks.js";
import { normalizeMessages } from "./normalize-messages.js";
import { createTextMessage, getTextFromParts, isCallableToolDefinition, serializeJsonValue, toolResultPart } from "./messages.js";
import { createSecureId } from "#secure-id";
import { toToolSet } from "./tool-registry.js";
import type {
  AgentGuardrailTrigger,
  AgentInputGuardrail,
  AgentLiveEvent,
  AgentLiveStreamResult,
  AgentOutputGuardrail,
  AgentRunState,
  AgentStoreScope,
  AgentStatus,
  AgentTelemetryEvent,
  JsonValue,
  LiveAgentDefinition,
  LiveAgentRunInput,
  LiveAgentRunOutput,
  ModelMessage,
  RealtimeModel,
  RealtimeSession,
  RealtimeSessionConfig,
  ToolApprovalDecision,
  ToolApprovalRequest,
  ToolCall,
  ToolCollection,
  ToolDefinition,
  ToolExecutionContext,
  ToolExecutionResult,
  ToolSet
} from "./types.js";

const createBaseState = (
  provider: string,
  modelId: string,
  initialMessages: ModelMessage[],
  metadata: Record<string, JsonValue> | undefined,
  agentId: string | undefined,
  runId: string,
  scope: AgentStoreScope | undefined,
  idempotencyKey: string | undefined
): AgentRunState => {
  const startedAt = Date.now();
  return {
    schemaVersion: AGENT_RUN_STATE_SCHEMA_VERSION,
    revision: 0,
    scope,
    runId,
    idempotencyKey,
    agentId,
    provider,
    modelId,
    status: "running",
    messages: initialMessages,
    steps: [],
    toolResults: [],
    currentStep: 0,
    maxSteps: 1,
    outputText: "",
    pendingApprovals: [],
    metadata,
    startedAt,
    updatedAt: startedAt
  };
};

const awaitWithAbort = async <T>(operation: () => T | Promise<T>, abortSignal?: AbortSignal): Promise<T> => {
  if (!abortSignal) return operation();
  if (abortSignal.aborted) throw abortError(abortSignal);
  return raceWithAbort(Promise.resolve(operation()), abortSignal);
};

const emitTelemetryEvent = async <TModel extends RealtimeModel>(
  agent: Pick<LiveAgentDefinition<TModel>, "onTelemetryEvent">,
  event: AgentTelemetryEvent,
  abortSignal?: AbortSignal
) => {
  const operation = Promise.resolve().then(() => agent.onTelemetryEvent?.(event));
  if (abortSignal) await raceWithAbort(operation, abortSignal);
  else await operation;
};

const telemetryEmitter = (agent: Pick<LiveAgentDefinition, "onTelemetryEvent">, abortSignal?: AbortSignal): EmitAgentTelemetry =>
  (event) => emitTelemetryEvent(agent, event, abortSignal);

const checkpointState = async <TModel extends RealtimeModel>(
  agent: LiveAgentDefinition<TModel>,
  state: AgentRunState,
  abortSignal?: AbortSignal
) => {
  if (agent.store) {
    await awaitWithAbort(() => saveStateWithRevision(agent.store!, state), abortSignal);
  }
};

/** The journal projection is advisory here: an unreadable journal must not block a checkpoint. */
const refreshTaskOutcome = async (
  agent: LiveAgentDefinition,
  state: AgentRunState,
  unresolved: readonly UnresolvedToolOperation[],
  abortSignal?: AbortSignal,
  readTimeoutMs?: number
) => {
  const fallback = await projectAgentTaskOutcome(state, undefined, unresolved);
  state.taskOutcome = fallback;
  if (!agent.store?.listToolCalls) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    let read = awaitWithAbort(() => projectAgentTaskOutcome(state, agent.store, unresolved), abortSignal);
    if (readTimeoutMs !== undefined) {
      read = Promise.race([read, new Promise<typeof fallback>((resolve) => {
        timer = setTimeout(() => resolve(fallback), readTimeoutMs);
      })]);
    }
    state.taskOutcome = await read;
  } catch (error) {
    if (abortSignal?.aborted) throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
};

const persistState = async <TModel extends RealtimeModel>(
  agent: LiveAgentDefinition<TModel>,
  state: AgentRunState,
  abortSignal?: AbortSignal,
  unresolved: readonly UnresolvedToolOperation[] = [],
  outcomeReadTimeoutMs?: number
) => {
  state.updatedAt = Date.now();
  await refreshTaskOutcome(agent, state, unresolved, abortSignal, outcomeReadTimeoutMs);
  await checkpointState(agent, state, abortSignal);
  // Live agents propagate hook failures and keep saving memory for failed runs.
  await notifyCheckpoint(state, {
    emit: telemetryEmitter(agent, abortSignal),
    memory: agent.memory,
    saveMemory: async (save) => {
      const operation = Promise.resolve().then(save);
      if (abortSignal) await raceWithAbort(operation, abortSignal);
      else await operation;
    }
  });
};

const runGuardrails = <TRequest>(
  agent: Pick<LiveAgentDefinition<RealtimeModel>, "onTelemetryEvent" | "id">,
  state: AgentRunState,
  stage: "input" | "output",
  guardrails: ReadonlyArray<((request: TRequest) => AgentGuardrailTrigger | void | Promise<AgentGuardrailTrigger | void>)> | undefined,
  requestFactory: (index: number) => TRequest,
  abortSignal?: AbortSignal
) => evaluateGuardrails(state, stage, guardrails, requestFactory, telemetryEmitter(agent, abortSignal), (guardrail) => {
  const execution = Promise.resolve().then(guardrail);
  return abortSignal ? raceWithAbort(execution, abortSignal) : execution;
});

const emitRunStartTelemetry = <TModel extends RealtimeModel>(
  agent: LiveAgentDefinition<TModel>,
  state: AgentRunState,
  memoryMessages: ModelMessage[],
  startedAt: number,
  abortSignal?: AbortSignal
) => emitRunStartEvents(telemetryEmitter(agent, abortSignal), state, agent.name, memoryMessages, startedAt);

const emitRunFinishTelemetry = async <TModel extends RealtimeModel>(
  agent: LiveAgentDefinition<TModel>,
  state: AgentRunState,
  abortSignal?: AbortSignal
) => {
  await emitRunFinishEvent(telemetryEmitter(agent, abortSignal), state, agent.name);
};

const withToolTimeout = async <T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number | undefined,
  abortSignal: AbortSignal,
  onSignal: (signal: AbortSignal) => void
): Promise<T> => {
  const controller = new AbortController();
  const abortFromCaller = () => controller.abort(abortSignal.reason);
  if (abortSignal.aborted) {
    abortFromCaller();
  } else {
    abortSignal.addEventListener("abort", abortFromCaller, { once: true });
  }
  const signal = controller.signal;
  onSignal(signal);
  const timer = timeoutMs === undefined
    ? undefined
    : setTimeout(() => controller.abort(new ToolExecutionTimeoutError(timeoutMs)), timeoutMs);
  try {
    return await raceWithAbort(Promise.resolve().then(() => {
      // An interruption that already won must not start the tool.
      if (signal.aborted) throw abortError(signal);
      return operation(signal);
    }), signal);
  } finally {
    if (timer) clearTimeout(timer);
    abortSignal.removeEventListener("abort", abortFromCaller);
  }
};

class ToolExecutionTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Tool execution timed out after ${timeoutMs}ms.`);
    this.name = "ToolExecutionTimeoutError";
  }
}

const textFromMessage = (message: ModelMessage) => getTextFromParts(message.parts).trim();

const contextInstructions = (messages: ModelMessage[]): string | undefined => {
  const lines = messages.flatMap((message) => {
    const text = textFromMessage(message);
    return text ? [`${message.role}: ${text}`] : [];
  });
  return lines.length ? `Conversation context:\n${lines.join("\n")}` : undefined;
};

const ensureDurableConfiguration = (
  agent: LiveAgentDefinition,
  input: LiveAgentRunInput,
  tools: ToolCollection | undefined
) => {
  ensureValidScope(input.scope, "Live agent");
  ensureValidIdempotencyInput(input, agent.store, "Live agent");
  const hasCallableTools = Object.values(toToolSet(tools) ?? {}).some(isCallableToolDefinition);
  if (agent.store && hasCallableTools && !hasToolJournal(agent.store)) {
    throw new ValidationError(
      'A live agent run "store" with local tools must implement claimToolExecution(), loadToolExecution(), and completeToolExecution().'
    );
  }
};

class LiveAgentTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Live agent run timed out after ${timeoutMs}ms.`);
    this.name = "LiveAgentTimeoutError";
  }
}

const createLifetimeAbort = (input: LiveAgentRunInput) => {
  if (
    input.timeoutMs !== undefined &&
    (!Number.isSafeInteger(input.timeoutMs) || input.timeoutMs <= 0 || input.timeoutMs > 24 * 60 * 60 * 1_000)
  ) {
    throw new ValidationError('The "timeoutMs" option must be a positive safe integer no greater than 86400000.');
  }

  const controller = new AbortController();
  const sources = [input.abortSignal, input.connectOptions?.signal].filter(
    (signal): signal is AbortSignal => Boolean(signal)
  );
  const listeners = new Map<AbortSignal, () => void>();
  for (const source of sources) {
    const abort = () => controller.abort(source.reason);
    listeners.set(source, abort);
    if (source.aborted) {
      abort();
      break;
    }
    source.addEventListener("abort", abort, { once: true });
  }
  const timer = input.timeoutMs === undefined
    ? undefined
    : setTimeout(() => controller.abort(new LiveAgentTimeoutError(input.timeoutMs!)), input.timeoutMs);

  return {
    signal: controller.signal,
    cleanup: () => {
      if (timer) clearTimeout(timer);
      for (const [source, listener] of listeners) {
        source.removeEventListener("abort", listener);
      }
    }
  };
};

const abortError = (signal: AbortSignal): Error =>
  signal.reason instanceof Error ? signal.reason : new DOMException("The operation was aborted.", "AbortError");

const raceWithAbort = async <T>(operation: Promise<T>, signal: AbortSignal): Promise<T> => {
  if (signal.aborted) throw abortError(signal);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    operation.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      }
    );
  });
};

const TERMINAL_FAILURE_CLEANUP_TIMEOUT_MS = 1_000;
// Leaves most of the cleanup budget for writing the terminal state.
const TERMINAL_OUTCOME_READ_TIMEOUT_MS = 250;

const runTerminalFailureCleanup = async (
  operations: Array<(signal: AbortSignal) => void | Promise<void>>
) => {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException("Terminal live-agent cleanup timed out.", "TimeoutError")),
    TERMINAL_FAILURE_CLEANUP_TIMEOUT_MS
  );
  try {
    await Promise.allSettled(
      operations.map((operation) =>
        raceWithAbort(Promise.resolve().then(() => operation(controller.signal)), controller.signal)
      )
    );
  } finally {
    clearTimeout(timer);
  }
};

const nextWithAbort = <T>(iterator: AsyncIterator<T>, signal: AbortSignal) =>
  raceWithAbort(Promise.resolve(iterator.next()), signal);

const sameJson = (left: JsonValue | undefined, right: JsonValue | undefined) =>
  canonicalJson(left) === canonicalJson(right);

const createResult = (state: AgentRunState): LiveAgentRunOutput => ({
  status: state.status,
  outputText: state.outputText,
  messages: state.messages,
  toolResults: state.toolResults,
  state,
  error: state.error
});

const createBroadcast = <TEvent>() => {
  const broadcast = new BoundedReplayBroadcast<TEvent>();

  const publish = async (value: IteratorResult<TEvent>) => {
    if (value.done) {
      broadcast.close();
      return;
    }
    const type = typeof value.value === "object" && value.value !== null && "type" in value.value
      ? String(value.value.type)
      : undefined;
    await broadcast.publish(value.value, {
      terminal: type === "agent-run-finish" || type === "error" || type === "realtime-end"
    });
  };

  return {
    publish,
    close: () => broadcast.close(),
    get isClosed() {
      return broadcast.isClosed;
    },
    stream: (accepts?: (value: TEvent) => boolean) => broadcast.stream(accepts)
  };
};

const resolveApproval = async <TModel extends RealtimeModel>(options: {
  agent: LiveAgentDefinition<TModel>;
  input: LiveAgentRunInput;
  state: AgentRunState;
  call: ToolCall;
  parsedInput: JsonValue;
  tool: ToolDefinition;
  realtimeConfig: RealtimeSessionConfig;
}): Promise<ToolApprovalDecision> => {
  const policy = options.input.toolApprovalPolicy ?? options.agent.toolApprovalPolicy;
  const request: ToolApprovalRequest = {
    toolCall: options.call,
    tool: options.tool,
    input: options.parsedInput,
    step: 1,
    model: options.agent.model,
    realtimeConfig: options.realtimeConfig
  };

  const decision =
    !policy
      ? options.tool.requiresApproval
        ? {
            approved: false,
            reason: `Tool "${options.call.name}" requires approval, but no toolApprovalPolicy is configured.`
          }
        : { approved: true }
      : await policy(request);

  const normalized =
    typeof decision === "boolean"
      ? {
          approved: decision,
          reason: decision ? undefined : `Tool "${options.call.name}" was denied by the approval policy.`
        }
      : (decision ?? { approved: true });

  await emitTelemetryEvent(options.agent, {
    type: "tool-approval",
    runId: options.state.runId,
    agentId: options.state.agentId,
    toolCall: options.call,
    approved: normalized.approved,
    reason: normalized.reason,
    metadata: normalized.metadata
  });

  return normalized;
};

export const streamLiveAgent = <TModel extends RealtimeModel>(
  agent: LiveAgentDefinition<TModel>,
  input: LiveAgentRunInput = {}
): AgentLiveStreamResult => {
  if (agent.model.capabilities.realtime?.fullDuplex) {
    throw new ValidationError("Full-duplex models require model.connect() and runRealtimeDelegations(); streamLiveAgent() requires response completion events.");
  }
  const broadcast = createBroadcast<AgentLiveEvent>();
  let resolveSession!: (session: RealtimeSession) => void;
  let rejectSession!: (error: unknown) => void;
  let sessionSettled = false;
  const sessionPromise = new Promise<RealtimeSession>((resolve, reject) => {
    resolveSession = (session) => {
      if (sessionSettled) return;
      sessionSettled = true;
      resolve(session);
    };
    rejectSession = (error) => {
      if (sessionSettled) return;
      sessionSettled = true;
      reject(error);
    };
  });
  void sessionPromise.catch(() => undefined);
  const lifetime = createLifetimeAbort(input);

  const runner = (async () => {
    const runId = input.runId ?? createSecureId("run");
    const invocationStartedAt = Date.now();
    const metadata = cloneMetadata(agent.metadata, input.metadata);
    let resolvedTools: ToolSet = {};

    let state: AgentRunState | undefined;
    // A duplicate or a replay can observe a run without owning its failure path.
    let ownsRun = !agent.store;
    let session: RealtimeSession | undefined;
    let closePromise: Promise<void> | undefined;
    let runError: unknown;
    let failureCleanupRan = false;
    let transcript: ModelMessage[] = [];
    const toolResults: ToolExecutionResult[] = [];
    const assistantBuffer: string[] = [];
    const outputTranscriptBuffer: string[] = [];
    let finalText = "";
    let sessionError: Error | undefined;
    const processedToolCalls = new Map<string, { fingerprint: string; result: ToolExecutionResult }>();
    // Kept in memory too, so runs without a listable journal still report them.
    const unresolvedOperations: UnresolvedToolOperation[] = [];
    let cancelledWithPossibleEffects = false;
    const persist = (target: AgentRunState) => persistState(agent, target, lifetime.signal, unresolvedOperations);

    const closeSession = async () => {
      if (!session) return;
      closePromise ??= Promise.resolve().then(() => session!.close());
      await closePromise;
    };
    const abortSession = () => {
      void closeSession().catch(() => undefined);
    };
    lifetime.signal.addEventListener("abort", abortSession, { once: true });

    const publish = async (event: AgentLiveEvent) => {
      if (!broadcast.isClosed) {
        const terminal = event.type === "agent-run-finish" || event.type === "error" || event.type === "realtime-end";
        const operation = broadcast.publish({ done: false, value: event });
        if (terminal) await operation;
        else await raceWithAbort(operation, lifetime.signal);
      }
    };

    const rejectNoSession = (error: unknown) => {
      rejectSession(error instanceof Error ? error : new Error(String(error)));
    };

    try {
      resolvedTools = {
        ...(toToolSet(agent.tools) ?? {}),
        ...(toToolSet(input.tools) ?? {})
      };
      ensureDurableConfiguration(agent, input, resolvedTools);
      const baseMessages = normalizeMessages({
        prompt: input.prompt,
        messages: input.messages,
        system: joinInstructions(agent.instructions, input.system)
      });
      state = createBaseState(
        agent.model.provider,
        agent.model.modelId,
        baseMessages,
        metadata,
        agent.id,
        runId,
        input.scope,
        input.idempotencyKey
      );

      if (agent.store) {
        let existing = input.idempotencyKey
          ? undefined
          : await raceWithAbort(Promise.resolve(agent.store.load(runId, input.scope)), lifetime.signal);
        if (input.idempotencyKey) {
          const claim = await raceWithAbort(
            Promise.resolve(
              agent.store.claimIdempotencyKey!(state as AgentRunState & { idempotencyKey: string })
            ),
            lifetime.signal
          );
          if (!claim.claimed) existing = normalizeAgentRunState(claim.state);
          else {
            state = normalizeAgentRunState(claim.state);
            ownsRun = true;
          }
        }
        if (existing) {
          const normalized = normalizeAgentRunState(existing);
          const terminalStatuses: AgentStatus[] = ["completed", "failed", "cancelled", "timed_out"];
          if (!terminalStatuses.includes(normalized.status)) {
            throw new ConflictError(`Live agent run "${normalized.runId}" is already ${normalized.status}.`);
          }
          state = normalized;
          await emitRunStartTelemetry(agent, state, [], invocationStartedAt, lifetime.signal);
          await publish({ type: "agent-run-start", currentStep: 1, maxSteps: 1 });
          await emitRunFinishTelemetry(agent, state, lifetime.signal);
          await publish({ type: "agent-run-finish", status: state.status, state: cloneState(state) });
          rejectNoSession(
            new ValidationError(
              `Live agent run "${state.runId}" was replayed from durable state and has no active realtime session.`
            )
          );
          return createResult(state);
        }
        if (!input.idempotencyKey) {
          await checkpointState(agent, state, lifetime.signal);
          ownsRun = true;
        }
      }

      const memoryMessages = agent.memory
        ? await raceWithAbort(
            Promise.resolve(
              agent.memory.load({
                runId,
                agentId: agent.id,
                scope: input.scope,
                metadata
              })
            ),
            lifetime.signal
          )
        : [];
      const messages = injectContextMessages(baseMessages, memoryMessages);
      transcript = [...messages];
      state.messages = messages;
      await emitRunStartTelemetry(agent, state, memoryMessages, invocationStartedAt, lifetime.signal);
      await persist(state);
      await publish({ type: "agent-run-start", currentStep: 1, maxSteps: 1 });

      const inputGuardrail = await runGuardrails(
        agent,
        state,
        "input",
        agent.inputGuardrails as AgentInputGuardrail[] | undefined,
        () => ({
          runId: state!.runId,
          agentId: state!.agentId,
          state: cloneState(state!),
          messages,
          metadata: state!.metadata
        }),
        lifetime.signal
      );
      if (inputGuardrail) {
        const failedState = applyGuardrailFailure(state, "input", inputGuardrail);
        state = failedState;
        await persist(failedState);
        await emitRunFinishTelemetry(agent, failedState, lifetime.signal);
        const error = new GuardrailTriggeredError(
          "input",
          failedState.error?.message ?? "Agent input guardrail triggered.",
          { metadata: inputGuardrail.metadata }
        );
        await publish({ type: "error", error });
        await publish({ type: "agent-run-finish", status: failedState.status, state: cloneState(failedState) });
        rejectNoSession(error);
        return createResult(failedState);
      }

      const explicitMessages = input.messages ?? [];
      let activeUserIndex = -1;
      explicitMessages.forEach((message, index) => {
        if (message.role === "user") activeUserIndex = index;
      });
      const priorConversation = explicitMessages.filter((_, index) => index !== activeUserIndex);
      const realtimeConfig: RealtimeSessionConfig = {
        autoResponse: true,
        ...input.realtime,
        instructions: joinInstructions(
          agent.instructions,
          input.system,
          contextInstructions([...memoryMessages, ...priorConversation]),
          input.realtime?.instructions
        ),
        tools: Object.keys(resolvedTools).length ? resolvedTools : undefined,
        toolChoice: input.toolChoice ?? input.realtime?.toolChoice ?? agent.toolChoice,
        providerOptions: {
          ...(agent.providerOptions ?? {}),
          ...(input.providerOptions ?? {}),
          ...(input.realtime?.providerOptions ?? {})
        }
      };

      if (lifetime.signal.aborted) throw abortError(lifetime.signal);
      const connectPromise = agent.model.connect(realtimeConfig, {
        ...input.connectOptions,
        timeoutMs: input.connectOptions?.timeoutMs ?? input.timeoutMs,
        signal: lifetime.signal
      });
      void connectPromise.then((lateSession) => {
        if (lifetime.signal.aborted && lateSession !== session) {
          void lateSession.close().catch(() => undefined);
        }
      }, () => undefined);
      session = await raceWithAbort(connectPromise, lifetime.signal);
      resolveSession(session);

      if (activeUserIndex >= 0) {
        const text = textFromMessage(explicitMessages[activeUserIndex]!);
        if (text) {
          if (lifetime.signal.aborted) throw abortError(lifetime.signal);
          await raceWithAbort(session.sendText(text), lifetime.signal);
        }
      } else if (input.prompt) {
        if (lifetime.signal.aborted) throw abortError(lifetime.signal);
        await raceWithAbort(session.sendText(input.prompt), lifetime.signal);
      }

      const recordToolResult = async (result: ToolExecutionResult, fingerprint: string) => {
        processedToolCalls.set(result.toolCallId, { fingerprint, result });
        toolResults.push(result);
        transcript.push({ role: "tool", parts: [toolResultPart(result)] });
        state!.messages = transcript;
        state!.toolResults = toolResults;
        await persist(state!);
        if (lifetime.signal.aborted) throw abortError(lifetime.signal);
        await raceWithAbort(session!.sendToolResult(result), lifetime.signal);
      };

      const toolContext = (call: ToolCall, abortSignal: AbortSignal): ToolExecutionContext => ({
        abortSignal,
        toolCall: call,
        step: 1,
        model: agent.model,
        realtimeConfig,
        runId: state!.runId,
        agentId: state!.agentId,
        scope: state!.scope,
        metadata: state!.metadata,
        idempotencyKey: `${input.idempotencyKey ?? state!.runId}:${call.id}`
      });

      const executeTool = async (
        definition: ToolDefinition,
        call: ToolCall,
        parsedInput: unknown,
        serializedInput: JsonValue,
        executionSignal: AbortSignal
      ): Promise<ToolExecutionResult> => {
        const executionContext = toolContext(call, executionSignal);
        const idempotencyKey = executionContext.idempotencyKey!;
        const hooks: ToolHookCall & { tool: ToolDefinition } = { call, tool: definition, parsedInput, executionContext };
        const operation = { toolCallId: call.id, toolName: call.name, idempotencyKey };
        if (!agent.store && unresolvedOperations.some((known) => known.toolCallId === call.id)) {
          throw journalIndeterminateError(call.name, idempotencyKey);
        }
        const awaitStore = <T>(storeOperation: () => T | Promise<T>) => awaitWithAbort(storeOperation, executionSignal);
        const awaitHook = <T>(hook: () => T | Promise<T>) => awaitWithAbort(() => Promise.resolve().then(hook), executionSignal);
        const isInterruption = (error: unknown) => executionSignal.aborted || error instanceof ToolExecutionTimeoutError;
        let started = false;
        let dispatch: ToolDispatchTracker | undefined;
        let failure: Error | undefined;
        let executing = false;
        let returned = false;
        try {
          let output: JsonValue = null;
          try {
            // Availability may change while an approval is pending.
            if (definition.isEnabled) await awaitHook(() => assertToolEnabled(definition, call, parsedInput, executionContext));
          } catch (error) {
            if (executionSignal.aborted) throw error;
            failure = error instanceof Error ? error : new Error(String(error));
          }
          if (!failure) {
            executing = true;
            const executed = await executeAgentTool({
              tool: definition,
              abortSignal: executionSignal,
              journal: agent.store ? {
                store: agent.store,
                entry: { runId: state!.runId, scope: state!.scope, ...operation, input: serializedInput },
                verifyExisting: (entry) => {
                  if (entry.toolName !== call.name || !sameJson(entry.input, serializedInput)) {
                    throw new ConflictError(`Realtime tool call id "${call.id}" was reused with a different payload.`);
                  }
                },
                awaitStore
              } : undefined,
              execute: () => withToolTimeout(
                async (abortSignal) => {
                  started = true;
                  return definition.execute(parsedInput, { ...executionContext, abortSignal });
                },
                (input.toolExecution ?? agent.toolExecution)?.timeoutMs,
                executionSignal,
                (signal) => { dispatch = trackToolDispatch(signal); }
              ),
              started: () => started,
              // A remote call already sent cannot report its unknown outcome before this interruption wins.
              dispatched: () => dispatch?.dispatched === true,
              isInterruption,
              deferSerialization: true,
              onToolFailure: (error) => { failure = error; }
            });
            executing = false;
            output = executed;
          }
          try {
            if (failure) throw failure;
            returned = true;
            if (definition.outputGuardrails?.length) {
              try {
                await awaitHook(() => runToolGuardrails(hooks, "output", output));
              } catch (error) {
                // Without a journal, nothing else records an effect whose output was abandoned here.
                if (executionSignal.aborted && !agent.store && (hasExternalEffects(definition) || dispatch?.dispatched)) {
                  throw unknownToolExecution(error);
                }
                throw error;
              }
            }
            if (!agent.store) output = serializeJsonValue(output);
          } catch (error) {
            if (executionSignal.aborted && (returned || definition.onError)) throw error;
            const outcome = await handleToolFailure(hooks, error, { returned, wait: awaitHook });
            if (!outcome.recovered) {
              return { toolCallId: call.id, toolName: call.name, error: { message: outcome.error.message }, isError: true };
            }
            output = outcome.output;
          }
          return { toolCallId: call.id, toolName: call.name, output, isError: false };
        } catch (error) {
          // Any interruption of a claimed execution leaves its journal entry open.
          // A completed journal entry already holds the output a guardrail failed to check.
          const unresolved = agent.store
            ? !returned && (isUnknownToolExecution(error) || (executing && started && isInterruption(error)))
            : isUnknownToolExecution(error);
          // Persisted operations require identifiers; `state.error` still carries the diagnostic without them.
          if (unresolved && call.id && call.name) {
            unresolvedOperations.push(unresolvedToolOperation(operation));
          }
          // A cancelled run keeps its abort rejection; the terminal state records the possible effects.
          if (lifetime.signal.aborted && isUnknownToolExecution(error)) {
            cancelledWithPossibleEffects = true;
            throw abortError(lifetime.signal);
          }
          throw error;
        }
      };

      let waitingForPostToolResponse = false;
      let postToolResponseObserved = false;
      let finalOutputTranscriptObserved = false;
      let terminalResponseCompletionObserved = false;
      const requiresFinalOutputTranscript = Boolean(realtimeConfig.outputAudioTranscription);
      const iterator = session.eventStream()[Symbol.asyncIterator]();
      let iteratorCompleted = false;
      try {
        while (true) {
          const next = await nextWithAbort(iterator, lifetime.signal);
          if (next.done) {
            iteratorCompleted = true;
            break;
          }
          const event = next.value;
          await publish(event);

        if (event.type === "realtime-text-delta") {
          assistantBuffer.push(event.textDelta);
          if (waitingForPostToolResponse) postToolResponseObserved = true;
          await publish({ type: "text-delta", textDelta: event.textDelta });
          continue;
        }

        if (event.type === "realtime-transcript") {
          if (event.role === "user" && event.isFinal && event.text) {
            transcript.push(createTextMessage("user", event.text));
          }
          if (event.role === "assistant") {
            if (event.text && waitingForPostToolResponse) postToolResponseObserved = true;
            if (event.isFinal) {
              finalOutputTranscriptObserved = true;
              const bufferedTranscript = outputTranscriptBuffer.join("");
              finalText = event.text.startsWith(bufferedTranscript)
                ? event.text
                : `${bufferedTranscript}${event.text}`;
              if (finalText) transcript.push(createTextMessage("assistant", finalText));
              assistantBuffer.length = 0;
              outputTranscriptBuffer.length = 0;
            } else if (requiresFinalOutputTranscript && event.text) {
              outputTranscriptBuffer.push(event.text);
            }
            if (
              requiresFinalOutputTranscript &&
              terminalResponseCompletionObserved &&
              finalOutputTranscriptObserved &&
              (!waitingForPostToolResponse || postToolResponseObserved)
            ) {
              break;
            }
          }
          continue;
        }

        if (event.type === "realtime-tool-call") {
          const cancellationSignal = session!.toolCallSignal?.(event.toolCall.id);
          const callLifetime = createLifetimeAbort({ abortSignal: lifetime.signal, connectOptions: { signal: cancellationSignal } });
          try {
            if (callLifetime.signal.aborted) throw abortError(callLifetime.signal);
            const serializedCallInput = serializeJsonValue(event.toolCall.input);
            const fingerprint = `${event.toolCall.name}:${canonicalJson(serializedCallInput)}`;
            const previous = processedToolCalls.get(event.toolCall.id);
            if (previous) {
              if (previous.fingerprint !== fingerprint) {
                throw new ConflictError(`Realtime tool call id "${event.toolCall.id}" was reused with a different payload.`);
              }
              continue;
            }
            await publish({ type: "tool-call", toolCall: event.toolCall });
            waitingForPostToolResponse = true;
            postToolResponseObserved = false;
            finalOutputTranscriptObserved = false;
            terminalResponseCompletionObserved = false;

            const definition = resolvedTools[event.toolCall.name];
            if (!definition) {
              const result = {
                toolCallId: event.toolCall.id,
                toolName: event.toolCall.name,
                error: { message: `Tool "${event.toolCall.name}" is not registered.` },
                isError: true
              } satisfies ToolExecutionResult;
              await recordToolResult(result, fingerprint);
              continue;
            }

            if (!isCallableToolDefinition(definition)) {
              const result = {
                toolCallId: event.toolCall.id,
                toolName: event.toolCall.name,
                error: { message: `Tool "${event.toolCall.name}" is provider-hosted and cannot be executed locally.` },
                isError: true
              } satisfies ToolExecutionResult;
              await recordToolResult(result, fingerprint);
              continue;
            }

            const parsing = parseSchema(definition.schema, event.toolCall.input);
            const parsed = isPendingParse(parsing) ? await parsing : parsing;
            // Availability predicates require valid input, so these tools stay strict as in `runAgent()`.
            if (!parsed.success && definition.isEnabled) {
              throw new ValidationError(`Invalid input for tool "${event.toolCall.name}": ${parsed.error.message}`);
            }
            if (!parsed.success) {
              const result = {
                toolCallId: event.toolCall.id,
                toolName: event.toolCall.name,
                error: { message: `Invalid input for tool "${event.toolCall.name}": ${parsed.error.message}` },
                isError: true
              } satisfies ToolExecutionResult;
              await recordToolResult(result, fingerprint);
              continue;
            }

            if (definition.isEnabled || definition.inputGuardrails?.length) {
              const executionContext = toolContext(event.toolCall, callLifetime.signal);
              await awaitWithAbort(() => Promise.resolve().then(async () => {
                await assertToolEnabled(definition, event.toolCall, parsed.data, executionContext);
                await runToolGuardrails({ call: event.toolCall, tool: definition, parsedInput: parsed.data, executionContext }, "input");
              }), callLifetime.signal);
            }

            const approval = await raceWithAbort(
              resolveApproval({
                agent,
                input,
                state,
                call: event.toolCall,
                parsedInput: serializeJsonValue(parsed.data),
                tool: definition,
                realtimeConfig
              }),
              callLifetime.signal
            );
            if (approval.approvalRequired) {
              throw new ValidationError(
                `Tool "${event.toolCall.name}" requested resumable approval, but streamLiveAgent only supports immediate approval decisions.`
              );
            }
            if (!approval.approved) {
              const result = {
                toolCallId: event.toolCall.id,
                toolName: event.toolCall.name,
                error: {
                  message: approval.reason ?? `Tool "${event.toolCall.name}" was denied by the approval policy.`
                },
                isError: true
              } satisfies ToolExecutionResult;
              await recordToolResult(result, fingerprint);
              continue;
            }

            const result = await executeTool(
              definition,
              event.toolCall,
              parsed.data,
              serializeJsonValue(parsed.data),
              callLifetime.signal
            );
            await recordToolResult(result, fingerprint);
            continue;
          } catch (error) {
            if (!lifetime.signal.aborted && cancellationSignal?.aborted) {
              waitingForPostToolResponse = false;
              if (unresolvedOperations.some((known) => known.toolCallId === event.toolCall.id)) {
                state!.messages = transcript;
                state!.toolResults = toolResults;
                await persist(state!);
              }
              continue;
            }
            throw error;
          } finally {
            callLifetime.cleanup();
          }
        }

        if (event.type === "realtime-error") {
          sessionError = event.error ?? new Error(event.message ?? "Realtime session failed.");
          continue;
        }

        if (event.type === "realtime-end" && event.reason === "error") {
          sessionError ??= new Error(
            typeof event.providerMetadata?.message === "string" ? event.providerMetadata.message : "Realtime session failed."
          );
        }

        if (event.type === "realtime-response-complete") {
          if (event.reason === "generation-complete" || event.reason === "interrupted") continue;
          if (waitingForPostToolResponse && !postToolResponseObserved) continue;
          terminalResponseCompletionObserved = true;
          if (requiresFinalOutputTranscript && !finalOutputTranscriptObserved) continue;
          break;
        }

          if (event.type === "realtime-end") {
            break;
          }
        }
      } finally {
        if (!iteratorCompleted && iterator.return) {
          const returned = Promise.resolve(iterator.return());
          if (lifetime.signal.aborted) void returned.catch(() => undefined);
          else await raceWithAbort(returned, lifetime.signal);
        }
      }

      if (sessionError) {
        throw sessionError;
      }
      if (waitingForPostToolResponse && !postToolResponseObserved) {
        throw new ValidationError("Realtime session ended before the response following a tool result was observed.");
      }
      if (
        requiresFinalOutputTranscript &&
        (!terminalResponseCompletionObserved || !finalOutputTranscriptObserved)
      ) {
        throw new ValidationError(
          "Realtime session ended before both response completion and final output transcription were observed."
        );
      }

      await closeSession();

      if (assistantBuffer.length && !finalText) {
        finalText = assistantBuffer.join("");
        if (finalText) {
          transcript.push(createTextMessage("assistant", finalText));
        }
      } else if (outputTranscriptBuffer.length && !finalText) {
        finalText = outputTranscriptBuffer.join("");
        transcript.push(createTextMessage("assistant", finalText));
      }

      const completedState = state;
      completedState.messages = transcript;
      completedState.toolResults = toolResults;
      completedState.outputText = finalText;
      completedState.status = "completed";
      completedState.updatedAt = Date.now();
      completedState.error = undefined;
      await refreshTaskOutcome(agent, completedState, unresolvedOperations, lifetime.signal);

      const result = createResult(completedState);
      const outputGuardrail = await runGuardrails(
        agent,
        completedState,
        "output",
        agent.outputGuardrails as AgentOutputGuardrail[] | undefined,
        () => ({
          runId: completedState.runId,
          agentId: completedState.agentId,
          state: cloneState(completedState),
          output: result,
          metadata: completedState.metadata
        }),
        lifetime.signal
      );
      const finalState = outputGuardrail
        ? applyGuardrailFailure(completedState, "output", outputGuardrail)
        : completedState;
      if (outputGuardrail) {
        await publish({
          type: "error",
          error: new GuardrailTriggeredError("output", finalState.error?.message ?? "Agent output guardrail triggered.", {
            metadata: outputGuardrail.metadata
          })
        });
      }

      await persist(finalState);
      await emitRunFinishTelemetry(agent, finalState, lifetime.signal);
      await publish({ type: "agent-run-finish", status: finalState.status, state: cloneState(finalState) });
      return createResult(finalState);
    } catch (error) {
      runError = error;
      failureCleanupRan = true;
      rejectNoSession(error);
      const normalizedError = error instanceof Error ? error : new Error(String(error));
      if (state) {
        state.messages = transcript.length ? transcript : state.messages;
        state.toolResults = toolResults;
        const status: AgentStatus = lifetime.signal.aborted
          ? lifetime.signal.reason instanceof LiveAgentTimeoutError
            ? "timed_out"
            : "cancelled"
          : "failed";
        state = {
          ...state,
          status,
          error: cancelledWithPossibleEffects ? indeterminateRunError(normalizedError.message) : toAgentRunError(normalizedError),
          ...(status === "cancelled"
            ? { cancelledAt: Date.now(), cancellationReason: normalizedError.message }
            : {}),
          updatedAt: Date.now()
        };
        // Finish telemetry runs beside persistence and must already show what this run observed.
        state.taskOutcome = await projectAgentTaskOutcome(state, undefined, unresolvedOperations);
        await runTerminalFailureCleanup([
          (cleanupSignal) => ownsRun
            ? persistState(agent, state!, cleanupSignal, unresolvedOperations, TERMINAL_OUTCOME_READ_TIMEOUT_MS)
            : Promise.resolve(),
          (cleanupSignal) => emitRunFinishTelemetry(agent, state!, cleanupSignal),
          () => closeSession()
        ]);
        try {
          await publish({ type: "error", error: normalizedError });
          await publish({ type: "agent-run-finish", status: state.status, state: cloneState(state) });
        } catch {
          // The original failure remains authoritative if the event broadcast also failed.
        }
      } else {
        await runTerminalFailureCleanup([() => closeSession()]);
        try {
          await publish({ type: "error", error: normalizedError });
        } catch {
          // The original failure remains authoritative if the event broadcast also failed.
        }
      }
      throw error;
    } finally {
      lifetime.signal.removeEventListener("abort", abortSession);
      lifetime.cleanup();
      if (!failureCleanupRan) {
        try {
          await closeSession();
        } catch (closeError) {
          if (!runError) runError = closeError;
        }
      }
      if (!sessionSettled) {
        rejectNoSession(runError ?? new ValidationError(`Live agent run "${runId}" ended without a realtime session.`));
      }
      broadcast.close();
    }
  })();
  void runner.catch(() => undefined);

  return {
    eventStream: broadcast.stream(),
    textStream: (async function* () {
      for await (const event of broadcast.stream((candidate) => candidate.type === "text-delta")) {
        if (event.type === "text-delta") yield event.textDelta;
      }
    })(),
    session: sessionPromise,
    collect: () => runner
  };
};
