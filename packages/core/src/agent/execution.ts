import { isPendingParse } from "../standard-schema.js";
import { AgentCancellationError, assertAgentNotCancelled, cancellationAfterFailure } from "./cancellation-intent.js";
import { hasDisabledMemory, withoutInvocationMemory } from "./memory.js";
import { createAgentBudgetCoordinator, assertAgentTokenReservation } from "../agent-budget-coordinator.js";
import { childStateObserver, keepReasoning, keepsReasoning, failureCheckpoint, runCheckpoints, observeChildState, projectChildRun, reconcileChildRuns, upsertChildRun } from "./children.js";
import {
  createRunViewSink,
  runViewSink,
  runViewParent,
  type ObservedAgent
} from "../agent-run-view.js";
import {
  createHash
} from "node:crypto";
import {
  getAgentApprovalRequestFromPart,
  getAgentApprovalRequests
} from "../agent-approval.js";
import {
  fingerprintAgentHarness
} from "../agent-harness.js";
import {
  normalizeAgentRunState
} from "../agent-state.js";
import {
  BoundedReplayBroadcast
} from "../bounded-broadcast.js";
import {
  ConflictError,
  GuardrailTriggeredError,
  ProviderToolCallError,
  ValidationError
} from "../errors.js";
import {
  createReasoningEventFilter,
  redactReasoningOutput,
  resolveReasoningChannel,
  restoreReasoningState,
  withoutReasoningChannel,
  type ReasoningChannel
} from "../generation-redaction.js";
import {
  aggregateTokenUsage,
  generateText,
  getGenerateTextStepTiming,
  streamText
} from "../generate-text.js";
import {
  getTextFromMessages,
  isCallableToolDefinition,
  serializeJsonValue
} from "../messages.js";
import {
  evaluateAgentBudgetPreflight,
  getAgentBudgetStatus
} from "../safety-policy.js";
import {
  ToolExecutionSuspendedError
} from "../tool-execution-suspension.js";
import {
  toToolSet
} from "../tool-registry.js";
import {
  z
} from "zod";
import type {
  AgentApprovalRequest,
  AgentDefinition,
  AgentExecutionEnvironmentSession,
  AgentRunInput,
  AgentRunOutput,
  AgentRunState,
  AgentRunPolicy,
  AgentStep,
  AgentStatus,
  AgentStreamEvent,
  AgentStreamResult,
  CreateSubAgentToolOptions,
  GenerateTextOptions,
  GenerateTextOutput,
  ToolSet,
  JsonValue,
  LanguageModel,
  ModelMessage,
  SubAgentToolInput,
  SubAgentToolOutput,
  ToolDefinition
} from "../types.js";
import {
  cloneMetadata,
  cloneState,
  createFailedState,
  createTerminalState,
  joinInstructions,
  mapSteps,
  messagePrefixLength,
  normalizeApprovalStatus,
  randomId,
  resolveAgentOutputMode,
  snapshotRequest,
  snapshotResponse,
  toOutput
} from "./common.js";
import {
  AgentPolicyTimeoutError,
  acquireAgentExecutionLease,
  assertAgentLeaseSupport,
  supportsAgentLeases,
  createAgentAbortContext,
  resolveRunPolicy,
  withAgentPolicyTimeout
} from "./lifecycle.js";
import {
  claimAgentExecution,
  finalizeState,
  persistFailureState,
  persistState
} from "./state.js";
import {
  resolveContext,
  resolveAgentStepCeiling,
  initializePendingMemory
} from "./context.js";
import {
  emitApprovalTelemetry,
  emitFinalizedStepTelemetry,
  emitInvocationFinishTelemetry,
  emitInvocationStartTelemetry,
  emitRunFinishTelemetry,
  emitRunStartTelemetry,
  emitTelemetryEvent,
  emitToolApprovalTelemetry,
  withAgentTelemetryRunContext
} from "./telemetry.js";
import {
  applyGuardrailFailure,
  runGuardrails
} from "./guardrails.js";
import {
  acquireExecutionEnvironment,
  durableToolCallId,
  wrapToolWithExecutionEnvironment,
  wrapToolWithJournal
} from "./tool-execution.js";
import {
  compactAgentMessages
} from "./compaction.js";

/** Complete receipts may settle a failed call; an uncertain prefix never frees
 * its allocation. Settlement errors cannot replace the original provider failure. */
const settleFailedProviderRequest = async (policy: AgentRunPolicy | undefined, state: AgentRunState, error: unknown) => {
  if (error instanceof ProviderToolCallError && error.providerRequestCount !== undefined && policy?.budgetCoordinator) {
    try { await policy.budgetCoordinator.settle(`model:${state.runId}:${state.currentStep + 1}`, error.usage); }
    catch { /* The coordinator retains unknown or exceeded allocations. */ }
  }
};

/** Cancellation does not erase a dispatched request's accounting receipt. Use
 * the worker checkpoint, so cancellation-only CAS retries retain their proof;
 * competing durable writes are never rebased over or silently reported saved. */
const persistCancelledProviderReceipt = async <TModel extends LanguageModel>(
  agent: AgentDefinition<TModel>, state: AgentRunState, cancelled: AgentRunState,
  error: unknown, policy?: AgentRunPolicy
): Promise<AgentRunState> => {
  if (!(error instanceof ProviderToolCallError) || error.providerRequestCount === undefined) return cancelled;
  const checkpoint = runCheckpoints.get(state) ?? state;
  await settleFailedProviderRequest(policy, checkpoint, error);
  const receipt = { ...createFailedState(checkpoint, error), status: cancelled.status,
    cancelledAt: cancelled.cancelledAt, cancellationReason: cancelled.cancellationReason,
    cancellationCascade: cancelled.cancellationCascade };
  try { await persistState(agent, receipt, policy, state); }
  catch { throw error; } // Preserve the confirmed/uncertain receipt for the caller.
  return receipt;
};

const subAgentToolInputSchema = z.object({
  prompt: z.string().min(1),
  system: z.string().optional()
});

const defaultSubAgentToolName = (agent: AgentDefinition): string => {
  const id = agent.id ?? `${agent.model.provider}_${agent.model.modelId}`;
  const normalized = id.replace(/[^A-Za-z0-9_]+/g, "_");
  let start = 0;
  let end = normalized.length;
  // Scan the edges once to avoid regex backtracking on long underscore runs.
  while (start < end && normalized[start] === "_") start++;
  while (end > start && normalized[end - 1] === "_") end--;
  return `subagent_${normalized.slice(start, end) || "agent"}`;
};

