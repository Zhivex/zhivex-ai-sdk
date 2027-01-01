import { createAgentRunStateMigrationChain, UNVERSIONED_AGENT_RUN_STATE } from "./agent-state-migrations.js";
import { ValidationError } from "./errors.js";
import type { AgentRunState } from "./types.js";

export const AGENT_RUN_STATE_SCHEMA_VERSION = 1 as const;

export type AgentRunStateMigrationTarget = typeof AGENT_RUN_STATE_SCHEMA_VERSION;

type UnknownRecord = Record<string, unknown>;

const AGENT_STATUSES = new Set([
  "queued",
  "running",
  "completed",
  "suspended",
  "waiting_approval",
  "cancel_requested",
  "failed",
  "cancelled",
  "timed_out"
]);
const STEP_STATUSES = new Set(["running", "completed", "suspended", "waiting_approval", "failed"]);
const FINISH_REASONS = new Set(["stop", "length", "tool-calls", "content-filter", "refusal", "error", "unknown"]);
const MESSAGE_ROLES = new Set(["system", "user", "assistant", "tool"]);
const TOKEN_FIELDS = [
  "inputTokens",
  "cachedInputTokens",
  "cacheWriteTokens",
  "outputTokens",
  "reasoningTokens",
  "totalTokens"
] as const;

const invalid = (path: string, expectation: string): never => {
  throw new ValidationError(`AgentRunState ${path} ${expectation}.`);
};

const record = (value: unknown, path: string): UnknownRecord => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return invalid(path, "must be an object");
  }
  return value as UnknownRecord;
};

const string = (value: unknown, path: string, allowEmpty = false): string => {
  if (typeof value !== "string" || (!allowEmpty && value.length === 0)) {
    return invalid(path, `must be ${allowEmpty ? "a string" : "a non-empty string"}`);
  }
  return value;
};

const optionalString = (value: unknown, path: string, allowEmpty = false) => {
  if (value !== undefined) string(value, path, allowEmpty);
};

const sha256 = (value: unknown, path: string) => {
  const digest = string(value, path);
  if (!/^sha256:[0-9a-f]{64}$/.test(digest)) {
    invalid(path, "must be a canonical sha256 digest");
  }
};

const finiteNumber = (value: unknown, path: string, minimum?: number) => {
  if (typeof value !== "number" || !Number.isFinite(value) || (minimum !== undefined && value < minimum)) {
    invalid(path, `must be a finite number${minimum === undefined ? "" : ` greater than or equal to ${minimum}`}`);
  }
};

const integer = (value: unknown, path: string, minimum = 0) => {
  if (!Number.isSafeInteger(value) || (value as number) < minimum) {
    invalid(path, `must be a safe integer greater than or equal to ${minimum}`);
  }
};

const optionalBoolean = (value: unknown, path: string) => {
  if (value !== undefined && typeof value !== "boolean") invalid(path, "must be a boolean");
};

const array = (value: unknown, path: string): unknown[] => {
  if (!Array.isArray(value)) return invalid(path, "must be an array");
  return value;
};

const jsonValue = (value: unknown, path: string, allowUndefinedProperties = false, seen = new Set<object>()): void => {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) invalid(path, "must contain only finite JSON numbers");
    return;
  }
  if (!value || typeof value !== "object") invalid(path, "must be JSON-compatible");
  const objectValue = value as object;
  if (seen.has(objectValue)) invalid(path, "must not contain circular references");
  seen.add(objectValue);
  if (Array.isArray(objectValue)) {
    objectValue.forEach((entry, index) => jsonValue(entry, `${path}[${index}]`, allowUndefinedProperties, seen));
  } else {
    for (const [key, entry] of Object.entries(objectValue)) {
      if (entry === undefined && allowUndefinedProperties) continue;
      jsonValue(entry, `${path}.${key}`, allowUndefinedProperties, seen);
    }
  }
  seen.delete(objectValue);
};

