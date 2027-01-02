// Helpers shared by the text and live agent runtimes. This module is loaded by
// the realtime entry point, so it stays free of Node built-ins and generate-text.
import { normalizeAgentRunState } from "../agent-state.js";
import { ProviderToolCallError, ToolNotRegisteredError, ValidationError } from "../errors.js";
import { isUnknownToolExecution } from "../tool-execution-outcome.js";
import type {
  AgentGuardrailTrigger,
  AgentRunError,
  AgentRunState,
  AgentRunStore,
  AgentStoreScope,
  AgentTelemetryEvent,
  JsonValue,
  ModelMessage
} from "../types.js";

export type EmitAgentTelemetry = (event: AgentTelemetryEvent) => Promise<void>;

export const joinInstructions = (...parts: Array<string | undefined>): string | undefined => {
  const content = parts.map((part) => part?.trim()).filter((part): part is string => Boolean(part));
  return content.length ? content.join("\n\n") : undefined;
};

export const cloneMetadata = (...values: Array<Record<string, JsonValue> | undefined>) => {
  const merged = Object.assign({}, ...values.filter(Boolean));
  return Object.keys(merged).length ? merged : undefined;
};

// normalizeAgentRunState validates and returns a fresh JSON-compatible deep
// copy, so a second JSON round trip would only repeat the same work.
export const cloneState = (state: AgentRunState): AgentRunState => normalizeAgentRunState(state);

/** Keeps each runtime's established validation messages. */
type ScopeOwner = "Agent" | "Live agent";

export const ensureValidIdempotencyInput = (input: { idempotencyKey?: string }, store: AgentRunStore | undefined, owner: ScopeOwner = "Agent") => {
  const live = owner === "Live agent";
  if (!input.idempotencyKey) {
    return;
  }

  if (!store) {
    throw new ValidationError(`The ${live ? "live agent " : ""}"idempotencyKey" option requires an agent run "store".`);
  }

  if (!store.claimIdempotencyKey) {
    throw new ValidationError(`The ${live ? "live " : ""}agent run "store" must implement "claimIdempotencyKey()" to use "idempotencyKey" safely.`);
  }
};

export const ensureValidScope = (scope: AgentStoreScope | undefined, owner: ScopeOwner = "Agent") => {
  if (!scope) return;
  if (typeof scope.tenantId !== "string" || scope.tenantId.length === 0) {
    throw new ValidationError(`${owner} scope "tenantId" must be a non-empty string.`);
  }
  for (const field of ["userId", "namespace"] as const) {
    if (scope[field] !== undefined && (typeof scope[field] !== "string" || scope[field]!.length === 0)) {
      throw new ValidationError(`${owner} scope "${field}" must be a non-empty string when provided.`);
    }
  }
};

export const injectContextMessages = (messages: ModelMessage[], extraMessages: ModelMessage[]): ModelMessage[] => {
  if (!extraMessages.length) {
    return messages;
  }

  if (messages[0]?.role === "system") {
    return [messages[0], ...extraMessages, ...messages.slice(1)];
  }

  return [...extraMessages, ...messages];
};

export const indeterminateRunError = (message: string): AgentRunError =>
  ({ message, effectsPossible: true, retryable: false, diagnosticCode: "INDETERMINATE_TOOL_EXECUTION" });

export const toAgentRunError = (error: unknown): AgentRunError => {
  if (isUnknownToolExecution(error)) {
    return indeterminateRunError(error.message);
  }
  if (error instanceof ToolNotRegisteredError) {
    return { message: error.message, diagnosticCode: error.code };
  }
  if (error instanceof ProviderToolCallError) {
    return {
      message: error.message,
      diagnosticCode: error.diagnosticCode,
      category: error.category,
      provider: error.provider,
      ...(error.transport ? { transport: error.transport } : {}),
      reason: error.reason,
      retryable: error.retryable,
      effectsPossible: error.effectsPossible,
      ...(error.confirmedUsage ? { confirmedUsage: { ...error.confirmedUsage } } : {}),
      usageComplete: error.usageComplete,
      ...(error.providerRequestCount !== undefined ? { providerRequestCount: error.providerRequestCount } : {})
    };
  }

  return {
    message: error instanceof Error ? error.message : String(error)
  };
};

export const applyGuardrailFailure = (
  state: AgentRunState,
  stage: "input" | "output",
  trigger: AgentGuardrailTrigger
): AgentRunState => ({
  ...state,
  status: "failed",
  error: {
    message: trigger.reason ?? `Agent ${stage} guardrail triggered.`
  },
  updatedAt: Date.now()
});

export const evaluateGuardrails = async <TRequest>(
  state: AgentRunState,
  stage: "input" | "output",
  guardrails: ReadonlyArray<((request: TRequest) => AgentGuardrailTrigger | void | Promise<AgentGuardrailTrigger | void>)> | undefined,
  requestFactory: (index: number) => TRequest,
  emit: EmitAgentTelemetry,
  evaluate: (guardrail: () => AgentGuardrailTrigger | void | Promise<AgentGuardrailTrigger | void>) => AgentGuardrailTrigger | void | Promise<AgentGuardrailTrigger | void> = (guardrail) => guardrail()
): Promise<AgentGuardrailTrigger | undefined> => {
  for (const [index, guardrail] of (guardrails ?? []).entries()) {
    const trigger = await evaluate(() => guardrail(requestFactory(index)));
    if (!trigger?.triggered) {
      continue;
    }

    await emit({
      type: "guardrail-triggered",
      runId: state.runId,
      agentId: state.agentId,
      stage,
      reason: trigger.reason ?? `Agent ${stage} guardrail #${index + 1} triggered.`,
      metadata: trigger.metadata
    });
    return trigger;
  }

  return undefined;
};

export const emitRunStartEvents = async (
  emit: EmitAgentTelemetry,
  state: AgentRunState,
  agentName: string | undefined,
  memoryMessages: ModelMessage[],
  startedAt: number
) => {
  await emit({
    type: "run-start",
    runId: state.runId,
    agentId: state.agentId,
    agentName,
    provider: state.provider,
    modelId: state.modelId,
    maxSteps: state.maxSteps,
    startedAt
  });

  if (state.handoff) {
    await emit({
      type: "handoff",
      runId: state.runId,
      agentId: state.agentId,
      handoff: state.handoff
    });
  }

  if (memoryMessages.length) {
    await emit({
      type: "memory-loaded",
      runId: state.runId,
      agentId: state.agentId,
      messageCount: memoryMessages.length
    });
  }
};

export const emitRunFinishEvent = (emit: EmitAgentTelemetry, state: AgentRunState, agentName: string | undefined) =>
  emit({
    type: "run-finish",
    runId: state.runId,
    agentId: state.agentId,
    agentName,
    status: state.status,
    state: cloneState(state),
    finishedAt: Date.now()
  });
