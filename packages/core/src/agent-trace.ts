import { priceCacheWriteLifetimes, readCacheWriteTokensDetails } from "./cache-write-usage.js";
import type { ModelCatalog } from "./catalog.js";
import { ValidationError } from "./errors.js";
import { createAgentRunSnapshot, replayAgentRun, type AgentRunSnapshot } from "./agent-evaluation.js";
import { appliesLongContextPricing, type LongContextPricing } from "./pricing.js";
import { createRedactionPolicy, type RedactionPolicy, type RedactionPolicyOptions } from "./safety-policy.js";
import type {
  AgentRunStore,
  AgentStoreScope,
  AgentRunState,
  AgentStatus,
  AgentStep,
  AgentTelemetryEvent,
  AgentTelemetryObserver,
  JsonValue,
  ModelMessage,
  TokenUsage,
  ToolCall,
  ToolExecutionResult
} from "./types.js";

export interface TokenPricing {
  inputCostPer1kTokens?: number;
  cachedInputCostPer1kTokens?: number;
  cacheWriteCostPer1kTokens?: number;
  outputCostPer1kTokens?: number;
  totalCostPer1kTokens?: number;
  costPer1kTokens?: number;
  longContextPricing?: LongContextPricing;
  currency?: string;
}

export interface CostEstimate {
  inputCost?: number;
  outputCost?: number;
  totalCost?: number;
  currency?: string;
  usage?: TokenUsage;
}

export interface LatencySummary {
  startedAt?: number;
  finishedAt?: number;
  durationMs?: number;
}

export interface AgentTraceToolCall {
  id: string;
  name: string;
  input?: JsonValue;
}

export interface AgentTraceStep {
  index: number;
  status: AgentStep["status"];
  startedAt?: number;
  finishedAt?: number;
  durationMs?: number;
  toolCalls: AgentTraceToolCall[];
  toolResults: ToolExecutionResult[];
  usage?: TokenUsage;
  messages?: ModelMessage[];
  error?: AgentStep["error"];
}

export interface AgentTraceEvent {
  type: string;
  runId: string;
  agentId?: string;
  timestamp?: number;
  step?: number;
  status?: string;
  name?: string;
  data?: JsonValue;
}

export interface AgentTraceApproval {
  provider: string;
  id: string;
  name: string;
  serverLabel?: string;
  arguments?: string;
  rawData?: JsonValue;
}

export interface AgentTraceArtifact {
  runId: string;
  agentId?: string;
  provider: string;
  modelId: string;
  status: AgentStatus;
  startedAt?: number;
  updatedAt?: number;
  durationMs?: number;
  steps: AgentTraceStep[];
  childRuns: AgentRunState["childRuns"];
  events: AgentTraceEvent[];
  approvals: AgentTraceApproval[];
  usage?: TokenUsage;
  outputText?: string;
  outputPreview: string;
  error?: AgentRunState["error"];
  cancellationReason?: string;
}

export interface AgentTraceOptions {
  includeMessages?: boolean;
  includeToolInputs?: boolean;
  includeToolOutputs?: boolean;
  includeApprovalArguments?: boolean;
  includeOutputText?: boolean;
  outputPreviewLength?: number;
  redaction?: RedactionPolicy | RedactionPolicyOptions | false;
}

export interface AgentTraceSummary {
  runId: string;
  agentId?: string;
  provider: string;
  modelId: string;
  status: AgentStatus;
  latency: LatencySummary;
  steps: number;
  childRuns: number;
  toolCalls: number;
  toolErrors: number;
  approvals: number;
  usage?: TokenUsage;
  cost?: CostEstimate;
  error?: AgentRunState["error"];
  cancellationReason?: string;
}

export interface AgentTraceCollector {
  observer: AgentTelemetryObserver;
  getTrace(runId?: string): AgentTraceArtifact | undefined;
  getEvents(runId?: string): AgentTraceEvent[];
  reset(runId?: string): void;
}

export interface AgentTraceCollectorOptions extends AgentTraceOptions {
  maxRuns?: number;
  maxEventsPerRun?: number;
  retentionMs?: number;
  now?: () => number;
}