const optionalMetadata = (value: unknown, path: string) => {
  if (value === undefined) return;
  record(value, path);
  jsonValue(value, path);
};

const providerToolCallErrorReasons = new Set([
  "empty_arguments",
  "invalid_json",
  "arguments_too_large",
  "incomplete_arguments",
  "inconsistent_metadata",
  "response_failed",
  "response_incomplete",
  "stream_truncated"
]);

const agentRunError = (value: unknown, path: string) => {
  const current = record(value, path);
  string(current.message, `${path}.message`);
  optionalString(current.diagnosticCode, `${path}.diagnosticCode`);
  if (current.category !== undefined && current.category !== "provider-tool-call") {
    invalid(`${path}.category`, 'must be "provider-tool-call"');
  }
  optionalString(current.provider, `${path}.provider`);
  optionalString(current.transport, `${path}.transport`);
  if (current.reason !== undefined && !providerToolCallErrorReasons.has(string(current.reason, `${path}.reason`))) {
    invalid(`${path}.reason`, "must be a supported provider tool-call reason");
  }
  optionalBoolean(current.retryable, `${path}.retryable`);
  optionalBoolean(current.effectsPossible, `${path}.effectsPossible`);
  optionalBoolean(current.usageComplete, `${path}.usageComplete`);
  usage(current.confirmedUsage, `${path}.confirmedUsage`);
  if (current.providerRequestCount !== undefined) integer(current.providerRequestCount, `${path}.providerRequestCount`);
};

const scope = (value: unknown, path: string) => {
  if (value === undefined) return;
  const current = record(value, path);
  string(current.tenantId, `${path}.tenantId`);
  optionalString(current.userId, `${path}.userId`);
  optionalString(current.namespace, `${path}.namespace`);
};

const toolCall = (value: unknown, path: string) => {
  const call = record(value, path);
  string(call.id, `${path}.id`);
  string(call.name, `${path}.name`);
  jsonValue(call.input, `${path}.input`);
  optionalMetadata(call.providerMetadata, `${path}.providerMetadata`);
};

const toolResult = (value: unknown, path: string) => {
  const result = record(value, path);
  string(result.toolCallId, `${path}.toolCallId`);
  string(result.toolName, `${path}.toolName`);
  if (typeof result.isError !== "boolean") invalid(`${path}.isError`, "must be a boolean");
  if (result.output !== undefined) jsonValue(result.output, `${path}.output`);
  if (result.error !== undefined) {
    const error = record(result.error, `${path}.error`);
    string(error.message, `${path}.error.message`);
  }
  optionalMetadata(result.providerMetadata, `${path}.providerMetadata`);
};

const message = (value: unknown, path: string) => {
  const current = record(value, path);
  if (!MESSAGE_ROLES.has(current.role as string)) invalid(`${path}.role`, "must be a supported message role");
  array(current.parts, `${path}.parts`).forEach((partValue, index) => {
    const partPath = `${path}.parts[${index}]`;
    const part = record(partValue, partPath);
    switch (part.type) {
      case "text":
        string(part.text, `${partPath}.text`, true);
        optionalMetadata(part.providerMetadata, `${partPath}.providerMetadata`);
        break;
      case "image":
        string(part.image, `${partPath}.image`);
        optionalString(part.mediaType, `${partPath}.mediaType`);
        optionalMetadata(part.providerMetadata, `${partPath}.providerMetadata`);
        break;
      case "audio":
        string(part.data, `${partPath}.data`, true);
        string(part.mediaType, `${partPath}.mediaType`);
        optionalString(part.filename, `${partPath}.filename`, true);
        optionalString(part.format, `${partPath}.format`, true);
        optionalString(part.transcript, `${partPath}.transcript`, true);
        optionalMetadata(part.providerMetadata, `${partPath}.providerMetadata`);
        break;
      case "file":
        string(part.data, `${partPath}.data`, true);
        string(part.mediaType, `${partPath}.mediaType`);
        optionalString(part.filename, `${partPath}.filename`, true);
        optionalMetadata(part.providerMetadata, `${partPath}.providerMetadata`);
        break;
      case "tool-call":
        toolCall(part.toolCall, `${partPath}.toolCall`);
        break;
      case "tool-result":
        toolResult(part.toolResult, `${partPath}.toolResult`);
        break;
      case "provider-data":
        string(part.provider, `${partPath}.provider`);
        jsonValue(part.data, `${partPath}.data`);
        break;
      default:
        invalid(`${partPath}.type`, "must be a supported content part type");
    }
  });
};