export const createSubAgentTool = <TModel extends LanguageModel>(
  options: CreateSubAgentToolOptions<TModel>
): ToolDefinition<typeof subAgentToolInputSchema, SubAgentToolOutput> => {
  const runtimeState = (
    options as CreateSubAgentToolOptions<TModel> & { runtimeState?: AgentRunState }
  ).runtimeState;
  const parentPolicy = (options as CreateSubAgentToolOptions<TModel> & { parentPolicy?: AgentRunPolicy }).parentPolicy;
  const toolName = options.toolName ?? options.name ?? defaultSubAgentToolName(options.agent);
  const metadata: Record<string, JsonValue> = {
    type: "subagent"
  };
  if (options.agent.id) {
    metadata.childAgentId = options.agent.id;
  }
  if (options.parentRunId) {
    metadata.parentRunId = options.parentRunId;
  }
  if (options.parentAgentId) {
    metadata.parentAgentId = options.parentAgentId;
  }

  return {
    name: toolName,
    description:
      options.description ??
      `Delegate the task to ${options.agent.id ? `subagent "${options.agent.id}"` : "a subagent"} and return its result.`,
    schema: subAgentToolInputSchema,
    requiresApproval: options.requiresApproval,
    metadata: cloneMetadata(metadata, options.metadata),
    execute: async (input: SubAgentToolInput, executionContext) => {
      const coordinator = parentPolicy?.budgetCoordinator;
      const toolCallId = executionContext?.toolCall.id;
      const checkpoint = runtimeState?.childRuns?.find(
        (childRun) => childRun.toolCallId === toolCallId && childRun.resumeState
      );
      const previousChildUsage = checkpoint?.resumeState ? getAgentBudgetStatus(checkpoint.resumeState, {}).consumption : undefined;
      const childBudgetId = `child:${options.parentRunId}:${executionContext?.step}:${executionContext?.toolCall.id}`;
      const allocationId = `${childBudgetId}:${runtimeState?.revision ?? 0}`;
      let childPolicy = options.agent.policy;
      if (coordinator) {
        const limits = childPolicy?.budget;
        const allocation = { inputTokens: limits?.maxInputTokens!, outputTokens: limits?.maxOutputTokens!, totalTokens: limits?.maxTotalTokens! };
        assertAgentTokenReservation(allocation);
        if (!options.agent.store) throw new ValidationError("Shared child budgets require a durable run store.");
        const modelReservation = childPolicy?.modelReservation ?? parentPolicy?.modelReservation;
        if (!modelReservation) throw new ValidationError("Shared child budgets require modelReservation.");
        assertAgentTokenReservation(modelReservation);
        // Earlier approval segments have already settled their confirmed usage
        // in the root pool. Reserve only this child's remaining lifetime allowance;
        // its persistent subpool retains the original identity and full limits.
        // These are independent ceilings: provider total usage may exceed the
        // input/output sum, leaving a tighter total ceiling after subtraction.
        const remainingAllocation = {
          inputTokens: Math.max(0, allocation.inputTokens - (previousChildUsage?.inputTokens ?? 0)),
          outputTokens: Math.max(0, allocation.outputTokens - (previousChildUsage?.outputTokens ?? 0)),
          totalTokens: Math.max(0, allocation.totalTokens - (previousChildUsage?.totalTokens ?? 0))
        };
        await coordinator.reserve(allocationId, remainingAllocation);
        childPolicy = { ...childPolicy, modelReservation, budgetCoordinator: createAgentBudgetCoordinator({
          store: options.agent.store, scope: options.scope, budgetId: `${coordinator.id}:${childBudgetId}`, limits: allocation
        }) };
      }
      await options.onStart?.({
        toolName,
        childAgentId: options.agent.id,
        parentRunId: options.parentRunId
      });
      const childMetadata: Record<string, JsonValue> = {
        subagentToolName: toolName
      };
      if (options.parentRunId) {
        childMetadata.parentRunId = options.parentRunId;
      }
      if (options.parentAgentId) {
        childMetadata.parentAgentId = options.parentAgentId;
      }
      if (toolCallId) childMetadata.subagentToolCallId = toolCallId;
      const childIdempotencyKey =
        options.parentRunId &&
        toolCallId &&
        executionContext &&
        options.agent.store?.claimIdempotencyKey
          ? `subagent:${durableToolCallId(
              options.parentRunId,
              executionContext.step,
              toolCallId,
              toolName,
              serializeJsonValue(input)
            )}`
          : undefined;

      const childApprovalResponses = checkpoint
        ? (runtimeState?.approvalHistory ?? [])
            .filter(
              (resolution) =>
                resolution.kind === "subagent" &&
                resolution.toolCallId === toolCallId &&
                resolution.childRunId === checkpoint.runId &&
                resolution.childApprovalRequestId &&
                checkpoint.resumeState!.pendingApprovals.some(approval =>
                  approval.id === resolution.childApprovalRequestId && approval.provider === resolution.provider
                )
            )
            .map((resolution) => ({
              provider: resolution.provider,
              approvalRequestId: resolution.childApprovalRequestId!,
              approve: resolution.approve,
              reason: resolution.reason
            }))
        : [];

      const settleChild = async (childState: AgentRunState | undefined) => {
        if (!coordinator) return;
        const status = childState ? getAgentBudgetStatus(childState, {}) : undefined;
        await coordinator.settle(allocationId, status && !status.unknownUsageRunIds.length ? {
          inputTokens: status.consumption.inputTokens - (previousChildUsage?.inputTokens ?? 0),
          outputTokens: status.consumption.outputTokens - (previousChildUsage?.outputTokens ?? 0),
          totalTokens: status.consumption.totalTokens - (previousChildUsage?.totalTokens ?? 0)
        } : undefined);
      };
      let latestState: AgentRunState | undefined;
      const observedAgent = {
        ...options.agent,
        policy: childPolicy,
        [keepReasoning]: true,
        [childStateObserver]: (childState: AgentRunState) => {
          latestState = childState;
          if (runtimeState) upsertChildRun(runtimeState, projectChildRun(childState));
        }
      };
      let output: AgentRunOutput;
      try {
        output = checkpoint?.resumeState
        ? await resumeAgent(observedAgent, {
            state: checkpoint.resumeState,
            approvals: childApprovalResponses,
            scope: options.scope,
            context: executionContext?.context,
            abortSignal: executionContext?.abortSignal,
            maxSteps: options.maxSteps
          })
        : await runAgent(observedAgent, {
            prompt: input.prompt,
            system: joinInstructions(options.system, input.system),
            parentRunId: options.parentRunId,
            idempotencyKey: childIdempotencyKey,
            scope: options.scope,
            context: executionContext?.context,
            abortSignal: executionContext?.abortSignal,
            maxSteps: options.maxSteps,
            metadata: cloneMetadata(options.metadata, childMetadata)
          });
      } catch (error) {
        try { await settleChild(undefined); } catch { /* Unknown allocations remain reserved; preserve original failure. */ }
        if (latestState) {
          if (latestState.status === "running") {
            latestState = createFailedState(latestState, error);
            try { await persistState(observedAgent, latestState); } catch { /* preserve primary error */ }
          }
          // Terminal notification must never replace the original execution error.
          try { await options.onFinish?.(projectChildRun(latestState)); } catch { /* preserve primary error */ }
        }
        throw error;
      }
      await settleChild(output.state);
      const childRun = projectChildRun(output.state);
      childRun.toolName = toolName;
      childRun.toolCallId = toolCallId;
      await options.onFinish?.(childRun);
      if (childRun.resumeState) {
        const approvals = childRun.resumeState.pendingApprovals.map((approval) => {
          const id = `subapproval_${createHash("sha256")
            .update(
              `${options.parentRunId ?? ""}\0${toolCallId ?? ""}\0${childRun.runId}\0${approval.id}`
            )
            .digest("hex")}`;
          return {
            kind: "subagent",
            provider: approval.provider,
            id,
            name: approval.name,
            arguments: approval.arguments,
            serverLabel: approval.serverLabel,
            toolCallId,
            step: executionContext?.step,
            childRunId: childRun.runId,
            childAgentId: childRun.agentId,
            childApprovalRequestId: approval.id,
            rawData: {
              type: "subagent_approval_request",
              childRunId: childRun.runId,
              childAgentId: childRun.agentId ?? null,
              childApprovalRequestId: approval.id,
              approval: approval.rawData
            }
          } satisfies AgentApprovalRequest;
        });
        throw new ToolExecutionSuspendedError(approvals);
      }
      return serializeJsonValue(childRun) as SubAgentToolOutput;
    }
  };
};