export interface AgentRunTreeNode {
  runId: string;
  agentId?: string;
  parentRunId?: string;
  status: AgentStatus;
  snapshot: AgentRunSnapshot;
  children: AgentRunTreeNode[];
}

export interface AgentRunTreeSnapshot {
  root: AgentRunTreeNode;
  totalRuns: number;
}

export interface HierarchicalAgentTraceNode {
  trace: AgentTraceArtifact;
  children: HierarchicalAgentTraceNode[];
}

export interface HierarchicalAgentTrace {
  root: HierarchicalAgentTraceNode;
  totalRuns: number;
}

export type AgentRunCostPricing = TokenPricing | ModelCatalog;

const isCatalog = (pricing: AgentRunCostPricing | undefined): pricing is ModelCatalog =>
  Boolean(pricing && "find" in pricing && typeof pricing.find === "function");

const cloneJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const toJsonValue = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue;

const duration = (startedAt?: number, finishedAt?: number): number | undefined =>
  startedAt !== undefined && finishedAt !== undefined ? Math.max(0, finishedAt - startedAt) : undefined;

const resolveTraceRedaction = (
  redaction: AgentTraceOptions["redaction"]
): RedactionPolicy | undefined => {
  if (redaction === false || redaction === undefined) {
    return undefined;
  }
  if ("redactJson" in redaction && typeof redaction.redactJson === "function") {
    return redaction;
  }
  return createRedactionPolicy(redaction);
};

const preview = (text: string, length = 500, redaction?: RedactionPolicy): string => {
  const redacted = redaction ? redaction.redactText(text) : text;
  return redacted.length > length ? `${redacted.slice(0, Math.max(0, length))}...` : redacted;
};

const sanitizeTraceJson = (
  value: JsonValue | undefined,
  options: Required<Pick<AgentTraceOptions,
    "includeMessages" | "includeToolInputs" | "includeToolOutputs" | "includeApprovalArguments" | "includeOutputText">>,
  redaction?: RedactionPolicy
): JsonValue | undefined => {
  if (value === undefined) {
    return undefined;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeTraceJson(item, options, redaction) as JsonValue);
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value).flatMap(([key, item]) => {
      if ((!options.includeToolInputs && key === "input") ||
          (!options.includeToolOutputs && key === "output") ||
          (!options.includeApprovalArguments && (key === "arguments" || key === "rawData")) ||
          (!options.includeMessages && (key === "messages" || key === "contextMessages")) ||
          (!options.includeOutputText && key === "outputText")) {
        return [];
      }
      return [[key, sanitizeTraceJson(item, options, redaction) as JsonValue] as const];
    });
    const sanitized = Object.fromEntries(entries) as JsonValue;
    return redaction ? redaction.redactJson(sanitized) : sanitized;
  }
  return redaction && typeof value === "string" ? redaction.redactText(value) : value;
};

const sanitizeToolResult = (
  result: ToolExecutionResult,
  includeOutput: boolean,
  redaction?: RedactionPolicy
): ToolExecutionResult => {
  const copy = cloneJson(result);
  if (!includeOutput) {
    delete copy.output;
  }
  return redaction ? redaction.redactJson(copy as unknown as JsonValue) as unknown as ToolExecutionResult : copy;
};

const toTraceToolCall = (toolCall: ToolCall, includeInput: boolean): AgentTraceToolCall => ({
  id: toolCall.id,
  name: toolCall.name,
  ...(includeInput ? { input: cloneJson(toolCall.input) } : {})
});

const getToolCallsFromMessages = (messages: ModelMessage[], includeInput: boolean): AgentTraceToolCall[] =>
  messages.flatMap((message) =>
    message.parts.flatMap((part) =>
      part.type === "tool-call" ? [toTraceToolCall(part.toolCall, includeInput)] : []
    )
  );

const stepUsage = (step: AgentStep): TokenUsage | undefined => step.response?.usage;

const normalizeUsage = (usage: TokenUsage | undefined): TokenUsage | undefined =>
  usage && Object.values(usage).some((value) => value !== undefined) ? { ...usage } : undefined;