const messages = (value: unknown, path: string) => {
  array(value, path).forEach((entry, index) => message(entry, `${path}[${index}]`));
};

const usage = (value: unknown, path: string) => {
  if (value === undefined) return;
  const current = record(value, path);
  for (const field of TOKEN_FIELDS) {
    if (current[field] !== undefined) integer(current[field], `${path}.${field}`);
  }
  if (current.cacheWriteTokensDetails !== undefined) {
    const details = record(current.cacheWriteTokensDetails, `${path}.cacheWriteTokensDetails`);
    for (const field of ["ttl30mTokens", "ttl12hTokens"] as const) {
      if (details[field] !== undefined) integer(details[field], `${path}.cacheWriteTokensDetails.${field}`);
    }
  }
  if (current.speed !== undefined && current.speed !== "standard" && current.speed !== "fast") {
    invalid(`${path}.speed`, 'must be "standard" or "fast"');
  }
};

const finishReason = (value: unknown, path: string) => {
  if (value !== undefined && !FINISH_REASONS.has(value as string)) invalid(path, "must be a supported finish reason");
};

const request = (value: unknown, path: string) => {
  const current = record(value, path);
  if (current.messageOffset !== undefined) integer(current.messageOffset, `${path}.messageOffset`);
  messages(current.messages, `${path}.messages`);
  if (current.toolChoice !== undefined) {
    if (!["auto", "none", "required"].includes(current.toolChoice as string)) {
      const choice = record(current.toolChoice, `${path}.toolChoice`);
      if (choice.type !== "tool") invalid(`${path}.toolChoice.type`, 'must be "tool"');
      string(choice.toolName, `${path}.toolChoice.toolName`);
    }
  }
  if (current.toolExecution !== undefined) {
    const execution = record(current.toolExecution, `${path}.toolExecution`);
    optionalBoolean(execution.parallel, `${path}.toolExecution.parallel`);
    if (execution.maxConcurrency !== undefined) integer(execution.maxConcurrency, `${path}.toolExecution.maxConcurrency`, 1);
    if (execution.timeoutMs !== undefined) finiteNumber(execution.timeoutMs, `${path}.toolExecution.timeoutMs`, 0);
    optionalBoolean(execution.stopOnError, `${path}.toolExecution.stopOnError`);
  }
  if (current.temperature !== undefined) finiteNumber(current.temperature, `${path}.temperature`);
  if (current.maxTokens !== undefined) integer(current.maxTokens, `${path}.maxTokens`);
  if (current.timeoutMs !== undefined) finiteNumber(current.timeoutMs, `${path}.timeoutMs`, 0);
  if (current.maxRetries !== undefined) integer(current.maxRetries, `${path}.maxRetries`);
  if (current.retryBackoffMs !== undefined) finiteNumber(current.retryBackoffMs, `${path}.retryBackoffMs`, 0);
  if (current.reasoning !== undefined) jsonValue(current.reasoning, `${path}.reasoning`, true);
  if (current.providerOptions !== undefined) jsonValue(current.providerOptions, `${path}.providerOptions`, true);
};

