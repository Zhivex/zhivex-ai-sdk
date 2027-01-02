// Checkpoint primitives shared by the text and live agent runtimes. This module
// is loaded by the realtime entry point, so it stays free of Node built-ins.
import { isDeepStrictEqual } from "../deep-equal.js";
import { ConflictError } from "../errors.js";
import type { AgentMemoryStore, AgentRunState, AgentRunStore, AgentTaskOutcome } from "../types.js";
import { cloneState, type EmitAgentTelemetry } from "./shared.js";

export type UnresolvedToolOperation = AgentTaskOutcome["operations"][number];

export const unresolvedToolOperation = (
  { toolCallId, toolName, idempotencyKey }: Pick<UnresolvedToolOperation, "toolCallId" | "toolName" | "idempotencyKey">
): UnresolvedToolOperation => ({ toolCallId, toolName, idempotencyKey, diagnosticCode: "INDETERMINATE_TOOL_EXECUTION" });

/** Technical completion is not proof of business success; pending effects always take precedence. */
export async function projectAgentTaskOutcome(
  state: AgentRunState,
  store?: AgentRunStore,
  observed: readonly UnresolvedToolOperation[] = []
): Promise<AgentTaskOutcome> {
  const entries = await store?.listToolCalls?.(state.runId, state.scope);
  const operations = entries?.filter(entry => entry.status === "running" || entry.status === "pending" || (entry.reconciliation !== undefined && !state.reconciliations?.some(record => isDeepStrictEqual(record, entry.reconciliation)))).map(unresolvedToolOperation)
    ?? state.taskOutcome?.operations ?? [];
  const unresolved = observed.length
    ? [...operations, ...observed.filter(operation => !operations.some(known => known.toolCallId === operation.toolCallId))]
    : operations;
  const status: AgentTaskOutcome["status"] = unresolved.length ? "needs_reconciliation"
    : state.status === "completed" ? state.approvalHistory?.some(item => !item.approve) ? "denied" : "resolved"
    : ["failed", "cancelled", "timed_out"].includes(state.status) ? "failed" : "in_progress";
  return { status, operations: unresolved };
}

// Only successful writes establish provenance. Keep an immutable snapshot tied
// to the store and worker object, rather than trusting its mutable current state.
export const confirmedCheckpoints = new WeakMap<AgentRunState, { store: AgentRunStore; state: AgentRunState }>();

export const saveStateWithRevision = async (store: AgentRunStore, state: AgentRunState, serializedNextState?: string) => {
  const expectedRevision = state.revision ?? 0;
  const nextRevision = expectedRevision + 1;
  const nextState = { ...state, revision: nextRevision } satisfies AgentRunState;
  // A serialized checkpoint always comes from a normalized state, so parsing it
  // again yields an independent confirmed copy without another validation pass.
  const payload = serializedNextState === undefined ? cloneState(nextState) : JSON.parse(serializedNextState) as AgentRunState;
  const confirmed = serializedNextState === undefined ? cloneState(payload) : JSON.parse(serializedNextState) as AgentRunState;
  try {
    await store.save(payload, { expectedRevision });
  } catch (error) {
    // Some stores commit and then fail to acknowledge. Only the exact payload
    // proves this revision is ours. Never adopt a competing writer's revision.
    if (!(error instanceof ConflictError)) {
      try {
        const saved = await store.load(state.runId, state.scope);
        if (saved && isDeepStrictEqual(cloneState(saved), confirmed)) state.revision = nextRevision;
      } catch { /* Preserve the original write error. */ }
    }
    throw error;
  }
  state.revision = nextRevision;
  confirmedCheckpoints.set(state, { store, state: confirmed });
};

export interface CheckpointObservers {
  emit: EmitAgentTelemetry;
  memory?: AgentMemoryStore;
  saveMemory: (save: () => void | Promise<void>) => Promise<void>;
}

/** Announces a checkpoint and hands it to the memory store. */
export const notifyCheckpoint = async (state: AgentRunState, { emit, memory, saveMemory }: CheckpointObservers) => {
  await emit({
    type: "state-saved",
    runId: state.runId,
    agentId: state.agentId,
    status: state.status
  });
  if (!memory?.save) return;
  await saveMemory(() => memory.save!({
    runId: state.runId,
    agentId: state.agentId,
    scope: state.scope,
    state: cloneState(state),
    metadata: state.metadata
  }));
};