const serializeEventData = (event: AgentTelemetryEvent): JsonValue | undefined => {
  if (event.type === "run-start") {
    return { provider: event.provider, modelId: event.modelId, maxSteps: event.maxSteps };
  }
  if (event.type === "step-start") {
    return { stepIndex: event.stepIndex };
  }
  if (event.type === "step-finish") {
    return { status: event.step.status, toolResults: event.step.toolResults.length };
  }
  if (event.type === "approval-request") {
    return toJsonValue(event.approval);
  }
  if (event.type === "approval-resolved") {
    return toJsonValue(event.approval);
  }
  if (event.type === "tool-approval") {
    return toJsonValue({
      toolCall: event.toolCall,
      approved: event.approved,
      reason: event.reason,
      metadata: event.metadata
    });
  }
  if (event.type === "memory-loaded") {
    return { messageCount: event.messageCount };
  }
  if (event.type === "guardrail-triggered") {
    return toJsonValue({ stage: event.stage, reason: event.reason, metadata: event.metadata });
  }
  if (event.type === "state-saved") {
    return { status: event.status };
  }
  if (event.type === "handoff") {
    return toJsonValue(event.handoff);
  }
  if (event.type === "subagent-start") {
    return toJsonValue({ childAgentId: event.childAgentId, toolName: event.toolName });
  }
  if (event.type === "subagent-finish") {
    return toJsonValue(event.childRun);
  }
  if (event.type === "run-finish") {
    return { status: event.status, currentStep: event.state.currentStep };
  }
  return undefined;
};

const toTraceEvent = (event: AgentTelemetryEvent): AgentTraceEvent => ({
  type: event.type,
  runId: event.runId,
  agentId: event.agentId,
  timestamp: Date.now(),
  step:
    event.type === "step-start"
      ? event.stepIndex
      : event.type === "step-finish"
        ? event.step.index
        : undefined,
  status:
    event.type === "run-finish" || event.type === "state-saved"
      ? event.status
      : event.type === "step-finish"
        ? event.step.status
        : undefined,
  name:
    event.type === "approval-request"
      ? event.approval.name
      : event.type === "tool-approval"
        ? event.toolCall.name
        : event.type === "subagent-start"
          ? event.toolName
          : event.type === "subagent-finish"
            ? event.childRun.toolName
        : undefined,
  data: serializeEventData(event)
});

const replayEvents = (state: AgentRunState): AgentTraceEvent[] =>
  replayAgentRun(state).timeline.map((event) => ({
    type: event.type,
    runId: state.runId,
    agentId: state.agentId,
    timestamp:
      event.type === "run-start"
        ? event.startedAt
        : event.type === "step-start"
          ? event.startedAt
          : event.type === "step-finish"
            ? event.finishedAt
            : event.type === "run-finish"
              ? event.finishedAt
              : undefined,
    step: "step" in event ? event.step : undefined,
    status: "status" in event ? event.status : undefined,
    name:
      event.type === "tool-call"
        ? event.toolCall.name
        : event.type === "tool-result"
          ? event.result.toolName
          : event.type === "subagent-run"
            ? event.childRun.toolName
          : event.type === "approval-request"
            ? event.approval.name
            : undefined,
    data: cloneJson(event as unknown as JsonValue)
  }));

