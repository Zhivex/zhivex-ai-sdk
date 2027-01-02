import { ConflictError } from "../errors.js";
import type { AgentRunStore, AgentToolCallJournalEntry, AgentToolExecutionClaimResult } from "../types.js";

export type JournalClaimDecision =
  | { kind: "claimed"; entry: AgentToolCallJournalEntry }
  | { kind: "completed"; entry: AgentToolCallJournalEntry }
  | { kind: "failed"; entry: AgentToolCallJournalEntry }
  | { kind: "indeterminate"; entry: AgentToolCallJournalEntry };

export const interpretJournalClaim = (claim: AgentToolExecutionClaimResult): JournalClaimDecision => {
  if (claim.claimed) return { kind: "claimed", entry: claim.entry };
  if (claim.entry.status === "completed") return { kind: "completed", entry: claim.entry };
  if (claim.entry.status === "failed") return { kind: "failed", entry: claim.entry };
  return { kind: "indeterminate", entry: claim.entry };
};

export const journalIndeterminateError = (toolName: string, idempotencyKey: string) =>
  new ConflictError(
    `Tool "${toolName}" has an indeterminate durable execution. Reconcile idempotency key "${idempotencyKey}" before retrying.`
  );

export const completeJournalExecution = async (
  store: AgentRunStore,
  claim: AgentToolCallJournalEntry,
  result: { status: "completed"; output: AgentToolCallJournalEntry["output"] } | { status: "failed"; error: { message: string } }
): Promise<void> => {
  await store.completeToolExecution!(
    {
      ...claim,
      status: result.status,
      ...(result.status === "completed" ? { output: result.output } : { error: result.error }),
      completedAt: Date.now(),
      updatedAt: Date.now()
    },
    { expectedRevision: claim.revision }
  );
};

/** The persisted completion when the store confirms that only its acknowledgement failed. */
export const loadCompletedJournalExecution = async (
  store: AgentRunStore,
  claim: AgentToolCallJournalEntry
): Promise<AgentToolCallJournalEntry | undefined> => {
  try {
    const entry = await store.loadToolExecution?.(claim.runId, claim.toolCallId, claim.scope);
    return entry?.status === "completed" && entry.idempotencyKey === claim.idempotencyKey ? entry : undefined;
  } catch {
    return undefined;
  }
};

/** True only when the store confirms that a completion whose acknowledgement failed was persisted. */
export const isJournalExecutionCompleted = async (
  store: AgentRunStore,
  claim: AgentToolCallJournalEntry
): Promise<boolean> => (await loadCompletedJournalExecution(store, claim)) !== undefined;