const createGenerateOptions = <
  TModel extends LanguageModel,
  TContext,
  TOutput,
  TContextInput
>(
  agent: AgentDefinition<TModel, TContext, TOutput, TContextInput>,
  state: AgentRunState,
  input: AgentRunInput<TModel, TContext, NoInfer<TContextInput>>,
  messages: ModelMessage[],
  maxSteps: number | "unlimited",
  context: TContext | undefined,
  executionEnvironmentSession: AgentExecutionEnvironmentSession<TContext> | undefined,
  abortSignal: AbortSignal | undefined = input.abortSignal,
  publish?: AgentStreamSink["publish"]
): GenerateTextOptions<TModel, TContext> => {
  const tools = { ...(toToolSet(input.tools ?? agent.tools) ?? {}) };
  state.childRuns ??= [];
  for (const subagent of agent.subagents ?? []) {
    const subagentTool = createSubAgentTool({
      ...subagent,
      agent: {
        ...subagent.agent,
        ...((agent as ObservedAgent)[runViewSink] ? { [runViewSink]: (agent as ObservedAgent)[runViewSink], [runViewParent]: state.runId } : {}),
        store: subagent.agent.store ?? agent.store,
        memory: subagent.agent.memory ?? agent.memory,
        executionEnvironment:
          subagent.agent.executionEnvironment ??
          input.executionEnvironment ??
          agent.executionEnvironment,
        egressPolicy: subagent.agent.egressPolicy ?? (input.egressPolicy !== undefined ? input.egressPolicy : agent.egressPolicy),
        egress: subagent.agent.egress ?? (input.egress !== undefined ? input.egress : agent.egress),
        redaction: subagent.agent.redaction !== undefined
          ? subagent.agent.redaction
          : input.redaction !== undefined ? input.redaction : agent.redaction,
        compaction: subagent.agent.compaction ?? (
          input.compaction === false
            ? undefined
            : input.compaction ?? agent.compaction
        )
      },
      parentRunId: state.runId,
      parentAgentId: state.agentId,
      scope: state.scope,
      runtimeState: state,
      parentPolicy: resolveRunPolicy(agent, input),
      onStart: async ({ toolName, childAgentId }) => {
        await emitTelemetryEvent(agent, {
          type: "subagent-start",
          runId: state.runId,
          agentId: state.agentId,
          childAgentId,
          toolName
        });
      },
      onFinish: async (childRun) => {
        upsertChildRun(state, childRun);
        await emitTelemetryEvent(agent, {
          type: "subagent-finish",
          runId: state.runId,
          agentId: state.agentId,
          childRun
        });
      }
    } as CreateSubAgentToolOptions & { runtimeState: AgentRunState });
    if (tools[subagentTool.name]) {
      throw new ValidationError(`Subagent tool "${subagentTool.name}" conflicts with an existing tool.`);
    }
    tools[subagentTool.name] = subagentTool;
  }
  // A step can replace the tool collection or return previously prepared tools.
  // Cache by definition for this invocation only, including the wrapped identity.
  const preparedTools = new WeakMap<ToolDefinition, ToolDefinition>();
  const prepareTools = (set: ToolSet): ToolSet => {
    for (const [name, tool] of Object.entries(set)) {
      if (!isCallableToolDefinition(tool)) continue;
      let wrapped = preparedTools.get(tool);
      if (!wrapped) {
        const environmentTool = executionEnvironmentSession
          ? wrapToolWithExecutionEnvironment(tool, executionEnvironmentSession)
          : tool;
        wrapped = tool.metadata?.type === "subagent"
          ? environmentTool
          : wrapToolWithJournal(agent, state, environmentTool);
        preparedTools.set(tool, wrapped);
        preparedTools.set(wrapped, wrapped);
      }
      set[name] = wrapped;
    }
    return set;
  };
  const finalTools = Object.keys(tools).length ? prepareTools(tools) : undefined;
  const budget = input.policy?.budget ?? agent.policy?.budget;
  const runPolicy = resolveRunPolicy(agent, input) ?? {};
  const coordinator = runPolicy.budgetCoordinator;
  if (coordinator) {
    if (!runPolicy.modelReservation) throw new ValidationError("budgetCoordinator requires an explicit modelReservation.");
    assertAgentTokenReservation(runPolicy.modelReservation);
    state.budgetCoordinatorId = coordinator.id;
  }
  let primaryReservationId: string | undefined;
  const compaction = input.compaction === false
    ? undefined
    : input.compaction ?? agent.compaction;
  if (compaction?.auxiliary) state.compactionRouteFingerprint = fingerprintAgentHarness(compaction.auxiliary);
  let checkpointState = cloneState(state);
  let liveUsage = state.usage;
  const liveToolResults = [...state.toolResults];
  let reservedToolCalls = 0;
  const requestedMaxTokens = input.maxTokens ?? agent.maxTokens;
  const budgetStatus = budget ? getAgentBudgetStatus(state, budget) : undefined;
  const tokenCeilings = [
    requestedMaxTokens,
    budgetStatus?.remaining.outputTokens,
    budgetStatus?.remaining.totalTokens
  ].filter((value): value is number => value !== undefined);
  const maxTokens = tokenCeilings.length ? Math.min(...tokenCeilings) : undefined;
  const requestedToolExecution = input.toolExecution ?? agent.toolExecution;
  if (compaction?.auxiliary && agent.subagents?.length && requestedToolExecution?.parallel && !coordinator) {
    throw new ValidationError("Paid compaction with parallel subagents requires a shared atomic budget coordinator; use serial subagent execution.");
  }
  const toolExecution = agent.subagents?.length && !(requestedToolExecution?.parallel && requestedToolExecution.independentOnly)
    ? {
        ...requestedToolExecution,
        parallel: false,
        maxConcurrency: 1
      }
    : requestedToolExecution;

  return {
    model: agent.model,
    messages,
    tools: finalTools,
    toolChoice: input.toolChoice,
    toolExecution,
    toolApprovalPolicy: input.toolApprovalPolicy ?? agent.toolApprovalPolicy,
    toolApprovalSigner: agent.toolApprovalSigner,
    toolApprovalResolutions: state.approvalHistory,
    toolContext: {
      context,
      runId: state.runId,
      agentId: state.agentId,
      agentName: agent.name,
      scope: state.scope,
      metadata: state.metadata,
      executionEnvironment: executionEnvironmentSession
    },
    onToolApprovalDecision: async (event) => {
      await emitToolApprovalTelemetry(agent, state, event);
    },
    prepareModelMessages: compaction
      ? async ({ messages: activeMessages, step }) => {
          let attempt: NonNullable<AgentRunState["compactionAttempts"]>[number] | undefined;
          const saveAttempt = async () => {
            state.compactionAttempts = structuredClone(checkpointState.compactionAttempts);
            runCheckpoints.set(state, checkpointState);
            await persistState(agent, checkpointState, runPolicy, state);
            state.revision = checkpointState.revision;
          };
          const compacted = await compactAgentMessages(
            compaction,
            checkpointState,
            activeMessages,
            step,
            context,
            abortSignal,
            {
              before: async (id, sourceDigest) => {
                const route = compaction.auxiliary;
                if (!route) return;
                if (!agent.store) throw new ValidationError("Paid auxiliary compaction requires an AgentRunStore for durable reservations.");
                if (!route.provider || !route.modelId || !route.fingerprint ||
                    Object.values(route.reservation).some(value => !Number.isSafeInteger(value) || value < 0) ||
                    !Number.isSafeInteger(route.reservation.inputTokens) ||
                    !Number.isSafeInteger(route.reservation.outputTokens) ||
                    !Number.isSafeInteger(route.reservation.totalTokens) ||
                    route.reservation.totalTokens < route.reservation.inputTokens + route.reservation.outputTokens) {
                  throw new ValidationError("Auxiliary compaction requires an explicit route and a complete conservative token reservation.");
                }
                if (route.pricing && (!route.pricing.currency || !route.priceRevision ||
                  !Number.isFinite(route.pricing.inputCostPer1kTokens) || route.pricing.inputCostPer1kTokens < 0 ||
                  !Number.isFinite(route.pricing.outputCostPer1kTokens) || route.pricing.outputCostPer1kTokens < 0)) {
                  throw new ValidationError("Auxiliary pricing requires finite rates, currency and priceRevision.");
                }
                if (checkpointState.compactionAttempts?.some(entry => entry.id === id || entry.status !== "confirmed")) {
                  throw new ValidationError("Auxiliary compaction already attempted; automatic paid retries are unsafe.");
                }
                if (budget) {
                  const status = getAgentBudgetStatus({ ...state, usage: liveUsage, toolResults: liveToolResults }, budget);
                  for (const dimension of ["inputTokens", "outputTokens", "totalTokens"] as const) {
                    const available = status.remaining[dimension];
                    if (available !== undefined && route.reservation[dimension] > available) {
                      throw new ValidationError(`Auxiliary compaction reservation exceeds remaining ${dimension} budget.`);
                    }
                  }
                }
                abortSignal?.throwIfAborted();
                await coordinator?.reserve(id, route.reservation);
                attempt = { id, beforeStep: step, sourceDigest, route: structuredClone(route), status: "in-flight", createdAt: Date.now() };
                checkpointState.compactionAttempts = [...(checkpointState.compactionAttempts ?? []), attempt];
                try {
                  await saveAttempt();
                } catch (error) {
                  // The compactor is called only after this hook returns. Even a
                  // store that committed before throwing cannot have dispatched it.
                  // Keep the operation ID spent, but return its unused allocation.
                  const noDispatchUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
                  attempt.status = "confirmed";
                  attempt.usage = noDispatchUsage;
                  state.compactionAttempts = structuredClone(checkpointState.compactionAttempts);
                  try { await coordinator?.settle(id, noDispatchUsage); } catch { /* Retain allocation if cleanup fails; preserve checkpoint error. */ }
                  throw error;
                }
              },
              returned: async result => {
                if (attempt) {
                  const complete = result.usage && [result.usage.inputTokens, result.usage.outputTokens, result.usage.totalTokens]
                    .every(value => typeof value === "number" && Number.isSafeInteger(value) && value >= 0) &&
                    result.usage.totalTokens! >= result.usage.inputTokens! + result.usage.outputTokens!;
                  attempt.status = complete ? "confirmed" : "unknown";
                  attempt.usage = complete ? result.usage : undefined;
                  if (complete && attempt.route.pricing) {
                    const pricing = attempt.route.pricing;
                    const amount = ((result.usage!.inputTokens! * pricing.inputCostPer1kTokens) + (result.usage!.outputTokens! * pricing.outputCostPer1kTokens)) / 1000;
                    if (Number.isFinite(amount)) attempt.estimatedCost = { amount, currency: pricing.currency };
                  }
                }
                // A provider receipt is independent of accepting or saving its summary.
                const confirmedUsage = attempt ? attempt.usage : result.usage;
                checkpointState.usage = aggregateTokenUsage([checkpointState.usage, confirmedUsage]);
                state.usage = aggregateTokenUsage([state.usage, confirmedUsage]);
                liveUsage = aggregateTokenUsage([liveUsage, confirmedUsage]);
                await saveAttempt();
                if (attempt) await coordinator?.settle(attempt.id, attempt.usage);
                if (attempt?.status === "unknown") throw new ValidationError("Auxiliary compaction returned unknown token consumption; reconcile before continuing.");
                if (attempt && ["inputTokens", "outputTokens", "totalTokens"].some(key => {
                  const dimension = key as "inputTokens" | "outputTokens" | "totalTokens";
                  return (attempt!.usage?.[dimension] ?? 0) > attempt!.route.reservation[dimension];
                })) throw new ValidationError("Auxiliary compaction exceeded its reservation; confirmed usage has been recorded.");
              },
              failed: async () => {
                if (attempt) {
                  attempt.status = "unknown";
                  await saveAttempt();
                  await coordinator?.settle(attempt.id);
                }
              }
            }
          );
          if (!compacted) {
            return undefined;
          }
          checkpointState = {
            ...checkpointState,
            messages: compacted.messages,
            compactions: [
              ...(checkpointState.compactions ?? []).filter(
                (existing) => existing.id !== compacted.record.id
              ),
              compacted.record
            ],
            updatedAt: Date.now()
          };
          state.messages = compacted.messages;
          state.compactions = checkpointState.compactions;
          await persistState(agent, checkpointState, runPolicy, state);
          state.revision = checkpointState.revision;
          await publish?.({ type: "agent-compaction", compaction: compacted.record });
          return compacted.messages;
        }
      : undefined,
    onBeforeModelStep: async ({ step, request }) => {
      await assertAgentNotCancelled(agent.store, state);
      // Internal requests need independent input reservations. Until the adapter
      // exposes that lifecycle, a bounded agent step admits one dispatch only.
      if (budget || coordinator) request.maxProviderRequests = 1;
      if (budget) {
        const remaining = getAgentBudgetStatus({ ...state, usage: liveUsage, toolResults: liveToolResults }, budget).remaining;
        const ceilings = [requestedMaxTokens, remaining.outputTokens, remaining.totalTokens].filter((value): value is number => value !== undefined);
        if (ceilings.length) request.maxTokens = Math.min(...ceilings);
        const trigger = evaluateAgentBudgetPreflight({ ...state, usage: liveUsage, toolResults: liveToolResults }, budget, {
          operation: "model",
          requiredSteps: Math.max(1, step - state.currentStep),
          requestedOutputTokens: request.maxTokens
        });
        if (trigger) {
          throw new GuardrailTriggeredError("input", trigger.reason ?? "Agent model budget preflight failed.", {
            metadata: trigger.metadata
          });
        }
      }

      await publish?.({ type: "agent-step-start", stepIndex: step });
      if (coordinator) {
        primaryReservationId = `model:${state.runId}:${step}`;
        await coordinator.reserve(primaryReservationId, runPolicy.modelReservation!);
        request.maxTokens = Math.min(request.maxTokens ?? Number.POSITIVE_INFINITY, runPolicy.modelReservation!.outputTokens);
      }
      await emitTelemetryEvent(agent, {
        type: "step-start",
        runId: state.runId,
        agentId: state.agentId,
        agentName: agent.name,
        stepIndex: step,
        startedAt: Date.now()
      });
    },
    onModelStep: async ({ request, response, step, toolCalls, approvalRequests, failedToolResults }) => {
      liveUsage = aggregateTokenUsage([liveUsage, response.usage]);
      const responseSnapshot = snapshotResponse(response);
      const approvals = [
        ...approvalRequests,
        ...getAgentApprovalRequests(responseSnapshot.messages)
      ];
      const crossedCompactionBoundary = checkpointState.compactions?.some(
        (record) =>
          record.beforeStep === step &&
          record.resultDigest === fingerprintAgentHarness(request.messages)
      );
      const requestOffset = crossedCompactionBoundary
        ? 0
        : messagePrefixLength(checkpointState.messages, request.messages);
      const timing = getGenerateTextStepTiming(request);
      if (timing) {
        state.provider = timing.provider;
        state.modelId = timing.modelId;
      }
      const finishedAt = timing?.finishedAt ?? Date.now();
      const checkpointStep = {
        index: step,
        status: failedToolResults ? "failed" : approvals.length ? "waiting_approval" : "completed",
        startedAt: timing?.startedAt ?? finishedAt,
        finishedAt,
        request: snapshotRequest(request, requestOffset, request.messages.slice(requestOffset)),
        response: responseSnapshot,
        toolResults: failedToolResults ?? []
      } satisfies AgentStep;
      checkpointState = {
        ...checkpointState,
        provider: state.provider,
        modelId: state.modelId,
        status: approvals.length ? "waiting_approval" : "running",
        pendingOutputFromStep: !approvals.length && !toolCalls.length ? state.currentStep + 1 : undefined,
        messages: [...request.messages, ...responseSnapshot.messages,
          ...(failedToolResults ?? []).map(toolResult => ({ role: "tool" as const, parts: [{ type: "tool-result" as const, toolResult }] }))],
        toolResults: [...checkpointState.toolResults, ...(failedToolResults ?? [])],
        steps: [...checkpointState.steps.filter((existing) => existing.index !== step), checkpointStep],
        currentStep: step,
        outputText: toolCalls.length || approvals.length ? response.text ?? checkpointState.outputText : "",
        finishReason: response.finishReason,
        providerFinishReason: response.providerFinishReason,
        usage: aggregateTokenUsage([checkpointState.usage, response.usage]),
        pendingApprovals: approvals,
        error: undefined,
        updatedAt: Date.now()
      };
      runCheckpoints.set(state, checkpointState);
      observeChildState(agent, checkpointState);
      if (coordinator && primaryReservationId) await coordinator.settle(primaryReservationId, response.usage);
      if (agent.store) {
        await persistState(agent, checkpointState, runPolicy, state);
        state.revision = checkpointState.revision;
        await assertAgentNotCancelled(agent.store, checkpointState);
      }
      if (failedToolResults) Object.assign(state, checkpointState);
    },
    onToolExecutionComplete: async ({ step, toolResults }) => {
      liveToolResults.push(...toolResults);
      const lastStep = checkpointState.steps.at(-1);
      if (lastStep) {
        lastStep.toolResults = [...lastStep.toolResults, ...toolResults];
        if (step === state.currentStep && step > 0) {
          // Recovered receipts belong to the suspended step, before any new
          // provider calls. A second suspension can still leave a partial batch.
          const ids = new Set(lastStep.toolResults.map(result => result.toolCallId));
          if (lastStep.response?.messages.every(message => message.parts.every(part =>
            part.type !== "tool-call" || ids.has(part.toolCall.id)))) lastStep.status = "completed";
          state.steps[step - 1] = lastStep;
          state.toolResults.push(...toolResults);
        }
      }
      checkpointState = {
        ...checkpointState,
        status: "running",
        messages: [
          ...checkpointState.messages,
          ...toolResults.map((toolResult) => ({
            role: "tool" as const,
            parts: [{ type: "tool-result" as const, toolResult }]
          }))
        ],
        toolResults: [...checkpointState.toolResults, ...toolResults],
        updatedAt: Date.now()
      };
      runCheckpoints.set(state, checkpointState);
      observeChildState(agent, checkpointState);
      if (agent.store) {
        await persistState(agent, checkpointState, runPolicy, state);
        state.revision = checkpointState.revision;
      }
    },
    stepOffset: state.currentStep,
    onBeforeToolExecution: async ({ step, toolCalls }) => {
      await assertAgentNotCancelled(agent.store, checkpointState);
      if (budget) {
        // Already checkpointed calls count towards consumption on resume.
        const recorded = step === state.currentStep ? state.steps.at(-1)?.response?.messages : undefined;
        const existing = new Set(recorded?.flatMap(message => message.parts.flatMap(part =>
          part.type === "tool-call" ? [part.toolCall.id] : [])));
        reservedToolCalls += toolCalls.filter(call => !existing.has(call.id)).length;
        const trigger = evaluateAgentBudgetPreflight({ ...state, usage: liveUsage, toolResults: liveToolResults }, budget, {
          operation: "tool",
          requiredToolCalls: reservedToolCalls
        });
        if (trigger) {
          throw new GuardrailTriggeredError("input", trigger.reason ?? "Agent tool budget preflight failed.", {
            metadata: trigger.metadata
          });
        }
      }

      for (const toolCall of toolCalls) {
        await emitTelemetryEvent(agent, {
          type: "tool-start",
          runId: state.runId,
          agentId: state.agentId,
          agentName: agent.name,
          stepIndex: step,
          toolCall,
          startedAt: Date.now()
        });
      }
    },
    maxSteps,
    streamBuffer: input.streamBuffer ?? agent.streamBuffer,
    temperature: input.temperature ?? agent.temperature,
    topP: input.topP,
    seed: input.seed,
    stopSequences: input.stopSequences,
    stopWhen: input.stopWhen,
    prepareStep: input.prepareStep ? async info => {
      const prepared = await input.prepareStep!(info);
      const replacements = toToolSet(prepared?.tools);
      return replacements ? { ...prepared, tools: prepareTools(replacements) } : prepared;
    } : undefined,
    activeTools: input.activeTools,
    maxTokens,
    reasoning: input.reasoning ?? agent.reasoning,
    structuredOutput:
      agent.outputSchema && resolveAgentOutputMode(agent, input.providerOptions) === "native"
        ? {
            schema: agent.outputSchema,
            mode: "native",
            name: agent.outputName,
            description: agent.outputDescription
          }
        : undefined,
    providerOptions: input.providerOptions ?? agent.providerOptions,
    egressPolicy: input.egressPolicy !== undefined ? input.egressPolicy : agent.egressPolicy,
    egress: input.egress !== undefined ? input.egress : agent.egress,
    // Durable state keeps reasoning for resume. Public entry points redact their copy.
    redaction: withoutReasoningChannel(input.redaction !== undefined ? input.redaction : agent.redaction),
    abortSignal,
    timeoutMs: input.timeoutMs,
    maxRetries: input.maxRetries,
    retryBackoffMs: input.retryBackoffMs
  };
};