const stateToTrace = (
  state: AgentRunState,
  options: AgentTraceOptions = {},
  events = replayEvents(state)
): AgentTraceArtifact => {
  const includeMessages = options.includeMessages ?? false;
  const includeToolInputs = options.includeToolInputs ?? false;
  const includeToolOutputs = options.includeToolOutputs ?? false;
  const includeApprovalArguments = options.includeApprovalArguments ?? false;
  const includeOutputText = options.includeOutputText ?? false;
  const redaction = resolveTraceRedaction(options.redaction);
  const sanitizationOptions = {
    includeMessages,
    includeToolInputs,
    includeToolOutputs,
    includeApprovalArguments,
    includeOutputText
  };

  return {
    runId: state.runId,
    agentId: state.agentId,
    provider: state.provider,
    modelId: state.modelId,
    status: state.status,
    startedAt: state.startedAt,
    updatedAt: state.updatedAt,
    durationMs: duration(state.startedAt, state.updatedAt),
    steps: state.steps.map((step) => ({
      index: step.index,
      status: step.status,
      startedAt: step.startedAt,
      finishedAt: step.finishedAt,
      durationMs: duration(step.startedAt, step.finishedAt),
      toolCalls: getToolCallsFromMessages(step.response?.messages ?? [], includeToolInputs),
      toolResults: step.toolResults.map((result) => sanitizeToolResult(result, includeToolOutputs, redaction)),
      usage: normalizeUsage(stepUsage(step)),
      ...(includeMessages
        ? { messages: redaction
            ? redaction.redactMessages(cloneJson(step.response?.messages ?? []))
            : cloneJson(step.response?.messages ?? []) }
        : {}),
      error: step.error
        ? sanitizeTraceJson(step.error as unknown as JsonValue, sanitizationOptions, redaction) as AgentStep["error"]
        : undefined
    })),
    childRuns: sanitizeTraceJson(
      cloneJson(state.childRuns ?? []) as unknown as JsonValue,
      sanitizationOptions,
      redaction
    ) as AgentRunState["childRuns"],
    events: events.map((event) => ({
      ...event,
      data: sanitizeTraceJson(event.data, sanitizationOptions, redaction)
    })),
    approvals: state.pendingApprovals.map((approval) => ({
      provider: approval.provider,
      id: approval.id,
      name: approval.name,
      serverLabel: approval.serverLabel,
      ...(includeApprovalArguments
        ? {
            arguments: redaction ? redaction.redactText(approval.arguments) : approval.arguments,
            rawData: sanitizeTraceJson(approval.rawData, sanitizationOptions, redaction)
          }
        : {})
    })),
    usage: normalizeUsage(state.usage),
    outputText: includeOutputText
      ? (redaction ? redaction.redactText(state.outputText) : state.outputText)
      : undefined,
    outputPreview: preview(state.outputText, options.outputPreviewLength, redaction),
    error: state.error
      ? sanitizeTraceJson(state.error as unknown as JsonValue, sanitizationOptions, redaction) as AgentRunState["error"]
      : undefined,
    cancellationReason: state.cancellationReason
      ? (redaction ? redaction.redactText(state.cancellationReason) : state.cancellationReason)
      : undefined
  };
};

export const createAgentTraceArtifact = (
  state: AgentRunState,
  options: AgentTraceOptions = {}
): AgentTraceArtifact => stateToTrace(state, options);

export const createProductionTraceOptions = (options: AgentTraceOptions = {}): AgentTraceOptions => ({
  includeMessages: false,
  includeToolInputs: false,
  includeToolOutputs: false,
  includeApprovalArguments: false,
  includeOutputText: false,
  outputPreviewLength: 500,
  redaction: { includeEmails: true },
  ...options
});

const requireParentLookup = (store: AgentRunStore) => {
  if (!store.findByParentRunId) {
    throw new ValidationError('The agent run "store" must implement "findByParentRunId()" to build hierarchical agent traces.');
  }
};

const loadChildren = async (store: AgentRunStore, state: AgentRunState) => {
  const children = await store.findByParentRunId?.(state.runId, state.scope) ?? [];
  return children.filter(child => child.parentRunId === state.runId &&
    child.scope?.tenantId === state.scope?.tenantId &&
    child.scope?.namespace === state.scope?.namespace &&
    child.scope?.userId === state.scope?.userId);
};

const buildTreeNode = async (
  store: AgentRunStore,
  state: AgentRunState,
  visited: Set<string>
): Promise<AgentRunTreeNode> => {
  const childStates = await loadChildren(store, state);
  const children: AgentRunTreeNode[] = [];
  for (const childState of childStates) {
    if (visited.has(childState.runId)) continue;
    visited.add(childState.runId);
    children.push(await buildTreeNode(store, childState, visited));
  }

  return {
    runId: state.runId,
    agentId: state.agentId,
    parentRunId: state.parentRunId,
    status: state.status,
    snapshot: createAgentRunSnapshot(state),
    children
  };
};

