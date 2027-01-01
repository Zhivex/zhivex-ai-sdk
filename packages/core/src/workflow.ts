import type {
  AgentSession,
  Runner,
  RunnerRunInput,
  RunnerRunOutput,
  SessionService
} from "./runner-runtime.js";
import type { AgentApprovalRequest, AgentApprovalResponse, AgentStatus, JsonValue, LanguageModel } from "./types.js";
import { ConflictError, ValidationError } from "./errors.js";
import {
  migrateWorkflowRunState,
  normalizeWorkflowRunState,
  WORKFLOW_RUN_STATE_SCHEMA_VERSION,
  type PersistedWorkflowRunState,
  type WorkflowExecutionClaim,
  type WorkflowRunState,
  type WorkflowRunStateMigrationTarget,
  type WorkflowStateService,
  type WorkflowStatus,
  type WorkflowStepResult,
  type WorkflowStepStatus
} from "./workflow-state-contracts.js";
import { createMergedAbortSignal } from "./runtime.js";
import { createSecureId } from "#secure-id";

export {
  migrateWorkflowRunState,
  normalizeWorkflowRunState,
  WORKFLOW_RUN_STATE_SCHEMA_VERSION
} from "./workflow-state-contracts.js";
export type {
  PersistedWorkflowRunState,
  WorkflowExecutionClaim,
  WorkflowRunState,
  WorkflowRunStateMigrationTarget,
  WorkflowStatus,
  WorkflowStepResult,
  WorkflowStepStatus
} from "./workflow-state-contracts.js";

const randomId = createSecureId;
const cloneJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const WORKFLOW_EXECUTION_CLAIM_TTL_MS = 15 * 60 * 1000;
const WORKFLOW_EXECUTION_CLAIM_HEARTBEAT_MS = Math.floor(WORKFLOW_EXECUTION_CLAIM_TTL_MS / 3);
const WORKFLOW_CLAIM_RENEW_ATTEMPTS = 8;
const WORKFLOW_EXECUTION_CLAIM_LOST = "Workflow execution claim was lost.";

export interface WorkflowPromptContext {
  workflowId?: string;
  runId: string;
  userId: string;
  sessionId: string;
  input?: JsonValue;
  outputs: Record<string, JsonValue>;
  steps: WorkflowStepResult[];
  step: WorkflowStep;
  metadata?: Record<string, JsonValue>;
}

export type WorkflowPrompt = string | ((context: WorkflowPromptContext) => string | Promise<string>);

export interface WorkflowLoopConditionContext {
  workflowId?: string;
  runId: string;
  userId: string;
  sessionId: string;
  input?: JsonValue;
  outputs: Record<string, JsonValue>;
  steps: WorkflowStepResult[];
  step: WorkflowLoopStep;
  iteration: number;
  result: WorkflowStepResult;
  metadata?: Record<string, JsonValue>;
}

export type WorkflowLoopCondition =
  (context: WorkflowLoopConditionContext) => boolean | Promise<boolean>;

export interface WorkflowTaskStep<TModel extends LanguageModel = LanguageModel> {
  id: string;
  kind?: "task";
  runner: Runner<TModel>;
  prompt: WorkflowPrompt;
  system?: string;
  outputKey?: string;
  metadata?: Record<string, JsonValue>;
}

export interface WorkflowParallelStep {
  id: string;
  kind: "parallel";
  steps: WorkflowTaskStep[];
  failFast?: boolean;
  metadata?: Record<string, JsonValue>;
}

export interface WorkflowLoopStep<TModel extends LanguageModel = LanguageModel> {
  id: string;
  kind: "loop";
  step: WorkflowTaskStep<TModel>;
  maxIterations: number;
  until?: WorkflowLoopCondition;
  metadata?: Record<string, JsonValue>;
}

export type WorkflowStep<TModel extends LanguageModel = LanguageModel> =
  | WorkflowTaskStep<TModel>
  | WorkflowParallelStep
  | WorkflowLoopStep<TModel>;

export interface WorkflowDefinition {
  id?: string;
  name?: string;
  steps: WorkflowStep[];
  metadata?: Record<string, JsonValue>;
  persistence?: WorkflowPersistenceOptions;
  /** Best-effort operational telemetry. Observer failures never fail workflow execution. */
  onTelemetryEvent?: WorkflowTelemetryObserver;
}

export interface WorkflowPersistenceOptions {
  appName: string;
  sessionService: SessionService;
  workflowStateService?: WorkflowStateService;
  metadataKey?: string;
  workflowKey?: string;
}

export interface WorkflowRunInput {
  userId: string;
  sessionId?: string;
  abortSignal?: AbortSignal;
  input?: JsonValue;
  state?: WorkflowRunState;
  approvals?: AgentApprovalResponse[];
  sessionMetadata?: Record<string, JsonValue>;
  eventMetadata?: Record<string, JsonValue>;
  metadata?: Record<string, JsonValue>;
  resumeFromPersistedState?: boolean;
  /** Overrides the definition observer for this invocation. Fail-open by contract. */
  onTelemetryEvent?: WorkflowTelemetryObserver;
}

export interface WorkflowStateLookup {
  userId: string;
  sessionId: string;
}

export interface WorkflowRunOutput {
  status: WorkflowStatus;
  state: WorkflowRunState;
  outputs: Record<string, JsonValue>;
  steps: WorkflowStepResult[];
  session?: AgentSession;
}

export type WorkflowTelemetryTerminalStatus = "completed" | "waiting_approval" | "failed" | "cancelled";
export type WorkflowTelemetryStepKind = "task" | "parallel" | "loop";

export interface WorkflowTelemetryContext {
  runId: string;
  workflowId?: string;
  workflowName?: string;
  userId: string;
  sessionId?: string;
}

export interface WorkflowTelemetryStartEvent extends WorkflowTelemetryContext {
  type: "workflow-start";
  startedAt: number;
}

export interface WorkflowTelemetryStepStartEvent extends WorkflowTelemetryContext {
  type: "workflow-step-start";
  stepId: string;
  stepIndex: number;
  stepKind: WorkflowTelemetryStepKind;
  startedAt: number;
}

export interface WorkflowTelemetryStepFinishEvent extends WorkflowTelemetryContext {
  type: "workflow-step-finish";
  stepId: string;
  stepIndex: number;
  stepKind: WorkflowTelemetryStepKind;
  status: WorkflowTelemetryTerminalStatus;
  startedAt: number;
  finishedAt: number;
  error?: Error;
}

export interface WorkflowTelemetryFinishEvent extends WorkflowTelemetryContext {
  type: "workflow-finish";
  status: WorkflowTelemetryTerminalStatus;
  startedAt: number;
  finishedAt: number;
  error?: Error;
}