const step = (value: unknown, path: string) => {
  const current = record(value, path);
  integer(current.index, `${path}.index`, 1);
  if (!STEP_STATUSES.has(current.status as string)) invalid(`${path}.status`, "must be a supported step status");
  if (current.startedAt !== undefined) finiteNumber(current.startedAt, `${path}.startedAt`, 0);
  if (current.finishedAt !== undefined) finiteNumber(current.finishedAt, `${path}.finishedAt`, 0);
  if (
    typeof current.startedAt === "number" &&
    typeof current.finishedAt === "number" &&
    current.finishedAt < current.startedAt
  ) {
    invalid(`${path}.finishedAt`, "must not precede startedAt");
  }
  request(current.request, `${path}.request`);
  if (current.response !== undefined) {
    const response = record(current.response, `${path}.response`);
    messages(response.messages, `${path}.response.messages`);
    optionalString(response.text, `${path}.response.text`, true);
    finishReason(response.finishReason, `${path}.response.finishReason`);
    optionalString(response.providerFinishReason, `${path}.response.providerFinishReason`, true);
    usage(response.usage, `${path}.response.usage`);
    if (response.providerRequestCount !== undefined) integer(response.providerRequestCount, `${path}.response.providerRequestCount`, 1);
  }
  array(current.toolResults, `${path}.toolResults`).forEach((entry, index) => toolResult(entry, `${path}.toolResults[${index}]`));
  if (current.error !== undefined) {
    agentRunError(current.error, `${path}.error`);
  }
};

const approval = (value: unknown, path: string) => {
  const current = record(value, path);
  if (
    current.kind !== undefined &&
    current.kind !== "provider" &&
    current.kind !== "local-tool" &&
    current.kind !== "subagent"
  ) {
    invalid(`${path}.kind`, 'must be "provider", "local-tool", or "subagent"');
  }
  string(current.provider, `${path}.provider`);
  string(current.id, `${path}.id`);
  string(current.name, `${path}.name`);
  string(current.arguments, `${path}.arguments`, true);
  optionalString(current.serverLabel, `${path}.serverLabel`, true);
  optionalString(current.toolCallId, `${path}.toolCallId`);
  if (current.step !== undefined) integer(current.step, `${path}.step`);
  optionalString(current.inputDigest, `${path}.inputDigest`);
  optionalString(current.toolVersion, `${path}.toolVersion`);
  optionalString(current.signature, `${path}.signature`);
  optionalString(current.childRunId, `${path}.childRunId`);
  optionalString(current.childAgentId, `${path}.childAgentId`);
  optionalString(current.childApprovalRequestId, `${path}.childApprovalRequestId`);
  if (current.kind === "subagent") {
    string(current.childRunId, `${path}.childRunId`);
    string(current.childApprovalRequestId, `${path}.childApprovalRequestId`);
  }
  jsonValue(current.rawData, `${path}.rawData`);
};

const approvalResolution = (value: unknown, path: string) => {
  const current = record(value, path);
  string(current.requestId, `${path}.requestId`);
  if (current.kind !== "provider" && current.kind !== "local-tool" && current.kind !== "subagent") {
    invalid(`${path}.kind`, 'must be "provider", "local-tool", or "subagent"');
  }
  string(current.provider, `${path}.provider`);
  if (typeof current.approve !== "boolean") invalid(`${path}.approve`, "must be a boolean");
  optionalString(current.reason, `${path}.reason`, true);
  optionalString(current.toolCallId, `${path}.toolCallId`);
  if (current.step !== undefined) integer(current.step, `${path}.step`);
  optionalString(current.inputDigest, `${path}.inputDigest`);
  optionalString(current.toolVersion, `${path}.toolVersion`);
  optionalString(current.signature, `${path}.signature`);
  optionalString(current.childRunId, `${path}.childRunId`);
  optionalString(current.childAgentId, `${path}.childAgentId`);
  optionalString(current.childApprovalRequestId, `${path}.childApprovalRequestId`);
  if (current.kind === "subagent") {
    string(current.childRunId, `${path}.childRunId`);
    string(current.childApprovalRequestId, `${path}.childApprovalRequestId`);
  }
  finiteNumber(current.resolvedAt, `${path}.resolvedAt`, 0);
};