interface TreeCountNode {
  children: TreeCountNode[];
}

const countTreeNodes = (node: TreeCountNode): number =>
  1 + node.children.reduce((total, child) => total + countTreeNodes(child), 0);

export const createAgentRunTreeSnapshot = async (
  store: AgentRunStore,
  runId: string,
  scope?: AgentStoreScope
): Promise<AgentRunTreeSnapshot | undefined> => {
  requireParentLookup(store);
  const rootState = await store.load(runId, scope);
  if (!rootState) {
    return undefined;
  }

  const root = await buildTreeNode(store, rootState, new Set([rootState.runId]));
  return {
    root,
    totalRuns: countTreeNodes(root)
  };
};

const buildTraceNode = async (
  store: AgentRunStore,
  state: AgentRunState,
  options: AgentTraceOptions,
  visited: Set<string>
): Promise<HierarchicalAgentTraceNode> => {
  const childStates = await loadChildren(store, state);
  const children: HierarchicalAgentTraceNode[] = [];
  for (const childState of childStates) {
    if (visited.has(childState.runId)) continue;
    visited.add(childState.runId);
    children.push(await buildTraceNode(store, childState, options, visited));
  }

  return {
    trace: createAgentTraceArtifact(state, options),
    children
  };
};

export const createHierarchicalAgentTrace = async (
  store: AgentRunStore,
  runId: string,
  options: AgentTraceOptions = {},
  scope?: AgentStoreScope
): Promise<HierarchicalAgentTrace | undefined> => {
  requireParentLookup(store);
  const rootState = await store.load(runId, scope);
  if (!rootState) {
    return undefined;
  }

  const root = await buildTraceNode(store, rootState, options, new Set([rootState.runId]));
  return {
    root,
    totalRuns: countTreeNodes(root)
  };
};

/**
 * Estimates token cost for traces and other usage reports.
 * Cached input and cache writes are clamped so they fit in `inputTokens`.
 * A lifetime split is priced when its counters equal that clamped write count.
 * When they do not, the clamped writes use the catalog cache-write rate.
 * Malformed lifetime counters still raise `ValidationError`.
 * `calculateModelCost` rejects cache tokens that exceed input and a split that
 * does not match `cacheWriteTokens`.
 */
