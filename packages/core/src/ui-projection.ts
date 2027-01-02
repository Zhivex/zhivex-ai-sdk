import type {
  AgentApprovalRequest,
  AgentApprovalResponse,
  AgentCompactionRecord,
  AgentRunState,
  AgentRunView,
  ContentPart,
  ToolCall,
  ToolExecutionResult,
  UIMessageChunk
} from "./types.js";

export type UIPublicErrorSource = "stream" | "step" | "tool" | "run";

export interface UIPublicProjectionOptions {
  /** Include approval arguments. Omitted by default, as in approval queues. */
  includeApprovalArguments?: boolean;
  /**
   * Public error text. A function may return a safe message for a specific
   * failure; returning nothing keeps the generic default.
   */
  errorMessage?: string | ((error: unknown, source: UIPublicErrorSource) => string | undefined);
}

/**
 * `"full"` keeps the historical output. `"public"` (or an options object)
 * removes provider data and metadata, reduces approvals, and replaces errors.
 */
export type UIProjection = "full" | "public" | UIPublicProjectionOptions;

export const PUBLIC_ERROR_MESSAGE = "The request could not be completed.";
const PUBLIC_TOOL_ERROR_MESSAGE = "The tool call failed.";

const defined = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;

export const resolvePublicProjection = (projection: UIProjection | undefined): UIPublicProjectionOptions | undefined => {
  if (projection === undefined || projection === "full") return undefined;
  // Unknown values fail closed.
  return typeof projection === "object" && projection !== null ? projection : {};
};

export const publicErrorMessage = (options: UIPublicProjectionOptions, error: unknown, source: UIPublicErrorSource): string => {
  const fallback = source === "tool" ? PUBLIC_TOOL_ERROR_MESSAGE : PUBLIC_ERROR_MESSAGE;
  const configured = options.errorMessage;
  if (typeof configured === "string") return configured || fallback;
  if (typeof configured !== "function") return fallback;
  try {
    const message = configured(error, source);
    return typeof message === "string" && message ? message : fallback;
  } catch {
    return fallback;
  }
};

export const projectApproval = (approval: AgentApprovalRequest, options: UIPublicProjectionOptions): AgentApprovalRequest =>
  defined({
    kind: approval.kind,
    provider: approval.provider,
    id: approval.id,
    name: approval.name,
    // Required fields stay present so existing clients accept the request.
    arguments: options.includeApprovalArguments === true ? approval.arguments : "",
    toolCallId: approval.toolCallId,
    rawData: null
  });

const projectApprovalResponse = (approval: AgentApprovalResponse): AgentApprovalResponse => ({
  provider: approval.provider,
  approvalRequestId: approval.approvalRequestId,
  approve: approval.approve
});

const projectToolCall = (call: ToolCall): ToolCall => ({ id: call.id, name: call.name, input: call.input });

const projectToolResult = (result: ToolExecutionResult, options: UIPublicProjectionOptions): ToolExecutionResult => defined({
  toolCallId: result.toolCallId,
  toolName: result.toolName,
  output: result.output,
  error: result.error
    ? defined({ message: publicErrorMessage(options, result.error, "tool"), code: result.error.code })
    : undefined,
  isError: result.isError
});

export const projectParts = (parts: readonly ContentPart[], options: UIPublicProjectionOptions): ContentPart[] =>
  parts.flatMap((part): ContentPart[] => {
    switch (part.type) {
      case "text":
        return [{ type: "text", text: part.text }];
      case "image":
        return [defined({ type: "image", image: part.image, mediaType: part.mediaType })];
      case "audio":
        return [defined({
          type: "audio", data: part.data, mediaType: part.mediaType,
          filename: part.filename, format: part.format, transcript: part.transcript
        })];
      case "file":
        return [defined({ type: "file", data: part.data, mediaType: part.mediaType, filename: part.filename })];
      case "tool-call":
        return [{ type: "tool-call", toolCall: projectToolCall(part.toolCall) }];
      case "tool-result":
        return [{ type: "tool-result", toolResult: projectToolResult(part.toolResult, options) }];
      default:
        return [];
    }
  });

const projectCompaction = (record: AgentCompactionRecord): AgentCompactionRecord => defined({
  id: record.id,
  beforeStep: record.beforeStep,
  createdAt: record.createdAt,
  reasons: record.reasons,
  sourceDigest: "",
  resultDigest: "",
  summaryDigest: "",
  summary: "",
  messageCountBefore: record.messageCountBefore,
  messageCountAfter: record.messageCountAfter,
  compactedMessageCount: record.compactedMessageCount,
  retainedMessageCount: record.retainedMessageCount,
  estimatedTokensBefore: record.estimatedTokensBefore,
  estimatedTokensAfter: record.estimatedTokensAfter,
  usage: record.usage
});