export type WorkflowTelemetryEvent =
  | WorkflowTelemetryStartEvent
  | WorkflowTelemetryStepStartEvent
  | WorkflowTelemetryStepFinishEvent
  | WorkflowTelemetryFinishEvent;

export interface WorkflowTelemetryObserver {
  (event: WorkflowTelemetryEvent): void | Promise<void>;
  /** Runs a step while an observer-specific context is active. Implementations must invoke callback once. */
  withStepContext?<T>(runId: string, stepIndex: number, callback: () => Promise<T>): Promise<T>;
}

export type WorkflowReplayTimelineEvent =
  | {
      type: "workflow-start";
      runId: string;
      workflowId?: string;
      createdAt: number;
    }
  | {
      type: "step-start";
      stepId: string;
      startedAt?: number;
    }
  | {
      type: "parallel-start";
      stepId: string;
      startedAt?: number;
    }
  | {
      type: "parallel-step-finish";
      stepId: string;
      parentStepId: string;
      status: WorkflowStepStatus;
      outputText?: string;
      error?: { message: string };
      finishedAt?: number;
    }
  | {
      type: "parallel-finish";
      stepId: string;
      status: WorkflowStepStatus;
      finishedAt?: number;
    }
  | {
      type: "loop-start";
      stepId: string;
      startedAt?: number;
    }
  | {
      type: "loop-iteration-finish";
      stepId: string;
      parentStepId: string;
      iteration: number;
      status: WorkflowStepStatus;
      outputText?: string;
      error?: { message: string };
      finishedAt?: number;
    }
  | {
      type: "loop-finish";
      stepId: string;
      status: WorkflowStepStatus;
      finishedAt?: number;
    }
  | {
      type: "approval-required";
      stepId: string;
      approvals: AgentApprovalRequest[];
    }
  | {
      type: "step-finish";
      stepId: string;
      status: WorkflowStepStatus;
      outputText?: string;
      error?: { message: string };
      finishedAt?: number;
    }
  | {
      type: "workflow-finish";
      status: WorkflowStatus;
      updatedAt: number;
    };

export interface WorkflowReplayResult {
  status: WorkflowStatus;
  timeline: WorkflowReplayTimelineEvent[];
  outputs: Record<string, JsonValue>;
}

const toOutput = (state: WorkflowRunState): WorkflowRunOutput => ({
  status: state.status,
  state: cloneJson(state),
  outputs: cloneJson(state.outputs),
  steps: cloneJson(state.steps),
  session: state.session ? cloneJson(state.session) : undefined
});

const createBaseState = (workflow: WorkflowDefinition, input: WorkflowRunInput): WorkflowRunState => {
  const now = Date.now();
  return {
    schemaVersion: WORKFLOW_RUN_STATE_SCHEMA_VERSION,
    workflowId: workflow.id,
    runId: randomId("wfr"),
    userId: input.userId,
    sessionId: input.sessionId ?? randomId("sess"),
    status: "running",
    input: input.input === undefined ? undefined : cloneJson(input.input),
    outputs: {},
    steps: [],
    currentStepIndex: 0,
    metadata: input.metadata ? cloneJson(input.metadata) : undefined,
    createdAt: now,
    updatedAt: now
  };
};

const normalizeState = (state: WorkflowRunState): WorkflowRunState => normalizeWorkflowRunState(state);

const workflowPersistenceKey = (workflow: WorkflowDefinition): string =>
  workflow.persistence?.workflowKey ?? workflow.id ?? "default";

const workflowMetadataKey = (workflow: WorkflowDefinition): string =>
  workflow.persistence?.metadataKey ?? "workflowRuns";

const toPersistedWorkflowState = (state: WorkflowRunState): PersistedWorkflowRunState => {
  const { session: _session, ...persisted } = state;
  return cloneJson(persisted);
};

const getWorkflowRunsMetadata = (
  metadata: Record<string, JsonValue> | undefined,
  key: string
): Record<string, JsonValue> => {
  const value = metadata?.[key];
  return value && typeof value === "object" && !Array.isArray(value)
    ? cloneJson(value as Record<string, JsonValue>)
    : {};
};

export const loadWorkflowState = async (
  workflow: WorkflowDefinition,
  input: WorkflowStateLookup
): Promise<WorkflowRunState | undefined> => {
  const definition = validateWorkflow(workflow);
  const persistence = definition.persistence;
  if (!persistence) {
    return undefined;
  }

  if (persistence.workflowStateService) {
    const record = await persistence.workflowStateService.loadWorkflowState({
      appName: persistence.appName,
      userId: input.userId,
      sessionId: input.sessionId,
      workflowKey: workflowPersistenceKey(definition)
    });
    if (!record) {
      return undefined;
    }
    const session = await persistence.sessionService.loadSession({
      appName: persistence.appName,
      userId: input.userId,
      sessionId: input.sessionId
    });
    return {
      ...normalizeWorkflowRunState(record.state),
      session: session ? cloneJson(session) : undefined
    };
  }

  const session = await persistence.sessionService.loadSession({
    appName: persistence.appName,
    userId: input.userId,
    sessionId: input.sessionId
  });
  const runs = getWorkflowRunsMetadata(session?.metadata, workflowMetadataKey(definition));
  const persisted = runs[workflowPersistenceKey(definition)];
  if (!persisted || typeof persisted !== "object" || Array.isArray(persisted)) {
    return undefined;
  }

  return {
    ...normalizeWorkflowRunState(persisted),
    session: session ? cloneJson(session) : undefined
  };
};

interface WorkflowPersistenceCursor {
  workflowRevision?: number;
  sessionRevision?: number;
}

const sessionWithWorkflowReference = (
  session: AgentSession,
  workflowKey: string,
  state: WorkflowRunState
): AgentSession => ({
  ...session,
  updatedAt: Date.now(),
  metadata: {
    ...(session.metadata ?? {}),
    workflowStateRefs: {
      ...(
        session.metadata?.workflowStateRefs &&
        typeof session.metadata.workflowStateRefs === "object" &&
        !Array.isArray(session.metadata.workflowStateRefs)
          ? session.metadata.workflowStateRefs as Record<string, JsonValue>
          : {}
      ),
      [workflowKey]: {
        runId: state.runId,
        status: state.status,
        updatedAt: state.updatedAt
      }
    }
  }
});