export const estimateTokenCost = (
  usage: TokenUsage | undefined,
  pricing?: TokenPricing
): CostEstimate => {
  const normalizedUsage = normalizeUsage(usage);
  if (!normalizedUsage || !pricing) {
    return {
      currency: pricing?.currency,
      usage: normalizedUsage
    };
  }

  const inputRate = pricing.inputCostPer1kTokens ?? pricing.costPer1kTokens ?? pricing.totalCostPer1kTokens;
  const cachedInputRate = pricing.cachedInputCostPer1kTokens ?? inputRate;
  const cacheWriteRate = pricing.cacheWriteCostPer1kTokens ?? inputRate;
  const outputRate = pricing.outputCostPer1kTokens ?? pricing.costPer1kTokens ?? pricing.totalCostPer1kTokens;
  const totalRate = pricing.totalCostPer1kTokens ?? pricing.costPer1kTokens;
  const longContext =
    normalizedUsage.inputTokens !== undefined &&
    pricing.longContextPricing !== undefined &&
    appliesLongContextPricing(normalizedUsage.inputTokens, pricing.longContextPricing);
  const inputMultiplier = longContext
    ? pricing.longContextPricing?.inputMultiplier ?? 1
    : 1;
  const outputMultiplier = longContext
    ? pricing.longContextPricing?.outputMultiplier ?? 1
    : 1;
  const inputCost = (() => {
    if (inputRate === undefined || normalizedUsage.inputTokens === undefined) {
      return undefined;
    }

    const inputTokens = Math.max(0, normalizedUsage.inputTokens);
    const cachedInputTokens = Math.min(
      inputTokens,
      Math.max(0, normalizedUsage.cachedInputTokens ?? 0)
    );
    const reportedDetails = normalizedUsage.cacheWriteTokensDetails
      ? readCacheWriteTokensDetails(normalizedUsage.cacheWriteTokensDetails)
      : undefined;
    const reportedWriteTokens = Math.max(
      0,
      reportedDetails
        ? normalizedUsage.cacheWriteTokens ??
          (reportedDetails.ttl30mTokens ?? 0) + (reportedDetails.ttl12hTokens ?? 0)
        : normalizedUsage.cacheWriteTokens ?? 0
    );
    const cacheWriteTokens = Math.min(inputTokens - cachedInputTokens, reportedWriteTokens);
    const detailsMatch = reportedDetails !== undefined &&
      (reportedDetails.ttl30mTokens ?? 0) + (reportedDetails.ttl12hTokens ?? 0) === cacheWriteTokens;
    const uncachedInputTokens = inputTokens - cachedInputTokens - cacheWriteTokens;
    const cacheWriteCost = detailsMatch && reportedDetails
      ? priceCacheWriteLifetimes({
          cacheWriteTokens,
          details: reportedDetails,
          cacheWriteRatePer1kTokens: pricing.cacheWriteCostPer1kTokens ?? inputRate,
          inputRatePer1kTokens: inputRate,
          inputMultiplier
        })
      : undefined;
    if (cacheWriteCost && !cacheWriteCost.ok) return undefined;

    return (
      inputMultiplier * (
        (uncachedInputTokens / 1000) * inputRate +
        (cachedInputTokens / 1000) * (cachedInputRate ?? inputRate)
      ) +
      (cacheWriteCost
        ? cacheWriteCost.price.amount
        : inputMultiplier * (cacheWriteTokens / 1000) * (cacheWriteRate ?? inputRate))
    );
  })();
  const outputCost =
    outputRate !== undefined && normalizedUsage.outputTokens !== undefined
      ? outputMultiplier * (normalizedUsage.outputTokens / 1000) * outputRate
      : undefined;
  const totalCost =
    inputCost !== undefined || outputCost !== undefined
      ? (inputCost ?? 0) + (outputCost ?? 0)
      : totalRate !== undefined && normalizedUsage.totalTokens !== undefined
        ? (normalizedUsage.totalTokens / 1000) * totalRate
        : undefined;

  return {
    inputCost,
    outputCost,
    totalCost,
    currency: pricing.currency,
    usage: normalizedUsage
  };
};

const usageFromStateOrTrace = (stateOrTrace: AgentRunState | AgentTraceArtifact): TokenUsage | undefined =>
  stateOrTrace.usage;

const resolvePricing = (
  stateOrTrace: AgentRunState | AgentTraceArtifact,
  pricing?: AgentRunCostPricing
): TokenPricing | undefined => {
  if (!pricing) {
    return undefined;
  }
  if (!isCatalog(pricing)) {
    return pricing;
  }

  const entry = pricing.find(stateOrTrace.provider, stateOrTrace.modelId);
  if (
    entry?.costPer1kTokens === undefined &&
    entry?.inputCostPer1kTokens === undefined &&
    entry?.cachedInputCostPer1kTokens === undefined &&
    entry?.cacheWriteCostPer1kTokens === undefined &&
    entry?.outputCostPer1kTokens === undefined &&
    entry?.longContextPricing === undefined
  ) {
    return undefined;
  }

  return {
    inputCostPer1kTokens: entry.inputCostPer1kTokens,
    cachedInputCostPer1kTokens: entry.cachedInputCostPer1kTokens,
    cacheWriteCostPer1kTokens: entry.cacheWriteCostPer1kTokens,
    outputCostPer1kTokens: entry.outputCostPer1kTokens,
    costPer1kTokens: entry.costPer1kTokens,
    longContextPricing: entry.longContextPricing
  };
};

export const estimateAgentRunCost = (
  stateOrTrace: AgentRunState | AgentTraceArtifact,
  pricing?: AgentRunCostPricing
): CostEstimate => estimateTokenCost(usageFromStateOrTrace(stateOrTrace), resolvePricing(stateOrTrace, pricing));