const handoff = (value: unknown, path: string) => {
  if (value === undefined) return;
  const current = record(value, path);
  string(current.id, `${path}.id`);
  string(current.fromRunId, `${path}.fromRunId`);
  scope(current.scope, `${path}.scope`);
  optionalString(current.fromAgentId, `${path}.fromAgentId`);
  optionalString(current.toAgentId, `${path}.toAgentId`);
  string(current.summary, `${path}.summary`, true);
  messages(current.contextMessages, `${path}.contextMessages`);
  optionalMetadata(current.metadata, `${path}.metadata`);
};

const childRun = (value: unknown, path: string) => {
  const current = record(value, path);
  string(current.runId, `${path}.runId`);
  optionalString(current.agentId, `${path}.agentId`);
  optionalString(current.parentRunId, `${path}.parentRunId`);
  optionalString(current.toolName, `${path}.toolName`);
  optionalString(current.toolCallId, `${path}.toolCallId`);
  if (!AGENT_STATUSES.has(current.status as string)) invalid(`${path}.status`, "must be a supported agent status");
  string(current.outputText, `${path}.outputText`, true);
  integer(current.steps, `${path}.steps`);
  integer(current.toolCalls, `${path}.toolCalls`);
  integer(current.toolErrors, `${path}.toolErrors`);
  usage(current.usage, `${path}.usage`);
  optionalBoolean(current.unknownProviderUsage, `${path}.unknownProviderUsage`);
  if (current.unknownCompactionUsage !== undefined && typeof current.unknownCompactionUsage !== "boolean") invalid(`${path}.unknownCompactionUsage`, "must be a boolean");
  if (current.startedAt !== undefined) finiteNumber(current.startedAt, `${path}.startedAt`, 0);
  if (current.updatedAt !== undefined) finiteNumber(current.updatedAt, `${path}.updatedAt`, 0);
  if (current.error !== undefined) agentRunError(current.error, `${path}.error`);
  optionalMetadata(current.metadata, `${path}.metadata`);
  if (current.childRuns !== undefined) {
    array(current.childRuns, `${path}.childRuns`).forEach((entry, index) => childRun(entry, `${path}.childRuns[${index}]`));
  }
  if (current.resumeState !== undefined) {
    jsonValue(current.resumeState, `${path}.resumeState`, true);
    validateAgentRunState(current.resumeState);
  }
};

const harness = (value: unknown, path: string) => {
  if (value === undefined) return;
  const current = record(value, path);
  if (current.schemaVersion !== 1) invalid(`${path}.schemaVersion`, "must be 1");
  string(current.id, `${path}.id`);
  string(current.version, `${path}.version`);
  sha256(current.fingerprint, `${path}.fingerprint`);
  if (current.algorithm !== "sha256") invalid(`${path}.algorithm`, 'must be "sha256"');
};

const executionEnvironment = (value: unknown, path: string) => {
  if (value === undefined) return;
  const current = record(value, path);
  string(current.environmentId, `${path}.environmentId`);
  optionalString(current.environmentVersion, `${path}.environmentVersion`);
  sha256(current.fingerprint, `${path}.fingerprint`);
  optionalString(current.workspaceId, `${path}.workspaceId`);
};