const persistWorkflowState = async (
  workflow: WorkflowDefinition,
  state: WorkflowRunState,
  cursor?: WorkflowPersistenceCursor
): Promise<{ session?: AgentSession; cursor: WorkflowPersistenceCursor }> => {
  const definition = validateWorkflow(workflow);
  const persistence = definition.persistence;
  if (!persistence) return { cursor: {} };

  const lookup = {
    appName: persistence.appName,
    userId: state.userId,
    sessionId: state.sessionId
  };
  const existing = await persistence.sessionService.loadSession(lookup);
  const session =
    existing ??
    await persistence.sessionService.createSession({
      ...lookup,
      metadata: {}
    });
  const sessionSaveOptions = cursor?.sessionRevision !== undefined
    ? { expectedRevision: cursor.sessionRevision }
    : undefined;
  const nextSessionRevision = (cursor?.sessionRevision ?? existing?.revision ?? 1) + 1;

  if (persistence.workflowStateService) {
    const workflowKey = workflowPersistenceKey(definition);
    const record = await persistence.workflowStateService.saveWorkflowState({
      ...lookup,
      workflowKey,
      state: toPersistedWorkflowState(normalizeWorkflowRunState(state)),
      ...(cursor?.workflowRevision !== undefined ? { expectedRevision: cursor.workflowRevision } : {})
    });
    const next = sessionWithWorkflowReference(session, workflowKey, state);
    await persistence.sessionService.saveSession(next, sessionSaveOptions);
    return {
      session: cloneJson(next),
      cursor: { workflowRevision: record.revision, sessionRevision: nextSessionRevision }
    };
  }

  const metadataKey = workflowMetadataKey(definition);
  const workflowRuns = getWorkflowRunsMetadata(session.metadata, metadataKey);
  workflowRuns[workflowPersistenceKey(definition)] = toPersistedWorkflowState(normalizeWorkflowRunState(state)) as unknown as JsonValue;
  const next: AgentSession = {
    ...session,
    updatedAt: Date.now(),
    metadata: {
      ...(session.metadata ?? {}),
      [metadataKey]: workflowRuns as unknown as JsonValue
    }
  };
  await persistence.sessionService.saveSession(next, sessionSaveOptions);
  return { session: cloneJson(next), cursor: { sessionRevision: nextSessionRevision } };
};

export const saveWorkflowState = async (
  workflow: WorkflowDefinition,
  state: WorkflowRunState
): Promise<AgentSession | undefined> => (await persistWorkflowState(workflow, state)).session;

const bindCallerWorkflowState = (
  workflow: WorkflowDefinition,
  input: WorkflowRunInput,
  state: WorkflowRunState
): WorkflowRunState => {
  if (state.userId !== input.userId) {
    throw new ValidationError("Workflow state userId does not match the authenticated user.");
  }
  if (input.sessionId !== undefined && state.sessionId !== input.sessionId) {
    throw new ValidationError("Workflow state sessionId does not match the authenticated session.");
  }
  if (state.workflowId !== undefined && state.workflowId !== workflow.id) {
    throw new ValidationError("Workflow state workflowId does not match the workflow definition.");
  }
  const bound = normalizeState(state);
  delete bound.executionClaim;
  return {
    ...bound,
    userId: input.userId,
    sessionId: input.sessionId ?? bound.sessionId,
    workflowId: bound.workflowId ?? workflow.id
  };
};

const resolveInitialState = async (
  workflow: WorkflowDefinition,
  input: WorkflowRunInput
): Promise<WorkflowRunState> => {
  if (input.state) {
    return bindCallerWorkflowState(workflow, input, normalizeState(input.state));
  }

  if (input.resumeFromPersistedState && input.sessionId) {
    const persisted = await loadWorkflowState(workflow, {
      userId: input.userId,
      sessionId: input.sessionId
    });
    if (persisted) {
      return bindCallerWorkflowState(workflow, input, normalizeState(persisted));
    }
  }

  return createBaseState(workflow, input);
};

const claimIsActive = (claim: WorkflowExecutionClaim | undefined, now: number) =>
  Boolean(claim && claim.expiresAt > now);

const claimWorkflowExecution = async (
  workflow: WorkflowDefinition,
  state: WorkflowRunState,
  ownerId: string
): Promise<WorkflowPersistenceCursor> => {
  const definition = validateWorkflow(workflow);
  const persistence = definition.persistence;
  if (!persistence) return {};
  const now = Date.now();
  const loaded = await loadWorkflowState(definition, {
    userId: state.userId,
    sessionId: state.sessionId
  });
  if (claimIsActive(loaded?.executionClaim, now) && loaded?.executionClaim?.ownerId !== ownerId) {
    throw new ConflictError("Workflow execution is already claimed.");
  }
  const cursor: WorkflowPersistenceCursor = {};
  if (persistence.workflowStateService) {
    const record = await persistence.workflowStateService.loadWorkflowState({
      appName: persistence.appName,
      userId: state.userId,
      sessionId: state.sessionId,
      workflowKey: workflowPersistenceKey(definition)
    });
    cursor.workflowRevision = record?.revision ?? 0;
  }
  const session = await persistence.sessionService.loadSession({
    appName: persistence.appName,
    userId: state.userId,
    sessionId: state.sessionId
  });
  if (session) cursor.sessionRevision = session.revision;
  state.executionClaim = { ownerId, expiresAt: now + WORKFLOW_EXECUTION_CLAIM_TTL_MS };
  state.updatedAt = now;
  return (await persistWorkflowState(definition, state, cursor)).cursor;
};

const claimLostError = () => new ConflictError(WORKFLOW_EXECUTION_CLAIM_LOST);