export const summarizeAgentTrace = (
  trace: AgentTraceArtifact,
  options: { pricing?: AgentRunCostPricing } = {}
): AgentTraceSummary => {
  const toolResults = trace.steps.flatMap((step) => step.toolResults);
  return {
    runId: trace.runId,
    agentId: trace.agentId,
    provider: trace.provider,
    modelId: trace.modelId,
    status: trace.status,
    latency: {
      startedAt: trace.startedAt,
      finishedAt: trace.updatedAt,
      durationMs: trace.durationMs
    },
    steps: trace.steps.length,
    childRuns: trace.childRuns?.length ?? 0,
    toolCalls: trace.steps.reduce((total, step) => total + step.toolCalls.length, 0),
    toolErrors: toolResults.filter((result) => result.isError).length,
    approvals: trace.approvals.length,
    usage: trace.usage,
    cost: estimateAgentRunCost(trace, options.pricing),
    error: trace.error,
    cancellationReason: trace.cancellationReason
  };
};

const positiveCollectorLimit = (value: number | undefined, fallback: number, name: string) => {
  const resolved = value ?? fallback;
  if (!Number.isSafeInteger(resolved) || resolved <= 0) {
    throw new ValidationError(`The trace collector "${name}" option must be a positive safe integer.`);
  }
  return resolved;
};

export const createAgentTraceCollector = (options: AgentTraceCollectorOptions = {}): AgentTraceCollector => {
  const events = new Map<string, AgentTraceEvent[]>();
  const traces = new Map<string, AgentTraceArtifact>();
  const lastSeen = new Map<string, number>();
  const maxRuns = positiveCollectorLimit(options.maxRuns, 1_000, "maxRuns");
  const maxEventsPerRun = positiveCollectorLimit(options.maxEventsPerRun, 1_000, "maxEventsPerRun");
  const retentionMs = positiveCollectorLimit(options.retentionMs, 24 * 60 * 60 * 1_000, "retentionMs");
  const now = options.now ?? Date.now;
  let latestRunId: string | undefined;

  const removeRun = (runId: string) => {
    events.delete(runId);
    traces.delete(runId);
    lastSeen.delete(runId);
    if (latestRunId === runId) {
      latestRunId = undefined;
    }
  };

  const enforceRetention = () => {
    const cutoff = now() - retentionMs;
    for (const [runId, seenAt] of lastSeen) {
      if (seenAt < cutoff) {
        removeRun(runId);
      }
    }
    while (lastSeen.size > maxRuns) {
      const oldestRunId = lastSeen.keys().next().value as string | undefined;
      if (!oldestRunId) {
        break;
      }
      removeRun(oldestRunId);
    }
  };

  const appendEvent = (event: AgentTraceEvent) => {
    latestRunId = event.runId;
    const seenAt = now();
    lastSeen.delete(event.runId);
    lastSeen.set(event.runId, seenAt);
    events.set(
      event.runId,
      [...(events.get(event.runId) ?? []), event].slice(-maxEventsPerRun)
    );
    enforceRetention();
  };

  return {
    observer: async (event) => {
      const traceEvent = toTraceEvent(event);
      appendEvent(traceEvent);
      if (event.type === "run-finish") {
        traces.set(event.runId, stateToTrace(event.state, options, events.get(event.runId) ?? [traceEvent]));
      }
    },
    getTrace(runId) {
      enforceRetention();
      return traces.get(runId ?? latestRunId ?? "");
    },
    getEvents(runId) {
      enforceRetention();
      if (runId) {
        return [...(events.get(runId) ?? [])];
      }
      return [...events.values()].flat();
    },
    reset(runId) {
      if (runId) {
        removeRun(runId);
        return;
      }
      events.clear();
      traces.clear();
      lastSeen.clear();
      latestRunId = undefined;
    }
  };
};

export const createProductionTraceCollector = (options: AgentTraceCollectorOptions = {}): AgentTraceCollector =>
  createAgentTraceCollector(createProductionTraceOptions(options));