const compaction = (value: unknown, path: string) => {
  const current = record(value, path);
  string(current.id, `${path}.id`);
  integer(current.beforeStep, `${path}.beforeStep`, 1);
  finiteNumber(current.createdAt, `${path}.createdAt`, 0);
  array(current.reasons, `${path}.reasons`).forEach((reason, index) => {
    if (reason !== "message-count" && reason !== "estimated-input-tokens") {
      invalid(`${path}.reasons[${index}]`, "must be a supported compaction reason");
    }
  });
  sha256(current.sourceDigest, `${path}.sourceDigest`);
  sha256(current.resultDigest, `${path}.resultDigest`);
  sha256(current.summaryDigest, `${path}.summaryDigest`);
  string(current.summary, `${path}.summary`);
  integer(current.messageCountBefore, `${path}.messageCountBefore`);
  integer(current.messageCountAfter, `${path}.messageCountAfter`);
  integer(current.compactedMessageCount, `${path}.compactedMessageCount`);
  integer(current.retainedMessageCount, `${path}.retainedMessageCount`);
  integer(current.estimatedTokensBefore, `${path}.estimatedTokensBefore`);
  integer(current.estimatedTokensAfter, `${path}.estimatedTokensAfter`);
  usage(current.usage, `${path}.usage`);
  optionalMetadata(current.metadata, `${path}.metadata`);
};

const cloneJson = <T>(value: T): T => {
  try {
    return JSON.parse(JSON.stringify(value)) as T;
  } catch {
    return invalid("payload", "must be JSON-serializable");
  }
};

const taskOutcome = (value: unknown, path: string) => {
  const current = record(value, path);
  if (!["in_progress", "resolved", "denied", "failed", "needs_reconciliation"].includes(string(current.status, `${path}.status`))) invalid(path, "has unsupported task status");
  const operations = array(current.operations, `${path}.operations`);
  if ((current.status === "needs_reconciliation") !== (operations.length > 0)) invalid(path, "must identify exactly the unresolved operations");
  operations.forEach((item, index) => {
    const operation = record(item, `${path}.operations[${index}]`);
    for (const key of ["toolCallId", "toolName", "idempotencyKey"]) string(operation[key], `${path}.${key}`);
    if (operation.diagnosticCode !== "INDETERMINATE_TOOL_EXECUTION") invalid(path, "has unsupported diagnosticCode");
  });
};