const renewWorkflowExecutionClaim = async (
  workflow: WorkflowDefinition,
  state: WorkflowRunState,
  ownerId: string,
  cursor: WorkflowPersistenceCursor,
  stopped: () => boolean
): Promise<WorkflowPersistenceCursor> => {
  const definition = validateWorkflow(workflow);
  const persistence = definition.persistence;
  if (!persistence || stopped()) return cursor;
  const now = Date.now();
  const expiresAt = now + WORKFLOW_EXECUTION_CLAIM_TTL_MS;
  const lookup = {
    appName: persistence.appName,
    userId: state.userId,
    sessionId: state.sessionId
  };
  const rememberClaim = () => {
    if (state.executionClaim?.ownerId === ownerId) {
      state.executionClaim = { ownerId, expiresAt };
    }
  };

  if (persistence.workflowStateService) {
    const workflowKey = workflowPersistenceKey(definition);
    for (let attempt = 0; attempt < WORKFLOW_CLAIM_RENEW_ATTEMPTS; attempt += 1) {
      if (stopped()) return cursor;
      const record = await persistence.workflowStateService.loadWorkflowState({ ...lookup, workflowKey });
      if (stopped()) return cursor;
      if (!record || record.state.executionClaim?.ownerId !== ownerId) throw claimLostError();
      const nextState = normalizeWorkflowRunState({
        ...record.state,
        executionClaim: { ownerId, expiresAt },
        updatedAt: now
      });
      if (stopped()) return cursor;
      try {
        const saved = await persistence.workflowStateService.saveWorkflowState({
          ...lookup,
          workflowKey,
          state: toPersistedWorkflowState(nextState),
          expectedRevision: record.revision
        });
        rememberClaim();
        return { ...cursor, workflowRevision: saved.revision };
      } catch (error) {
        if (stopped()) return cursor;
        if (!(error instanceof ConflictError)) throw error;
      }
    }
    throw claimLostError();
  }

  const metadataKey = workflowMetadataKey(definition);
  const persistenceKey = workflowPersistenceKey(definition);
  for (let attempt = 0; attempt < WORKFLOW_CLAIM_RENEW_ATTEMPTS; attempt += 1) {
    if (stopped()) return cursor;
    const session = await persistence.sessionService.loadSession(lookup);
    if (stopped()) return cursor;
    if (!session) throw claimLostError();
    const workflowRuns = getWorkflowRunsMetadata(session.metadata, metadataKey);
    const persisted = workflowRuns[persistenceKey];
    if (!persisted || typeof persisted !== "object" || Array.isArray(persisted)) throw claimLostError();
    const loaded = normalizeWorkflowRunState(persisted);
    if (loaded.executionClaim?.ownerId !== ownerId) throw claimLostError();
    const nextRuns = {
      ...workflowRuns,
      [persistenceKey]: {
        ...toPersistedWorkflowState(loaded),
        executionClaim: { ownerId, expiresAt },
        updatedAt: now
      } as unknown as JsonValue
    };
    const next: AgentSession = {
      ...session,
      updatedAt: now,
      metadata: {
        ...(session.metadata ?? {}),
        [metadataKey]: nextRuns as unknown as JsonValue
      }
    };
    if (stopped()) return cursor;
    try {
      await persistence.sessionService.saveSession(next, { expectedRevision: session.revision });
      rememberClaim();
      return { ...cursor, sessionRevision: session.revision + 1 };
    } catch (error) {
      if (stopped()) return cursor;
      if (!(error instanceof ConflictError)) throw error;
    }
  }
  throw claimLostError();
};

interface WorkflowClaimHeartbeat {
  signal: AbortSignal;
  lost: () => boolean;
  stop: () => Promise<void>;
}

const startWorkflowClaimHeartbeat = (
  workflow: WorkflowDefinition,
  state: WorkflowRunState,
  ownerId: string,
  readCursor: () => WorkflowPersistenceCursor,
  writeCursor: (cursor: WorkflowPersistenceCursor) => void
): WorkflowClaimHeartbeat => {
  const controller = new AbortController();
  let stopped = false;
  let lost = false;
  let active: Promise<void> | undefined;
  const renew = async () => {
    try {
      const next = await renewWorkflowExecutionClaim(
        workflow,
        state,
        ownerId,
        readCursor(),
        () => stopped || lost
      );
      writeCursor(next);
    } catch {
      if (stopped || lost) return;
      lost = true;
      controller.abort(claimLostError());
    }
  };
  const timer = setInterval(() => {
    if (stopped || lost || active) return;
    active = renew().finally(() => {
      active = undefined;
    });
  }, WORKFLOW_EXECUTION_CLAIM_HEARTBEAT_MS);
  timer.unref?.();
  return {
    signal: controller.signal,
    lost: () => lost,
    stop: async () => {
      stopped = true;
      clearInterval(timer);
      if (active) await active;
    }
  };
};

const raceClaimLoss = async <T>(operation: Promise<T>, heartbeat?: WorkflowClaimHeartbeat): Promise<T> => {
  if (!heartbeat) return operation;
  if (heartbeat.lost()) throw claimLostError();
  const signal = heartbeat.signal;
  return new Promise<T>((resolve, reject) => {
    const fail = () => reject(signal.reason instanceof ConflictError ? signal.reason : claimLostError());
    if (signal.aborted) {
      fail();
      return;
    }
    const onAbort = () => fail();
    signal.addEventListener("abort", onAbort, { once: true });
    operation.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        if (heartbeat.lost()) fail();
        else resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        if (heartbeat.lost()) fail();
        else reject(error);
      }
    );
  });
};

const finalizeWorkflowOutput = async (
  workflow: WorkflowDefinition,
  state: WorkflowRunState,
  cursor?: WorkflowPersistenceCursor
): Promise<WorkflowRunOutput> => {
  delete state.executionClaim;
  const saved = await persistWorkflowState(workflow, state, cursor);
  if (saved.session) {
    state.session = saved.session;
  }
  return toOutput(state);
};

const setStepResult = (state: WorkflowRunState, index: number, result: WorkflowStepResult) => {
  state.steps = [...state.steps.slice(0, index), cloneJson(result)];
};

const isParallelStep = (step: WorkflowStep): step is WorkflowParallelStep => step.kind === "parallel";
const isLoopStep = (step: WorkflowStep): step is WorkflowLoopStep => step.kind === "loop";

const resolveTaskPrompt = async (
  workflow: WorkflowDefinition,
  state: WorkflowRunState,
  step: WorkflowTaskStep,
  input: WorkflowRunInput
): Promise<string> => {
  if (typeof step.prompt === "string") {
    return step.prompt;
  }

  return step.prompt({
    workflowId: workflow.id,
    runId: state.runId,
    userId: state.userId,
    sessionId: state.sessionId,
    input: state.input,
    outputs: cloneJson(state.outputs),
    steps: cloneJson(state.steps),
    step,
    metadata: input.metadata
  });
};

const createStepResult = (
  step: WorkflowTaskStep,
  status: WorkflowStepStatus,
  startedAt: number,
  output?: RunnerRunOutput,
  error?: unknown
): WorkflowStepResult => ({
  id: step.id,
  kind: "task",
  status,
  outputKey: step.outputKey,
  outputText: output?.output.steps.at(-1)?.response?.text ?? output?.output.outputText,
  runId: output?.output.state.runId,
  agentStatus: output?.output.status,
  approvals: output?.output.state.pendingApprovals.length ? cloneJson(output.output.state.pendingApprovals) : undefined,
  startedAt,
  finishedAt: Date.now(),
  error: error
    ? {
      message: error instanceof Error ? error.message : String(error)
      }
    : output?.output.error
});

const createParallelResult = (
  step: WorkflowParallelStep,
  status: WorkflowStepStatus,
  startedAt: number,
  children: WorkflowStepResult[],
  error?: { message: string }
): WorkflowStepResult => ({
  id: step.id,
  kind: "parallel",
  status,
  children: cloneJson(children),
  startedAt,
  finishedAt: Date.now(),
  error,
  metadata: step.metadata ? cloneJson(step.metadata) : undefined
});