interface AgentStreamSink {
  publish(event: AgentStreamEvent, terminal?: boolean): Promise<void>;
  text(source: AsyncIterable<string>): void;
  approvalEmitted: boolean;
}

const generateAgentResponse = async <TModel extends LanguageModel, TContext>(
  agent: AgentDefinition<TModel>,
  state: AgentRunState,
  options: GenerateTextOptions<TModel, TContext>,
  stream?: AgentStreamSink
): Promise<GenerateTextOutput> => {
  if (!stream) return generateText(options);
  const streamResult = streamText(options);
  stream.text(streamResult.textStream);
  for await (const event of streamResult.eventStream) {
    await stream.publish(event);

    const approval = event.type === "tool-approval-request" ? event.approval
      : event.type === "provider-data" ? getAgentApprovalRequestFromPart(event) : undefined;
    if (approval) {
      stream.approvalEmitted = true;
      await stream.publish({ type: "agent-approval-request", approval });
      await emitTelemetryEvent(agent, {
        type: "approval-request", runId: state.runId, agentId: state.agentId, approval
      });
    }
  }
  return streamResult.collect();
};

const executeAgent = async <
  TModel extends LanguageModel,
  TContext = unknown,
  TOutput = unknown,
  TContextInput = TContext
>(
  agent: AgentDefinition<TModel, TContext, TOutput, TContextInput>,
  input: AgentRunInput<TModel, TContext, NoInfer<TContextInput>>,
  stream?: AgentStreamSink
): Promise<AgentRunOutput<TOutput>> => {
  if (input.memory === false || input.state?.memory === false || hasDisabledMemory(agent)) {
    input = { ...input, memory: false };
    agent = withoutInvocationMemory(agent);
  }
  const invocationStartedAt = Date.now();
  const telemetryRunId = input.runId ?? input.state?.runId ?? randomId("run");
  const invocationInput = input.runId || input.state
    ? input
    : { ...input, runId: telemetryRunId };
  let invocationStatus: AgentStatus = "completed";
  let invocationError: Error | undefined;
  const returnInvocationOutput = (output: AgentRunOutput<TOutput>): AgentRunOutput<TOutput> => {
    invocationStatus = output.status;
    if (output.status === "failed" || output.status === "timed_out") {
      invocationError = new Error(output.error?.message ?? `Agent invocation ${output.status}.`);
      if (output.status === "timed_out") invocationError.name = "TimeoutError";
    } else {
      invocationError = undefined;
    }
    return output;
  };
  await emitInvocationStartTelemetry(
    agent,
    telemetryRunId,
    invocationStartedAt,
    resolveAgentStepCeiling(input, agent.maxSteps)
  );

  const policy = resolveRunPolicy(agent, input);
  try {
    // Reject before resolving context so no run state or idempotency claim is written.
    assertAgentLeaseSupport(agent.store, policy);
    const context = await resolveContext(agent, invocationInput);
    if (context.state.memory === false) agent = withoutInvocationMemory(agent);
    await reconcileChildRuns(context.state, agent.store);
    observeChildState(agent, context.state);
    const currentStatus = normalizeApprovalStatus(context.state.status);
    // Only an interrupted finalization may reuse the terminal receipt.
    if (currentStatus !== "running") delete context.state.pendingOutputFromStep;
    if (!context.fresh && currentStatus === "failed" && input.idempotencyKey && childStateObserver in agent) {
      throw new Error(context.state.error?.message ?? "Subagent previously failed.");
    }

    if (
      currentStatus === "completed" ||
      currentStatus === "cancelled" ||
      currentStatus === "cancel_requested" ||
      currentStatus === "timed_out"
    ) {
      context.state.status = currentStatus;
      return returnInvocationOutput(toOutput(context.state));
    }

    if (currentStatus === "waiting_approval" && context.state.pendingApprovals.length > 0) {
      context.state.status = currentStatus;
      if (input.approvals?.length) {
        // Consume each decision atomically even while the rest of the batch waits.
        await persistState(agent, context.state, policy);
      }
      return returnInvocationOutput(toOutput(context.state));
    }

    if (!context.fresh && currentStatus === "running" && !supportsAgentLeases(agent.store)) {
      return returnInvocationOutput(toOutput(context.state));
    }

    const freshRequiresExistingClaim = context.fresh && Boolean(context.state.idempotencyKey);
    if (context.fresh && !freshRequiresExistingClaim) {
      if (!await claimAgentExecution(agent, context.state, policy)) return returnInvocationOutput(toOutput(context.state));
    }
    const executionLease = await acquireAgentExecutionLease(agent, context.state, policy);
    if (!executionLease) {
      if (input.state) {
        throw new ConflictError(`Agent run "${context.state.runId}" is already owned by another worker.`);
      }
      const activeState = await agent.store?.load(context.state.runId, context.state.scope);
      const outputState = activeState ? normalizeAgentRunState(activeState) : context.state;
      return returnInvocationOutput(toOutput(outputState));
    }
    let session: AgentExecutionEnvironmentSession<TContext> | undefined;
    let executionError: Error | undefined;
    let releaseStatus: AgentStatus = "failed";
    const finish = async (state: AgentRunState, error?: Error) => {
      releaseStatus = state.status;
      await emitRunFinishTelemetry(agent, state);
      if (error) await stream?.publish({ type: "error", error }, true);
      await stream?.publish({ type: "agent-run-finish", status: state.status, state }, true);
      return returnInvocationOutput(toOutput<TOutput>(state));
    };

    try {
      if (!context.fresh || freshRequiresExistingClaim) {
        if (!await claimAgentExecution(agent, context.state, policy)) return returnInvocationOutput(toOutput(context.state));
      }
      if (context.state.memoryInitialization === "pending") {
        const prepared = await initializePendingMemory(agent, context.state);
        context.messages = prepared.messages;
        context.memoryMessages = prepared.memoryMessages;
        if (!await claimAgentExecution(agent, context.state, policy)) return returnInvocationOutput(toOutput(context.state));
      }
      await emitRunStartTelemetry(agent, context.state, context.memoryMessages, input.approvals, invocationStartedAt);
      const pendingOutput = context.state.pendingOutputFromStep;
      if (context.remainingSteps === 0 && pendingOutput === undefined) {
        const failed = createFailedState(context.state, "Agent exhausted maxSteps before reaching a terminal response.");
        await persistState(agent, failed, policy);
        return await finish(failed);
      }

      if (pendingOutput === undefined) {
        const trigger = await runGuardrails(agent, context.state, "input", agent.inputGuardrails, () => ({
          runId: context.state.runId,
          agentId: context.state.agentId,
          context: context.context,
          state: cloneState(context.state),
          messages: context.messages,
          metadata: context.state.metadata
        }));
        if (trigger) {
          const failed = applyGuardrailFailure(context.state, "input", trigger);
          await persistState(agent, failed, policy);
          return await finish(failed, new GuardrailTriggeredError("input", failed.error!.message, { metadata: trigger.metadata }));
        }
      }

      await stream?.publish({
        type: "agent-run-start",
        currentStep: pendingOutput ?? context.state.currentStep + 1,
        maxSteps: context.state.maxSteps
      });
      for (const approval of input.approvals ?? []) {
        await stream?.publish({ type: "agent-approval-resolved", approval });
      }

      const priorResults = context.state.toolResults.length;
      let result: GenerateTextOutput;
      if (pendingOutput !== undefined) {
        // A worker exited after the terminal receipt. Reuse the paid response,
        // including at the step ceiling, without appending usage or steps again.
        result = {
          text: getTextFromMessages(context.state.steps.slice(pendingOutput - 1).flatMap(step => step.response?.messages ?? [])),
          messages: context.state.messages,
          steps: [],
          toolResults: [],
          finishReason: context.state.finishReason,
          providerFinishReason: context.state.providerFinishReason
        };
      } else {
        const abort = createAgentAbortContext(input.abortSignal, policy, executionLease.signal);
        const generate = async () => {
          const acquired = await acquireExecutionEnvironment(
            context.executionEnvironment, context.state, context.context, abort.signal
          );
          if (abort.isTimedOut()) {
            await acquired?.release?.({ status: policy?.onTimeout === "cancel-requested" ? "cancel_requested" : "timed_out" });
            throw new AgentPolicyTimeoutError(policy!.timeoutMs!);
          }
          session = acquired;
          if (session) abort.signal?.throwIfAborted();
          const options = createGenerateOptions(
            agent, context.state, input, context.messages, context.remainingSteps,
            context.context, session, abort.signal, stream?.publish
          );
          return withAgentTelemetryRunContext(agent, context.state.runId,
            () => generateAgentResponse(agent, context.state, options, stream));
        };
        // Observe timeout and acquisition together, even if acquire ignores abort.
        result = await withAgentPolicyTimeout(generate(), abort);
      }
      const cancelled = executionLease.cancelledState();
      if (cancelled) return await finish(cancelled);
      if (executionLease.leaseLost()) throw new ConflictError(`Agent run "${context.state.runId}" lost its worker lease.`);

      const recovered = context.state.toolResults.length - priorResults;
      const newResults = result.toolResults.slice(recovered);
      const steps = mapSteps(result.steps, context.state.currentStep, newResults);
      const finalized = finalizeState(agent, context.state, result, steps, newResults);
      const output = isPendingParse(finalized) ? await finalized : finalized;
      runCheckpoints.set(context.state, output.state);
      const trigger = await runGuardrails(agent, output.state, "output", agent.outputGuardrails, () => ({
        runId: output.state.runId,
        agentId: output.state.agentId,
        context: context.context,
        state: cloneState(output.state),
        output,
        metadata: output.state.metadata
      }));
      const finalState = trigger ? applyGuardrailFailure(output.state, "output", trigger) : output.state;
      for (const step of steps) await stream?.publish({ type: "agent-step-finish", step });
      await emitFinalizedStepTelemetry(agent, finalState, steps);
      if (!stream?.approvalEmitted) await emitApprovalTelemetry(agent, finalState, finalState.pendingApprovals);
      await persistState(agent, finalState, policy);
      await assertAgentNotCancelled(agent.store, finalState);
      return await finish(finalState, trigger
        ? new GuardrailTriggeredError("output", finalState.error!.message, { metadata: trigger.metadata })
        : undefined);
    } catch (error) {
      executionError = error instanceof Error ? error : new Error(String(error));
      const cancelled = error instanceof AgentCancellationError ? error.state
        : executionLease.cancelledState() ?? await cancellationAfterFailure(agent.store, context.state);
      if (cancelled) return await finish(await persistCancelledProviderReceipt(agent, context.state, cancelled, error, policy));
      if (executionLease.leaseLost()) throw new ConflictError(`Agent run "${context.state.runId}" lost its worker lease.`);
      const checkpoint = failureCheckpoint(context.state);
      if (error instanceof ConflictError && agent.store) {
        // Never report a stale worker as the terminal writer.
        const current = await agent.store.load(checkpoint.runId, checkpoint.scope);
        if (current && current.revision !== checkpoint.revision) throw error;
      }
      if (error instanceof AgentPolicyTimeoutError) {
        const status = policy?.onTimeout === "cancel-requested" ? "cancel_requested" : "timed_out";
        const timedOut = createTerminalState(checkpoint, status, error.message);
        await persistState(agent, timedOut, policy);
        return await finish(timedOut, error);
      }
      const failed = createFailedState(checkpoint, error);
      delete failed.pendingOutputFromStep;
      await settleFailedProviderRequest(policy, checkpoint, error);
      try {
        await persistFailureState(context.state.memoryInitialization ? { ...agent, memory: undefined } : agent, failed, policy);
      } catch { /* A stale revision cannot be used to overwrite the winning worker. */ }
      await finish(failed, executionError);
      throw error;
    } finally {
      try {
        await session?.release?.({
          status: releaseStatus,
          error: executionError ? { message: executionError.message } : undefined
        });
      } catch (cleanupError) {
        if (!executionError) throw cleanupError;
      } finally {
        try {
          await executionLease.release();
        } catch (leaseError) {
          if (!executionError) throw leaseError;
        }
      }
    }
  } catch (error) {
    invocationStatus = "failed";
    invocationError = error instanceof Error ? error : new Error(String(error));
    throw error;
  } finally {
    await emitInvocationFinishTelemetry(agent, telemetryRunId, invocationStatus, invocationError);
  }
};