const validateAgentRunState = (value: unknown) => {
  const state = record(value, "payload");
  migrations.versionOf(state);
  if (state.memory !== undefined && state.memory !== false) invalid("memory", "must be false when present");
  if (state.memoryInitialization !== undefined && state.memoryInitialization !== "pending") {
    invalid("memoryInitialization", "must be pending when present");
  }
  if (state.revision !== undefined) integer(state.revision, "revision");
  scope(state.scope, "scope");
  if (state.taskOutcome !== undefined) taskOutcome(state.taskOutcome, "taskOutcome");
  if (state.reconciliations !== undefined) array(state.reconciliations, "reconciliations").forEach((item, index) => {
    const path = `reconciliations[${index}]`;
    const current = record(item, path);
    if (current.decision !== "confirmed") invalid(path, "requires a confirmed decision");
    finiteNumber(current.verifiedAt, `${path}.verifiedAt`, 0);
    string(current.previousOutputText, `${path}.previousOutputText`, true);
    if (current.previousOutcome !== undefined) taskOutcome(current.previousOutcome, `${path}.previousOutcome`);
    const evidence = record(current.evidence, `${path}.evidence`);
    for (const key of ["operationId", "runId", "toolCallId", "toolName", "idempotencyKey", "source"]) string(evidence[key], `${path}.evidence.${key}`);
    scope(evidence.scope, `${path}.evidence.scope`);
    for (const key of ["input", "output", "proof"]) jsonValue(evidence[key], `${path}.evidence.${key}`);
  });
  string(state.runId, "runId");
  optionalString(state.idempotencyKey, "idempotencyKey");
  optionalString(state.agentId, "agentId");
  optionalString(state.parentRunId, "parentRunId");
  string(state.provider, "provider");
  string(state.modelId, "modelId");
  harness(state.harness, "harness");
  executionEnvironment(state.executionEnvironment, "executionEnvironment");
  if (!AGENT_STATUSES.has(state.status as string)) invalid("status", "must be a supported agent status");
  messages(state.messages, "messages");
  const stateSteps = array(state.steps, "steps");
  stateSteps.forEach((entry, index) => {
    step(entry, `steps[${index}]`);
    if (record(entry, `steps[${index}]`).index !== index + 1) {
      invalid(`steps[${index}].index`, `must equal ${index + 1}`);
    }
  });
  array(state.toolResults, "toolResults").forEach((entry, index) => toolResult(entry, `toolResults[${index}]`));
  integer(state.currentStep, "currentStep");
  if (state.pendingOutputFromStep !== undefined) {
    integer(state.pendingOutputFromStep, "pendingOutputFromStep", 1);
    if ((state.pendingOutputFromStep as number) > stateSteps.length || !record(stateSteps.at(-1), "steps[last]").response) {
      invalid("pendingOutputFromStep", "must reference a recorded response");
    }
  }
  if (state.maxSteps !== "unlimited") integer(state.maxSteps, "maxSteps", 1);
  if (state.currentStep !== stateSteps.length) invalid("currentStep", "must equal steps.length");
  if (state.maxSteps !== "unlimited" && (state.maxSteps as number) < (state.currentStep as number)) invalid("maxSteps", "must be greater than or equal to currentStep");
  string(state.outputText, "outputText", true);
  if (state.finalOutput !== undefined) jsonValue(state.finalOutput, "finalOutput");
  if (state.outputMode !== undefined && state.outputMode !== "native" && state.outputMode !== "prompted") {
    invalid("outputMode", 'must be "native" or "prompted"');
  }
  finishReason(state.finishReason, "finishReason");
  optionalString(state.providerFinishReason, "providerFinishReason", true);
  usage(state.usage, "usage");
  array(state.pendingApprovals, "pendingApprovals").forEach((entry, index) => approval(entry, `pendingApprovals[${index}]`));
  if (state.approvalHistory !== undefined) {
    array(state.approvalHistory, "approvalHistory").forEach((entry, index) =>
      approvalResolution(entry, `approvalHistory[${index}]`)
    );
  }
  if (state.childRuns !== undefined) {
    array(state.childRuns, "childRuns").forEach((entry, index) => childRun(entry, `childRuns[${index}]`));
  }
  optionalString(state.budgetCoordinatorId, "budgetCoordinatorId");
  optionalString(state.compactionRouteFingerprint, "compactionRouteFingerprint");
  if (state.compactionAttempts !== undefined) {
    const ids = new Set<string>();
    array(state.compactionAttempts, "compactionAttempts").forEach((entry, index) => {
      const path = `compactionAttempts[${index}]`;
      const current = record(entry, path);
      const id = string(current.id, `${path}.id`);
      if (ids.has(id)) invalid(path, "duplicate attempt id");
      ids.add(id);
      integer(current.beforeStep, `${path}.beforeStep`, 1);
      sha256(current.sourceDigest, `${path}.sourceDigest`);
      finiteNumber(current.createdAt, `${path}.createdAt`, 0);
      if (!["in-flight", "confirmed", "unknown"].includes(string(current.status, `${path}.status`))) invalid(path, "unsupported attempt status");
      const route = record(current.route, `${path}.route`);
      string(route.provider, `${path}.route.provider`);
      string(route.modelId, `${path}.route.modelId`);
      string(route.fingerprint, `${path}.route.fingerprint`);
      optionalString(route.priceRevision, `${path}.route.priceRevision`);
      if (route.pricing !== undefined) {
        const pricing = record(route.pricing, `${path}.route.pricing`);
        string(pricing.currency, `${path}.route.pricing.currency`);
        finiteNumber(pricing.inputCostPer1kTokens, `${path}.route.pricing.inputCostPer1kTokens`, 0);
        finiteNumber(pricing.outputCostPer1kTokens, `${path}.route.pricing.outputCostPer1kTokens`, 0);
      }
      if (current.estimatedCost !== undefined) {
        const cost = record(current.estimatedCost, `${path}.estimatedCost`);
        string(cost.currency, `${path}.estimatedCost.currency`);
        finiteNumber(cost.amount, `${path}.estimatedCost.amount`, 0);
      }
      const reserved = record(route.reservation, `${path}.route.reservation`);
      for (const key of ["inputTokens", "outputTokens", "totalTokens"]) integer(reserved[key], `${path}.route.reservation.${key}`);
      if ((reserved.totalTokens as number) < (reserved.inputTokens as number) + (reserved.outputTokens as number)) invalid(path, "reservation total is smaller than input plus output");
      usage(current.usage, `${path}.usage`);
      if (current.status === "confirmed") {
        const confirmed = record(current.usage, `${path}.usage`);
        for (const key of ["inputTokens", "outputTokens", "totalTokens"]) integer(confirmed[key], `${path}.usage.${key}`);
        if ((confirmed.totalTokens as number) < (confirmed.inputTokens as number) + (confirmed.outputTokens as number)) invalid(path, "confirmed total is smaller than input plus output");
      }
    });
  }
  if (state.compactions !== undefined) {
    array(state.compactions, "compactions").forEach((entry, index) => compaction(entry, `compactions[${index}]`));
  }
  optionalMetadata(state.metadata, "metadata");
  handoff(state.handoff, "handoff");
  for (const field of ["startedAt", "updatedAt", "cancelledAt"] as const) {
    if (state[field] !== undefined) finiteNumber(state[field], field, 0);
  }
  if (
    typeof state.startedAt === "number" &&
    typeof state.updatedAt === "number" &&
    state.updatedAt < state.startedAt
  ) {
    invalid("updatedAt", "must not precede startedAt");
  }
  optionalString(state.cancellationReason, "cancellationReason", true);
  if (state.cancellationCascade !== undefined && typeof state.cancellationCascade !== "boolean") invalid("cancellationCascade", "must be a boolean");
  if (state.error !== undefined) agentRunError(state.error, "error");

  return state;
};