const createLoopResult = (
  step: WorkflowLoopStep,
  status: WorkflowStepStatus,
  startedAt: number,
  children: WorkflowStepResult[],
  error?: { message: string }
): WorkflowStepResult => ({
  id: step.id,
  kind: "loop",
  status,
  children: cloneJson(children),
  startedAt,
  finishedAt: Date.now(),
  error,
  metadata: step.metadata ? cloneJson(step.metadata) : undefined
});

const stepStatusFromAgentStatus = (status: AgentStatus): WorkflowStepStatus => {
  if (status === "completed") {
    return "completed";
  }

  if (status === "waiting_approval") {
    return "waiting_approval";
  }

  return "failed";
};

const validateWorkflow = (definition: WorkflowDefinition): WorkflowDefinition => {
  if (!definition.steps.length) {
    throw new Error("Workflow must include at least one step.");
  }

  const ids = new Set<string>();
  for (const step of definition.steps) {
    if (ids.has(step.id)) {
      throw new Error(`Workflow step id "${step.id}" is duplicated.`);
    }
    ids.add(step.id);

    if (isParallelStep(step)) {
      if (!step.steps.length) {
        throw new Error(`Workflow parallel step "${step.id}" must include at least one child step.`);
      }

      for (const child of step.steps) {
        if (isParallelStep(child as WorkflowStep)) {
          throw new Error("Nested parallel workflow steps are not supported yet.");
        }
        if (ids.has(child.id)) {
          throw new Error(`Workflow step id "${child.id}" is duplicated.`);
        }
        ids.add(child.id);
      }
      continue;
    }

    if (isLoopStep(step)) {
      if (!Number.isInteger(step.maxIterations) || step.maxIterations <= 0) {
        throw new Error(`Workflow loop step "${step.id}" must include a positive integer maxIterations.`);
      }

      if ((step.step as WorkflowStep).kind === "parallel") {
        throw new Error("Workflow loop steps can only wrap task steps in this release.");
      }
      if ((step.step as WorkflowStep).kind === "loop") {
        throw new Error("Nested loop workflow steps are not supported yet.");
      }
      if (ids.has(step.step.id)) {
        throw new Error(`Workflow step id "${step.step.id}" is duplicated.`);
      }
      ids.add(step.step.id);
    }
  }

  return {
    ...definition,
    metadata: definition.metadata ? cloneJson(definition.metadata) : undefined,
    steps: definition.steps.map((step) =>
      isParallelStep(step)
        ? {
            ...step,
            metadata: step.metadata ? cloneJson(step.metadata) : undefined,
            steps: step.steps.map((child) => ({
              ...child,
              metadata: child.metadata ? cloneJson(child.metadata) : undefined
            }))
          }
        : isLoopStep(step)
          ? {
              ...step,
              metadata: step.metadata ? cloneJson(step.metadata) : undefined,
              step: {
                ...step.step,
                metadata: step.step.metadata ? cloneJson(step.step.metadata) : undefined
              }
            }
        : {
            ...step,
            metadata: step.metadata ? cloneJson(step.metadata) : undefined
          }
    )
  };
};

export const createWorkflow = (definition: WorkflowDefinition): WorkflowDefinition => validateWorkflow(definition);

interface WorkflowStepExecution {
  result: WorkflowStepResult;
  output?: RunnerRunOutput;
  session?: AgentSession;
}

const runTaskStep = async (
  workflow: WorkflowDefinition,
  state: WorkflowRunState,
  step: WorkflowTaskStep,
  input: WorkflowRunInput,
  options: {
    startedAt: number;
    isApprovalResume?: boolean;
  }
): Promise<WorkflowStepExecution> => {
  const userId = input.userId;
  const sessionId = input.sessionId ?? state.sessionId;
  const runnerInput: RunnerRunInput = options.isApprovalResume
    ? {
        userId,
        sessionId,
        approvals: input.approvals,
        abortSignal: input.abortSignal,
        sessionMetadata: input.sessionMetadata,
        eventMetadata: input.eventMetadata
      }
    : {
        userId,
        sessionId,
        prompt: await resolveTaskPrompt(workflow, state, step, input),
        system: step.system,
        abortSignal: input.abortSignal,
        sessionMetadata: input.sessionMetadata,
        eventMetadata: {
          ...(input.eventMetadata ?? {}),
          workflowRunId: state.runId,
          workflowStepId: step.id
        }
      };
  const output = await step.runner.run(runnerInput);
  const status = stepStatusFromAgentStatus(output.output.status);
  return {
    result: createStepResult(step, status, options.startedAt, output),
    output
  };
};

const collectStepOutputs = (
  outputs: Record<string, JsonValue>,
  step: WorkflowTaskStep,
  result: WorkflowStepResult,
  output?: RunnerRunOutput
) => {
  if (result.status === "completed" && step.outputKey) {
    outputs[step.outputKey] = result.outputText ?? output?.output.outputText ?? "";
  }
};