const projectRunView = (run: AgentRunView): AgentRunView => defined({
  runId: run.runId,
  parentRunId: run.parentRunId,
  agentId: run.agentId,
  name: run.name,
  status: run.status,
  provider: run.provider,
  modelId: run.modelId,
  currentStep: run.currentStep,
  maxSteps: run.maxSteps,
  usage: run.usage,
  budget: run.budget ? defined({ maxTotalTokens: run.budget.maxTotalTokens, maxToolCalls: run.budget.maxToolCalls }) : undefined,
  toolCalls: run.toolCalls,
  handoffToAgentId: run.handoffToAgentId,
  startedAt: run.startedAt,
  updatedAt: run.updatedAt
});

const projectRunState = (state: AgentRunState, options: UIPublicProjectionOptions): AgentRunState => defined({
  schemaVersion: state.schemaVersion,
  runId: state.runId,
  agentId: state.agentId,
  parentRunId: state.parentRunId,
  provider: state.provider,
  modelId: state.modelId,
  status: state.status,
  messages: [],
  steps: [],
  toolResults: [],
  currentStep: state.currentStep,
  maxSteps: state.maxSteps,
  outputText: state.outputText,
  finishReason: state.finishReason,
  usage: state.usage,
  pendingApprovals: (state.pendingApprovals ?? []).map((approval) => projectApproval(approval, options)),
  startedAt: state.startedAt,
  updatedAt: state.updatedAt,
  error: state.error ? { message: publicErrorMessage(options, state.error, "run") } : undefined
});

/** Projects one chunk. Unknown chunk types are dropped. */
export const projectChunk = (chunk: UIMessageChunk, options: UIPublicProjectionOptions): UIMessageChunk | undefined => {
  switch (chunk.type) {
    case "text-delta":
      return { type: chunk.type, messageId: chunk.messageId, role: chunk.role, textDelta: chunk.textDelta };
    case "tool-call":
      return { type: chunk.type, messageId: chunk.messageId, role: chunk.role, toolCall: projectToolCall(chunk.toolCall) };
    case "tool-result":
      return { type: chunk.type, messageId: chunk.messageId, role: chunk.role, toolResult: projectToolResult(chunk.toolResult, options) };
    case "tool-approval-request":
      return { type: chunk.type, messageId: chunk.messageId, role: chunk.role, approval: projectApproval(chunk.approval, options) };
    case "image-generation":
      return defined({
        type: chunk.type, messageId: chunk.messageId, role: chunk.role, provider: chunk.provider,
        image: defined({
          data: chunk.image.data, encoding: chunk.image.encoding, uri: chunk.image.uri,
          mediaType: chunk.image.mediaType, text: chunk.image.text
        }),
        partial: chunk.partial, id: chunk.id, index: chunk.index
      });
    case "finish":
      return defined({ type: chunk.type, messageId: chunk.messageId, finishReason: chunk.finishReason, usage: chunk.usage });
    case "error":
      return { type: "error", messageId: chunk.messageId, error: { message: publicErrorMessage(options, chunk.error, "stream") } };
    case "agent-run-update":
      return { type: chunk.type, run: projectRunView(chunk.run) };
    case "agent-run-start":
      return { type: chunk.type, currentStep: chunk.currentStep, maxSteps: chunk.maxSteps };
    case "agent-step-start":
      return { type: chunk.type, stepIndex: chunk.stepIndex };
    case "agent-step-finish":
      return {
        type: chunk.type,
        step: defined({
          index: chunk.step.index, status: chunk.step.status,
          startedAt: chunk.step.startedAt, finishedAt: chunk.step.finishedAt, usage: chunk.step.usage,
          error: chunk.step.error ? { message: publicErrorMessage(options, chunk.step.error, "step") } : undefined
        })
      };
    case "agent-approval-request":
      return { type: chunk.type, approval: projectApproval(chunk.approval, options) };
    case "agent-approval-resolved":
      return { type: chunk.type, approval: projectApprovalResponse(chunk.approval) };
    case "agent-compaction":
      return { type: chunk.type, compaction: projectCompaction(chunk.compaction) };
    case "agent-run-finish":
      return { type: chunk.type, status: chunk.status, state: projectRunState(chunk.state, options) };
    case "session-finish":
      return { type: chunk.type, sessionId: chunk.sessionId, status: chunk.status };
    default:
      return undefined;
  }
};

/** Projects a chunk stream and turns a thrown failure into one generic error chunk. */
export async function* projectChunks(
  source: AsyncIterable<UIMessageChunk>,
  options: UIPublicProjectionOptions,
  messageId: string,
  originalError?: () => unknown
): AsyncGenerator<UIMessageChunk> {
  let reported = false;
  try {
    for await (const chunk of source) {
      // Agents can report one failure twice; clients need a single generic error.
      if (chunk.type === "error" && reported) continue;
      const projected: UIMessageChunk | undefined = chunk.type === "error" && originalError
        ? { type: "error", messageId: chunk.messageId, error: { message: publicErrorMessage(options, originalError(), "stream") } }
        : projectChunk(chunk, options);
      if (!projected) continue;
      if (projected.type === "error") reported = true;
      yield projected;
    }
  } catch (error) {
    if (!reported) yield { type: "error", messageId, error: { message: publicErrorMessage(options, error, "stream") } };
  }
}