const agentReasoningChannel = (
  agent: { redaction?: AgentDefinition["redaction"] },
  input: { redaction?: AgentDefinition["redaction"] }
): ReasoningChannel | undefined =>
  resolveReasoningChannel(input.redaction !== undefined ? input.redaction : agent.redaction);

const restoreStoredReasoning = async <TInput extends { state?: AgentRunState }>(
  agent: { store?: AgentDefinition["store"] },
  input: TInput,
  channel: ReasoningChannel
): Promise<TInput> => {
  if (!input.state || !agent.store) return input;
  const given = normalizeAgentRunState(input.state);
  const stored = await agent.store.load(given.runId, given.scope);
  return stored ? { ...input, state: restoreReasoningState(given, normalizeAgentRunState(stored), channel) } : input;
};

export const runAgent = async <
  TModel extends LanguageModel,
  TContext = unknown,
  TOutput = unknown,
  TContextInput = TContext
>(
  agent: AgentDefinition<TModel, TContext, TOutput, TContextInput>,
  input: AgentRunInput<TModel, TContext, NoInfer<TContextInput>> = {}
): Promise<AgentRunOutput<TOutput>> => {
  const channel = agentReasoningChannel(agent, input);
  if (!channel || keepsReasoning(agent)) return executeAgent(agent, input);
  const restored = await restoreStoredReasoning(agent, input, channel);
  return redactReasoningOutput(await executeAgent(agent, restored), channel);
};