const runParallelStep = async (
  workflow: WorkflowDefinition,
  state: WorkflowRunState,
  step: WorkflowParallelStep,
  input: WorkflowRunInput,
  existingResult: WorkflowStepResult | undefined,
  startedAt: number
): Promise<WorkflowStepExecution> => {
  const previousChildren = existingResult?.children ?? [];
  const hasWaitingChild = previousChildren.some((child) => child.status === "waiting_approval");
  const failureController = step.failFast ? new AbortController() : undefined;
  const control = createMergedAbortSignal(input.abortSignal, failureController?.signal);
  const branchInput = { ...input, abortSignal: control.signal };
  const runBranch = async (child: WorkflowTaskStep, isApprovalResume: boolean) => {
    const signal = control.signal;
    signal?.throwIfAborted();
    let onAbort: (() => void) | undefined;
    try {
      const operation = runTaskStep(workflow, state, child, branchInput, {
        startedAt: Date.now(), isApprovalResume
      });
      const execution = failureController && signal
        ? await Promise.race([
            operation,
            new Promise<never>((_, reject) => {
              onAbort = () => reject(signal.reason ?? new DOMException("Workflow branch aborted.", "AbortError"));
              signal.addEventListener("abort", onAbort, { once: true });
              if (signal.aborted) onAbort();
            })
          ])
        : await operation;
      if (execution.result.status === "failed") {
        failureController?.abort(new DOMException("Parallel workflow stopped after a branch failed.", "AbortError"));
      }
      return execution;
    } catch (error) {
      failureController?.abort(new DOMException("Parallel workflow stopped after a branch failed.", "AbortError"));
      throw error;
    } finally {
      if (onAbort) signal?.removeEventListener("abort", onAbort);
    }
  };
  const runnableSteps = step.steps.map((child, childIndex) => {
    const previous = previousChildren.find((result) => result.id === child.id);
    if (previous?.status === "completed") {
      return Promise.resolve({ child, childIndex, result: previous, output: undefined, skipped: true as const });
    }

    if (hasWaitingChild && previous?.status !== "waiting_approval") {
      return Promise.resolve({
        child,
        childIndex,
        result: previous ?? {
          id: child.id,
          kind: "task" as const,
          status: "pending" as const,
          outputKey: child.outputKey,
          metadata: child.metadata ? cloneJson(child.metadata) : undefined
        },
        output: undefined,
        skipped: true as const
      });
    }

    return runBranch(child, previous?.status === "waiting_approval" && Boolean(input.approvals?.length))
      .then(({ result, output }) => ({ child, childIndex, result, output, skipped: false as const }))
      .catch((error) => ({
        child,
        childIndex,
        result: createStepResult(child, "failed", Date.now(), undefined, error),
        output: undefined,
        skipped: false as const
      }));
  });

  const settled = await Promise.allSettled(runnableSteps).finally(control.cleanup);
  const childRuns = settled.map((settledResult, index) => {
    if (settledResult.status === "fulfilled") {
      return settledResult.value;
    }

    const child = step.steps[index]!;
    return {
      child,
      childIndex: index,
      result: createStepResult(child, "failed", Date.now(), undefined, settledResult.reason),
      output: undefined,
      skipped: false as const
    };
  });
  const children = childRuns
    .sort((left, right) => left.childIndex - right.childIndex)
    .map((childRun) => childRun.result);

  for (const childRun of childRuns) {
    if (!childRun.skipped) {
      collectStepOutputs(state.outputs, childRun.child, childRun.result, childRun.output);
      if (childRun.output?.session) {
        state.session = childRun.output.session;
      }
    }
  }

  const waiting = children.some((child) => child.status === "waiting_approval");
  const failed = children.some((child) => child.status === "failed");
  const status: WorkflowStepStatus = waiting ? "waiting_approval" : failed ? "failed" : "completed";
  const firstError = children.find((child) => child.error)?.error;
  return {
    result: createParallelResult(
      step,
      step.failFast && failed ? "failed" : status,
      startedAt,
      children,
      firstError
    ),
    session: state.session
  };
};

const shouldStopLoop = async (
  workflow: WorkflowDefinition,
  state: WorkflowRunState,
  step: WorkflowLoopStep,
  input: WorkflowRunInput,
  iteration: number,
  result: WorkflowStepResult
): Promise<boolean> => {
  if (!step.until) {
    return false;
  }

  return step.until({
    workflowId: workflow.id,
    runId: state.runId,
    userId: state.userId,
    sessionId: state.sessionId,
    input: state.input,
    outputs: cloneJson(state.outputs),
    steps: cloneJson(state.steps),
    step,
    iteration,
    result: cloneJson(result),
    metadata: input.metadata
  });
};

const runLoopStep = async (
  workflow: WorkflowDefinition,
  state: WorkflowRunState,
  step: WorkflowLoopStep,
  input: WorkflowRunInput,
  existingResult: WorkflowStepResult | undefined,
  startedAt: number
): Promise<WorkflowStepExecution> => {
  const previousChildren = existingResult?.children ?? [];
  const waitingIndex = previousChildren.findIndex((child) => child.status === "waiting_approval");
  const children = waitingIndex >= 0
    ? previousChildren.slice(0, waitingIndex)
    : previousChildren.filter((child) => child.status === "completed");
  const firstIteration = waitingIndex >= 0 ? waitingIndex : children.length;

  for (let iteration = firstIteration; iteration < step.maxIterations; iteration += 1) {
    const childStartedAt = Date.now();
    const isApprovalResume = waitingIndex === iteration && Boolean(input.approvals?.length);
    const { result, output } = await runTaskStep(workflow, state, step.step, input, {
      startedAt: childStartedAt,
      isApprovalResume
    }).catch((error) => ({
      result: createStepResult(step.step, "failed", childStartedAt, undefined, error),
      output: undefined
    }));
    children[iteration] = result;

    if (output?.session) {
      state.session = output.session;
    }

    if (result.status === "completed") {
      collectStepOutputs(state.outputs, step.step, result, output);
      if (await shouldStopLoop(workflow, state, step, input, iteration, result)) {
        return {
          result: createLoopResult(step, "completed", startedAt, children),
          session: state.session
        };
      }
      continue;
    }

    return {
      result: createLoopResult(
        step,
        result.status === "waiting_approval" ? "waiting_approval" : "failed",
        startedAt,
        children,
        result.error
      ),
      session: state.session
    };
  }

  return {
    result: createLoopResult(step, "completed", startedAt, children),
    session: state.session
  };
};

const workflowTelemetryContext = (
  workflow: WorkflowDefinition,
  state: WorkflowRunState
): WorkflowTelemetryContext => ({
  runId: state.runId,
  workflowId: workflow.id,
  workflowName: workflow.name,
  userId: state.userId,
  sessionId: state.sessionId
});

const preStartWorkflowTelemetryContext = (
  workflow: WorkflowDefinition,
  input: WorkflowRunInput
): WorkflowTelemetryContext => ({
  runId:
    input.state && typeof input.state.runId === "string" && input.state.runId
      ? input.state.runId
      : randomId("wfr"),
  workflowId: workflow.id,
  workflowName: workflow.name,
  userId: input.userId,
  sessionId:
    input.state && typeof input.state.sessionId === "string" && input.state.sessionId
      ? input.state.sessionId
      : input.sessionId
});

const emitWorkflowTelemetry = async (
  observer: WorkflowTelemetryObserver | undefined,
  event: WorkflowTelemetryEvent
) => {
  if (!observer) {
    return;
  }
  try {
    await observer(event);
  } catch {
    // Workflow telemetry is operational and fail-open by contract.
  }
};

const runWithWorkflowStepContext = async <T>(
  observer: WorkflowTelemetryObserver | undefined,
  runId: string,
  stepIndex: number,
  callback: () => Promise<T>
): Promise<T> => {
  if (!observer?.withStepContext) {
    return callback();
  }

  let execution: Promise<T> | undefined;
  const executeOnce = () => {
    execution ??= callback();
    return execution;
  };

  try {
    await observer.withStepContext(runId, stepIndex, executeOnce);
  } catch {
    // Ignore context/exporter failures; the business callback result remains authoritative.
  }
  return execution ? await execution : callback();
};

const workflowStepKind = (step: WorkflowStep): WorkflowTelemetryStepKind =>
  isParallelStep(step) ? "parallel" : isLoopStep(step) ? "loop" : "task";

const toWorkflowError = (error: unknown, fallback: string): Error =>
  error instanceof Error ? error : new Error(error === undefined ? fallback : String(error));