// Append one step here when a new AgentRunState schema version is introduced.
// Nested `childRuns[].resumeState` documents are migrated by the step that
// changes their shape.
const migrations = createAgentRunStateMigrationChain([
  {
    from: UNVERSIONED_AGENT_RUN_STATE,
    to: 1,
    validate: validateAgentRunState,
    migrate: (state) => ({ ...state, schemaVersion: 1, revision: state.revision ?? 0 })
  }
]);

const normalizeToVersion = (value: unknown, targetVersion: number): AgentRunState => {
  // Validate the input as well as the exact durable representation: JSON
  // can coerce invalid numbers, omit inherited fields, or invoke toJSON.
  const input = record(value, "payload");
  const inputVersion = migrations.versionOf(input);
  if (inputVersion === AGENT_RUN_STATE_SCHEMA_VERSION) validateAgentRunState(input);
  else migrations.migrate(input, targetVersion);
  const cloned = cloneJson(input);
  const clonedVersion = migrations.versionOf(record(cloned, "payload"));
  const state = (clonedVersion === targetVersion ? cloned : migrations.migrate(cloned, targetVersion)) as unknown as AgentRunState;
  validateAgentRunState(state);
  return {
    ...state,
    schemaVersion: AGENT_RUN_STATE_SCHEMA_VERSION,
    revision: state.revision ?? 0
  };
};

export const normalizeAgentRunState = (value: unknown): AgentRunState =>
  normalizeToVersion(value, AGENT_RUN_STATE_SCHEMA_VERSION);

export const migrateAgentRunState = (
  value: unknown,
  targetVersion: AgentRunStateMigrationTarget = AGENT_RUN_STATE_SCHEMA_VERSION
): AgentRunState => {
  if (targetVersion !== AGENT_RUN_STATE_SCHEMA_VERSION) {
    throw new ValidationError(`Unsupported AgentRunState migration target ${targetVersion}.`);
  }
  return normalizeToVersion(value, targetVersion);
};