export const streamAgent = <
  TModel extends LanguageModel,
  TContext = unknown,
  TOutput = unknown,
  TContextInput = TContext
>(
  agent: AgentDefinition<TModel, TContext, TOutput, TContextInput>,
  input: AgentRunInput<TModel, TContext, NoInfer<TContextInput>> = {}
): AgentStreamResult<TOutput> => {
  const channel = agentReasoningChannel(agent, input);
  const keepReasoning = keepsReasoning(agent);
  const reasoningFilter = channel ? createReasoningEventFilter<AgentStreamEvent>(channel) : undefined;
  const policy = resolveRunPolicy(agent, input);
  const broadcast = new BoundedReplayBroadcast<AgentStreamEvent>({
    ...(input.streamBuffer ?? agent.streamBuffer),
    maxHistory: policy?.maxStreamEvents ?? input.streamBuffer?.maxHistory ?? agent.streamBuffer?.maxHistory ?? 4096
  });
  let viewReady = false;
  const pendingViews = new Map<string, import("../types.js").AgentRunView>();
  const publish = async (event: AgentStreamEvent, terminal = false) => {
    if (reasoningFilter) {
      let events: AgentStreamEvent[];
      try {
        events = reasoningFilter.push(event);
      } catch (error) {
        // The run is already persisted. Drop held reasoning and fail the stream.
        if (event.type === "agent-run-finish") {
          broadcast.fail(error);
          return;
        }
        if (event.type !== "error") throw error;
        events = [event];
      }
      for (let index = 0; index < events.length; index += 1) {
        await broadcast.publish(events[index]!, { terminal: terminal && index === events.length - 1 });
      }
    } else {
      await broadcast.publish(event, { terminal });
    }
    if (event.type === "agent-run-finish") broadcast.close();
    if (event.type === "agent-run-start") {
      viewReady = true;
      for (const run of pendingViews.values()) await broadcast.publish({ type: "agent-run-update", run });
      pendingViews.clear();
    }
  };
  agent = { ...agent, policy: { ...agent.policy, ...input.policy },
    [runViewParent]: input.parentRunId ?? input.state?.parentRunId,
    [runViewSink]: createRunViewSink(async run => {
      if (broadcast.isClosed) return;
      if (!viewReady) { pendingViews.set(run.runId, run); return; }
      await publish({ type: "agent-run-update", run });
    })
  } as typeof agent;
  let resolveText!: (source: AsyncIterable<string>) => void;
  let rejectText!: (error: unknown) => void;
  const text = new Promise<AsyncIterable<string>>((resolve, reject) => {
    resolveText = resolve;
    rejectText = reject;
  });
  const sink = { publish, text: resolveText, approvalEmitted: false };
  const output = !channel || keepReasoning
    ? executeAgent(agent, input, sink)
    : (input.state && agent.store
        ? restoreStoredReasoning(agent, input, channel).then((restored) => executeAgent(agent, restored, sink))
        : executeAgent(agent, input, sink)
      ).then((result) => redactReasoningOutput(result, channel));
  // Event-only consumers need no collect() call to observe a failure safely.
  // Keep the original promises for late text subscribers and collect().
  void text.catch(() => undefined);
  void output.then(() => {
    resolveText((async function* () {})());
    broadcast.close();
  }, error => {
    rejectText(error);
    broadcast.fail(error);
  });
  return {
    eventStream: broadcast.stream(),
    textStream: (async function* () { yield* await text; })(),
    collect: () => output
  };
};

export const resumeAgent = async <
  TModel extends LanguageModel,
  TContext = unknown,
  TOutput = unknown,
  TContextInput = TContext
>(
  agent: AgentDefinition<TModel, TContext, TOutput, TContextInput>,
  input: AgentRunInput<TModel, TContext, NoInfer<TContextInput>> & { state: AgentRunState }
): Promise<AgentRunOutput<TOutput>> => runAgent<TModel, TContext, TOutput, TContextInput>(agent, input);