const isCancellationError = (error: unknown): boolean =>
  error instanceof Error && (error.name === "AbortError" || error.name === "CancellationError");

const hasCancelledAgentResult = (result: WorkflowStepResult): boolean =>
  result.agentStatus === "cancelled" || (result.children?.some(hasCancelledAgentResult) ?? false);

const workflowStepTelemetryStatus = (
  result: WorkflowStepResult,
  input: WorkflowRunInput,
  error?: unknown
): WorkflowTelemetryTerminalStatus => {
  if (
    hasCancelledAgentResult(result) ||
    isCancellationError(error) ||
    (result.status === "failed" && input.abortSignal?.aborted)
  ) {
    return "cancelled";
  }
  if (result.status === "completed" || result.status === "waiting_approval" || result.status === "failed") {
    return result.status;
  }
  return "failed";
};

// AbortSignal.reason may be a DOMException with a read-only name. Telemetry
// must never mutate an error owned by the caller or the provider.
const workflowCancellationError = (reason: unknown) => {
  const cause = toWorkflowError(reason, "Workflow execution was cancelled.");
  return cause.name === "AbortError" ? cause : Object.assign(new Error(cause.message, { cause }), { name: "AbortError" });
};

const workflowStepTelemetryError = (
  result: WorkflowStepResult,
  status: WorkflowTelemetryTerminalStatus,
  input: WorkflowRunInput,
  error?: unknown
): Error | undefined => {
  if (status === "cancelled") {
    return workflowCancellationError(error ?? input.abortSignal?.reason);
  }
  if (status === "failed") {
    return toWorkflowError(error ?? result.error?.message, "Workflow step failed.");
  }
  return undefined;
};

export const runWorkflow = async (
  workflow: WorkflowDefinition,
  input: WorkflowRunInput
): Promise<WorkflowRunOutput> => {
  const invocationStartedAt = Date.now();
  const observer = input.onTelemetryEvent ?? workflow.onTelemetryEvent;
  let definition: WorkflowDefinition;
  let state: WorkflowRunState;
  try {
    definition = validateWorkflow(workflow);
    state = await resolveInitialState(definition, input);
  } catch (error) {
    const telemetryContext = preStartWorkflowTelemetryContext(workflow, input);
    const telemetryError = toWorkflowError(error, "Workflow initialization failed.");
    await emitWorkflowTelemetry(observer, {
      ...telemetryContext,
      type: "workflow-start",
      startedAt: invocationStartedAt
    });
    await emitWorkflowTelemetry(observer, {
      ...telemetryContext,
      type: "workflow-finish",
      status: "failed",
      startedAt: invocationStartedAt,
      finishedAt: Date.now(),
      error: telemetryError
    });
    throw error;
  }
  state.status = "running";
  state.updatedAt = Date.now();
  const telemetryContext = workflowTelemetryContext(definition, state);
  let terminalEventEmitted = false;
  let executionClaimed = false;
  let persistenceCursor: WorkflowPersistenceCursor = {};
  let heartbeat: WorkflowClaimHeartbeat | undefined;
  let stepInput: WorkflowRunInput = input;
  let releaseClaimAbort = () => {};
  const claimOwnerId = randomId("wfx");
  const stopHeartbeat = () => heartbeat?.stop() ?? Promise.resolve();

  await emitWorkflowTelemetry(observer, {
    ...telemetryContext,
    type: "workflow-start",
    startedAt: invocationStartedAt
  });

  const emitWorkflowFinish = async (
    status: WorkflowTelemetryTerminalStatus,
    error?: Error
  ) => {
    if (terminalEventEmitted) {
      return;
    }
    terminalEventEmitted = true;
    await emitWorkflowTelemetry(observer, {
      ...telemetryContext,
      type: "workflow-finish",
      status,
      startedAt: invocationStartedAt,
      finishedAt: Date.now(),
      error
    });
  };

  const finalizeInvocation = async (
    status: WorkflowTelemetryTerminalStatus,
    error?: Error
  ): Promise<WorkflowRunOutput> => {
    await stopHeartbeat();
    if (heartbeat?.lost()) throw claimLostError();
    const output = await finalizeWorkflowOutput(
      definition,
      state,
      executionClaimed && persistenceCursor.workflowRevision !== undefined
        ? { workflowRevision: persistenceCursor.workflowRevision }
        : undefined
    );
    await emitWorkflowFinish(status, error);
    return output;
  };

  try {
    const waitingIndex = state.steps.findIndex((step) => step.status === "waiting_approval");
    if (waitingIndex >= 0 && !input.approvals?.length) {
      state.status = "waiting_approval";
      state.currentStepIndex = waitingIndex;
      state.updatedAt = Date.now();
      return await finalizeInvocation("waiting_approval");
    }

    const startIndex = waitingIndex >= 0 ? waitingIndex : state.currentStepIndex;

    for (let index = startIndex; index < definition.steps.length; index += 1) {
      if (!executionClaimed) {
        persistenceCursor = await claimWorkflowExecution(definition, state, claimOwnerId);
        executionClaimed = true;
        if (definition.persistence) {
          heartbeat = startWorkflowClaimHeartbeat(
            definition,
            state,
            claimOwnerId,
            () => persistenceCursor,
            (cursor) => {
              persistenceCursor = cursor;
            }
          );
          const merged = createMergedAbortSignal(input.abortSignal, heartbeat.signal);
          releaseClaimAbort = merged.cleanup;
          stepInput = { ...input, abortSignal: merged.signal };
        }
      }
      const step = definition.steps[index]!;
      const stepKind = workflowStepKind(step);
      const startedAt = Date.now();
      state.currentStepIndex = index;
      const existingResult = state.steps[index];
      setStepResult(
        state,
        index,
        isParallelStep(step)
          ? {
              id: step.id,
              kind: "parallel",
              status: "running",
              children: existingResult?.children,
              metadata: step.metadata ? cloneJson(step.metadata) : undefined,
              startedAt
            }
          : isLoopStep(step)
            ? {
                id: step.id,
                kind: "loop",
                status: "running",
                children: existingResult?.children,
                metadata: step.metadata ? cloneJson(step.metadata) : undefined,
                startedAt
              }
            : {
                id: step.id,
                kind: "task",
                status: "running",
                outputKey: step.outputKey,
                metadata: step.metadata ? cloneJson(step.metadata) : undefined,
                startedAt
              }
      );
      await emitWorkflowTelemetry(observer, {
        ...telemetryContext,
        type: "workflow-step-start",
        stepId: step.id,
        stepIndex: index,
        stepKind,
        startedAt
      });

      let stepTerminalEventEmitted = false;
      try {
        const stepRun = await runWithWorkflowStepContext(observer, state.runId, index, () =>
          raceClaimLoss(
            isParallelStep(step)
              ? runParallelStep(definition, state, step, stepInput, existingResult, startedAt)
              : isLoopStep(step)
                ? runLoopStep(definition, state, step, stepInput, existingResult, startedAt)
                : runTaskStep(definition, state, step, stepInput, {
                    startedAt,
                    isApprovalResume: index === waitingIndex && Boolean(input.approvals?.length)
                  }),
            heartbeat
          )
        );
        if (heartbeat?.lost()) throw claimLostError();
        const { result } = stepRun;
        const output = stepRun.output;
        const session = stepRun.session;
        if (output?.session) {
          state.session = output.session;
        } else if (session) {
          state.session = session;
        }
        const status = result.status;
        setStepResult(state, index, result);
        const telemetryStatus = workflowStepTelemetryStatus(result, input);
        const telemetryError = workflowStepTelemetryError(result, telemetryStatus, input);
        await emitWorkflowTelemetry(observer, {
          ...telemetryContext,
          type: "workflow-step-finish",
          stepId: step.id,
          stepIndex: index,
          stepKind,
          status: telemetryStatus,
          startedAt,
          finishedAt: result.finishedAt ?? Date.now(),
          error: telemetryError
        });
        stepTerminalEventEmitted = true;

        if (status === "completed") {
          if (!isParallelStep(step) && !isLoopStep(step)) {
            collectStepOutputs(state.outputs, step, result, output);
          }
          state.currentStepIndex = index + 1;
          state.updatedAt = Date.now();
          continue;
        }

        state.status = status === "waiting_approval" ? "waiting_approval" : "failed";
        state.currentStepIndex = index;
        state.updatedAt = Date.now();
        return await finalizeInvocation(telemetryStatus, telemetryError);
      } catch (error) {
        if (heartbeat?.lost()) throw claimLostError();
        if (stepTerminalEventEmitted) {
          throw error;
        }
        const result = isParallelStep(step)
          ? createParallelResult(step, "failed", startedAt, existingResult?.children ?? [], {
              message: error instanceof Error ? error.message : String(error)
            })
          : isLoopStep(step)
            ? createLoopResult(step, "failed", startedAt, existingResult?.children ?? [], {
                message: error instanceof Error ? error.message : String(error)
              })
            : createStepResult(step, "failed", startedAt, undefined, error);
        setStepResult(state, index, result);
        const telemetryStatus = workflowStepTelemetryStatus(result, input, error);
        const telemetryError = workflowStepTelemetryError(result, telemetryStatus, input, error);
        await emitWorkflowTelemetry(observer, {
          ...telemetryContext,
          type: "workflow-step-finish",
          stepId: step.id,
          stepIndex: index,
          stepKind,
          status: telemetryStatus,
          startedAt,
          finishedAt: result.finishedAt ?? Date.now(),
          error: telemetryError
        });
        stepTerminalEventEmitted = true;
        state.status = "failed";
        state.currentStepIndex = index;
        state.updatedAt = Date.now();
        return await finalizeInvocation(telemetryStatus, telemetryError);
      }
    }

    state.status = "completed";
    state.currentStepIndex = definition.steps.length;
    state.updatedAt = Date.now();
    return await finalizeInvocation("completed");
  } catch (error) {
    await stopHeartbeat();
    if (heartbeat?.lost()) {
      const conflict = claimLostError();
      await emitWorkflowFinish("failed", conflict);
      throw conflict;
    }
    const terminalStatus = isCancellationError(error) || input.abortSignal?.aborted ? "cancelled" : "failed";
    const terminalError = terminalStatus === "cancelled"
      ? workflowCancellationError(error ?? input.abortSignal?.reason)
      : toWorkflowError(error, "Workflow execution failed.");
    await emitWorkflowFinish(terminalStatus, terminalError);
    throw error;
  } finally {
    await stopHeartbeat();
    releaseClaimAbort();
  }
};

