import { ConflictError } from "../errors.js";
import { serializeJsonValue } from "../messages.js";
import { hasExternalEffects, isUnknownToolExecution, unknownToolExecution } from "../tool-execution-outcome.js";
import type { AgentRunStore, AgentToolCallJournalEntry, AgentToolExecutionClaimResult, JsonValue, ToolDefinition } from "../types.js";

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

export const canonicalJson = (value: JsonValue | undefined): string => {
  if (value === undefined) return "undefined";
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key]!)}`)
    .join(",")}}`;
};

export const hasToolJournal = (store: AgentRunStore | undefined): store is AgentRunStore =>
  Boolean(store?.claimToolExecution && store.loadToolExecution && store.completeToolExecution);

/** Bounds a store operation. It must throw before starting the operation when the caller already gave up. */
type AwaitStore = <T>(operation: () => T | Promise<T>) => Promise<T>;
const awaitStore: AwaitStore = async (operation) => operation();

export interface ToolJournalClaim {
  store: AgentRunStore;
  entry: Pick<AgentToolCallJournalEntry, "runId" | "scope" | "toolCallId" | "providerToolCallId" | "toolName" | "idempotencyKey"> & { input: JsonValue };
  /** Rejects an existing entry when the caller derives ids without hashing the payload. */
  verifyExisting?: (entry: AgentToolCallJournalEntry) => void;
  awaitStore?: AwaitStore;
}

export interface AgentToolExecution {
  tool: ToolDefinition;
  execute: () => unknown;
  abortSignal?: AbortSignal;
  /** Without a journal, only tools with external effects can end indeterminate. */
  journal?: ToolJournalClaim;
  /** True when a remote call was sent, so an interruption leaves its outcome unknown. */
  dispatched?: () => boolean;
  /** Interruptions that stop the caller and leave the journal entry open for every tool. */
  isInterruption?: (error: Error) => boolean;
  /** False when `execute` gave up before invoking the tool. */
  started?: () => boolean;
  /** Hands an unjournaled output to the caller, which then checks and serializes it. */
  deferSerialization?: boolean;
  /** Receives ordinary tool failures, including replayed ones, which otherwise reject. Claim errors always reject. */
  onToolFailure?: (error: Error) => void;
}

/**
 * Runs one tool call for the agent runtimes. Completed journal entries are
 * replayed, and any outcome that may hide an external effect stays unresolved.
 */
export const executeAgentTool = async (execution: AgentToolExecution): Promise<JsonValue> => {
  const { tool, journal, abortSignal } = execution;
  const wait = journal?.awaitStore ?? awaitStore;
  let claim: AgentToolCallJournalEntry | undefined;
  if (journal) {
    const { store, entry } = journal;
    const candidate: AgentToolCallJournalEntry = { ...entry, status: "pending", revision: 0, updatedAt: Date.now() };
    const decision = interpretJournalClaim(await wait(() => store.claimToolExecution!(candidate)));
    if (decision.kind !== "claimed") {
      journal.verifyExisting?.(decision.entry);
      if (decision.kind === "completed") return decision.entry.output ?? null;
      if (decision.kind === "failed") {
        const failure = new Error(decision.entry.error?.message ?? `Tool "${entry.toolName}" previously failed.`);
        if (!execution.onToolFailure) throw failure;
        execution.onToolFailure(failure);
        return null;
      }
      throw journalIndeterminateError(entry.toolName, decision.entry.idempotencyKey);
    }
    claim = decision.entry;
  }

  const externalEffects = hasExternalEffects(tool);
  let returned = false;
  let committing = false;
  try {
    const rawOutput = await execution.execute();
    returned = true;
    if (!claim) return execution.deferSerialization ? rawOutput as JsonValue : serializeJsonValue(rawOutput);
    // Tools without a result persist `null`, the same value a replay returns.
    const output = rawOutput === undefined ? null : serializeJsonValue(rawOutput);
    if (externalEffects && abortSignal?.aborted) {
      throw unknownToolExecution(abortSignal.reason);
    }
    committing = true;
    await wait(() => completeJournalExecution(journal!.store, claim!, { status: "completed", output }));
    return output;
  } catch (error) {
    // Keep the claimed row running; only authenticated reconciliation can resolve it.
    if (isUnknownToolExecution(error)) throw error;
    // The tool already ran, so its effect must not be recorded as a failure.
    if (returned && claim) {
      const persisted = committing
        ? await wait(() => loadCompletedJournalExecution(journal!.store, claim!)).catch(() => undefined)
        : undefined;
      // Only the acknowledgement was lost; answer as a replay of this entry would.
      if (persisted && !(externalEffects && abortSignal?.aborted)) return persisted.output ?? null;
      throw unknownToolExecution(error);
    }
    if (returned && externalEffects) throw unknownToolExecution(error);
    const normalizedError = error instanceof Error ? error : new Error(String(error));
    const interrupted = execution.isInterruption?.(normalizedError) === true;
    if (interrupted && execution.started?.() === false) throw normalizedError;
    if ((externalEffects && abortSignal?.aborted) || (interrupted && (externalEffects || execution.dispatched?.()))) {
      throw unknownToolExecution(error);
    }
    if (interrupted) throw normalizedError;
    if (claim) {
      try {
        await wait(() => completeJournalExecution(journal!.store, claim!, { status: "failed", error: { message: normalizedError.message } }));
      } catch {
        // The original error is more useful; a running journal row blocks unsafe replay.
      }
    }
    if (!execution.onToolFailure) throw normalizedError;
    execution.onToolFailure(normalizedError);
    return null;
  }
};