export const replayWorkflowRun = (state: WorkflowRunState): WorkflowReplayResult => {
  const timeline: WorkflowReplayTimelineEvent[] = [
    {
      type: "workflow-start",
      runId: state.runId,
      workflowId: state.workflowId,
      createdAt: state.createdAt
    }
  ];

  for (const step of state.steps) {
    if (step.kind === "parallel") {
      timeline.push({
        type: "parallel-start",
        stepId: step.id,
        startedAt: step.startedAt
      });
      for (const child of step.children ?? []) {
        if (child.approvals?.length) {
          timeline.push({
            type: "approval-required",
            stepId: child.id,
            approvals: cloneJson(child.approvals)
          });
        }
        timeline.push({
          type: "parallel-step-finish",
          stepId: child.id,
          parentStepId: step.id,
          status: child.status,
          outputText: child.outputText,
          error: child.error,
          finishedAt: child.finishedAt
        });
      }
      timeline.push({
        type: "parallel-finish",
        stepId: step.id,
        status: step.status,
        finishedAt: step.finishedAt
      });
      if (step.approvals?.length) {
        timeline.push({
          type: "approval-required",
          stepId: step.id,
          approvals: cloneJson(step.approvals)
        });
      }
      continue;
    }

    if (step.kind === "loop") {
      timeline.push({
        type: "loop-start",
        stepId: step.id,
        startedAt: step.startedAt
      });
      for (const [index, child] of (step.children ?? []).entries()) {
        if (child.approvals?.length) {
          timeline.push({
            type: "approval-required",
            stepId: child.id,
            approvals: cloneJson(child.approvals)
          });
        }
        timeline.push({
          type: "loop-iteration-finish",
          stepId: child.id,
          parentStepId: step.id,
          iteration: index,
          status: child.status,
          outputText: child.outputText,
          error: child.error,
          finishedAt: child.finishedAt
        });
      }
      timeline.push({
        type: "loop-finish",
        stepId: step.id,
        status: step.status,
        finishedAt: step.finishedAt
      });
      if (step.approvals?.length) {
        timeline.push({
          type: "approval-required",
          stepId: step.id,
          approvals: cloneJson(step.approvals)
        });
      }
      continue;
    }

    timeline.push({
      type: "step-start",
      stepId: step.id,
      startedAt: step.startedAt
    });
    if (step.approvals?.length) {
      timeline.push({
        type: "approval-required",
        stepId: step.id,
        approvals: cloneJson(step.approvals)
      });
    }
    timeline.push({
      type: "step-finish",
      stepId: step.id,
      status: step.status,
      outputText: step.outputText,
      error: step.error,
      finishedAt: step.finishedAt
    });
  }

  timeline.push({
    type: "workflow-finish",
    status: state.status,
    updatedAt: state.updatedAt
  });

  return {
    status: state.status,
    timeline,
    outputs: cloneJson(state.outputs)
  };
};
