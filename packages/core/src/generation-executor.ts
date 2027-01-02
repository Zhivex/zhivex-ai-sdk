import { ParseError, ValidationError } from "./errors.js";
import { sealToolResults, type ActiveGenerationRedaction } from "./generation-redaction.js";
import { stopConditionMet } from "./loop-controls.js";
import { getTextFromMessages, toolResultPart } from "./messages.js";
import { ToolExecutionSuspendedError } from "./tool-execution-suspension.js";
import type { toToolSet } from "./tool-registry.js";
import type {
  AgentApprovalRequest,
  GenerateResult,
  GenerateTextOptions,
  GenerateTextOutput,
  GenerateTextStep,
  LanguageModel,
  ModelGenerateInput,
  ModelMessage,
  StreamEvent,
  TokenUsage,
  ToolCall,
  ToolExecutionResult
} from "./types.js";

type Tools = NonNullable<ReturnType<typeof toToolSet>>;
type Publish = (event: StreamEvent) => Promise<void>;
type StepContext = { request: ModelGenerateInput; step: number };
type PreflightContext = StepContext & { tools: Tools };

export type ExecutorOptions = Omit<GenerateTextOptions<LanguageModel, any>, "model"> & { model: LanguageModel };

interface PlannedStep<TOptions> {
  stepOptions: TOptions;
  request: ModelGenerateInput;
  tools: Tools;
}

interface Preflight {
  approvalRequests: AgentApprovalRequest[];
}

/** Planning, tool, and output operations the loop drives. */
export interface ExecutorOperations<TOptions extends ExecutorOptions, TPlan extends PlannedStep<TOptions>, TPreflight extends Preflight> {
  toRequest(options: TOptions, messages: ModelMessage[]): ModelGenerateInput;
  recoveryTools(options: TOptions, messages: ModelMessage[], tools: Tools): Promise<Tools>;
  planStep(options: TOptions, messages: ModelMessage[], steps: GenerateTextStep[], step: number, stepNumber: number, redaction: ActiveGenerationRedaction | undefined): Promise<TPlan>;
  assertEgress(options: TOptions): Promise<unknown>;
  preflightTools(toolCalls: ToolCall[], options: TOptions, context: PreflightContext): Promise<TPreflight>;
  preflightModelResponse(toolCalls: ToolCall[], options: TOptions, context: PreflightContext, response: GenerateResult, usages: Array<TokenUsage | undefined>, publish?: Publish): Promise<TPreflight | undefined>;
  executeTools(preflight: TPreflight, options: TOptions, context: StepContext): Promise<ToolExecutionResult[]>;
  aggregateUsage(usages: Array<TokenUsage | undefined>): TokenUsage | undefined;
  present(options: TOptions, output: GenerateTextOutput, redaction: ActiveGenerationRedaction | undefined): GenerateTextOutput | Promise<GenerateTextOutput>;
}

export interface ExecutedStep {
  /** Response stored in `steps` and reported to `onModelStep`. */
  response: GenerateResult;
  /** Messages appended to the history. */
  messages: ModelMessage[];
  /** Unredacted calls used for validation and execution. */
  toolCalls: ToolCall[];
  /** Response consulted when preflight rejects the batch. */
  preflightResponse: GenerateResult;
}

/** Mode-specific behavior for batch and streaming generation. */
export interface StepAdapter<TPlan> {
  /** Throws when cancellation must stop the loop at this point. */
  checkAbort(point: "start" | "before-step" | "before-dispatch" | "after-response", betweenSteps: boolean): void;
  validatePlan?(plan: TPlan): void;
  execute(plan: TPlan, step: number): Promise<ExecutedStep>;
  /** Called before each tool batch, after which failures may follow side effects. */
  onToolEffects?(): void;
  publish?: Publish;
  complete?(result: Pick<GenerateResult, "finishReason" | "providerFinishReason" | "usage">): Promise<void>;
}

export const extractToolCalls = (messages: ModelMessage[]): ToolCall[] =>
  messages.flatMap((message) =>
    message.parts
      .filter((part): part is Extract<ModelMessage["parts"][number], { type: "tool-call" }> => part.type === "tool-call")
      .map((part) => part.toolCall)
  );

const extractUnresolvedToolCalls = (messages: ModelMessage[]): ToolCall[] => {
  // Provider call IDs can repeat across steps. A receipt resolves only a
  // preceding occurrence, never a later call that happens to reuse its ID.
  const pending = new Map<string, ToolCall>();
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type === "tool-call") {
        if (pending.has(part.toolCall.id)) {
          throw new ValidationError(`Duplicate tool-call ID "${part.toolCall.id}" is not allowed.`);
        }
        pending.set(part.toolCall.id, part.toolCall);
      } else if (part.type === "tool-result") {
        pending.delete(part.toolResult.toolCallId);
      }
    }
  }
  return [...pending.values()];
};

/** Runs the tool loop shared by `generateText` and `streamText`. */
export const executeGeneration = async <TOptions extends ExecutorOptions, TPlan extends PlannedStep<TOptions>, TPreflight extends Preflight>(
  input: {
    options: TOptions;
    messages: ModelMessage[];
    tools: Tools;
    maxSteps: number | "unlimited";
    redaction: ActiveGenerationRedaction | undefined;
  },
  operations: ExecutorOperations<TOptions, TPlan, TPreflight>,
  adapter: StepAdapter<TPlan>
): Promise<GenerateTextOutput> => {
  const { options, messages: allMessages, tools, maxSteps, redaction } = input;
  adapter.checkAbort("start", false);
  const generatedMessages: ModelMessage[] = [];
  const steps: GenerateTextStep[] = [];
  const toolResults: ToolExecutionResult[] = [];
  const approvalRequests: AgentApprovalRequest[] = [];
  let finalResult: GenerateResult | undefined;

  /** Returns false when execution suspended for approval. */
  const runTools = async (preflight: TPreflight, stepOptions: TOptions, context: StepContext, toolCalls: ToolCall[]) => {
    await options.onBeforeToolExecution?.({ request: context.request, step: context.step, toolCalls });
    let results: ToolExecutionResult[];
    let suspended: AgentApprovalRequest[] | undefined;
    try {
      adapter.onToolEffects?.();
      results = await operations.executeTools(preflight, stepOptions, { request: context.request, step: context.step });
    } catch (error) {
      if (!(error instanceof ToolExecutionSuspendedError)) throw error;
      results = error.completedResults;
      suspended = error.approvals;
    }
    const visible = sealToolResults(results, redaction);
    toolResults.push(...visible);
    for (const toolResult of visible) {
      if (adapter.publish) await adapter.publish({ type: "tool-result", toolResult });
      allMessages.push({ role: "tool", parts: [toolResultPart(toolResult)] });
    }
    if (!suspended || visible.length) {
      await options.onToolExecutionComplete?.({ request: context.request, step: context.step, toolResults: visible });
    }
    if (!suspended) return true;
    await addApprovals(suspended);
    return false;
  };

  const addApprovals = async (approvals: AgentApprovalRequest[]) => {
    approvalRequests.push(...approvals);
    if (adapter.publish) {
      for (const approval of approvals) await adapter.publish({ type: "tool-approval-request", approval });
    }
  };

  const finishRecovery = async () => {
    if (adapter.complete) await adapter.complete({ finishReason: "tool-calls" });
    return operations.present(options, {
      text: "",
      finishReason: "tool-calls",
      steps,
      messages: allMessages,
      toolResults,
      approvalRequests
    }, redaction);
  };

  const pendingToolCalls = extractUnresolvedToolCalls(allMessages);
  if (pendingToolCalls.length) {
    const request = operations.toRequest(options, allMessages);
    const step = options.stepOffset ?? 0;
    const preflight = await operations.preflightTools(pendingToolCalls, options, {
      request,
      step,
      tools: await operations.recoveryTools(options, allMessages, tools)
    });
    if (preflight.approvalRequests.length) {
      await addApprovals(preflight.approvalRequests);
      return finishRecovery();
    }
    if (!(await runTools(preflight, options, { request, step }, pendingToolCalls))) return finishRecovery();
  }

  for (let step = 0; (maxSteps === "unlimited" || step < maxSteps); step += 1) {
    // Recovered calls belong to an earlier step.
    const betweenSteps = step > 0 || pendingToolCalls.length > 0;
    adapter.checkAbort("before-step", betweenSteps);
    const absoluteStep = (options.stepOffset ?? 0) + step + 1;
    const preparedMessages = await options.prepareModelMessages?.({
      messages: structuredClone(allMessages),
      step: absoluteStep
    });
    if (preparedMessages) {
      allMessages.splice(0, allMessages.length, ...structuredClone(preparedMessages));
    }
    const planned = await operations.planStep(options, allMessages, steps, absoluteStep, step, redaction);
    const { request, stepOptions } = planned;
    adapter.validatePlan?.(planned);
    await operations.assertEgress(stepOptions);
    await options.onBeforeModelStep?.({ request, step: absoluteStep });
    adapter.checkAbort("before-dispatch", betweenSteps);
    const executed = await adapter.execute(planned, absoluteStep);
    const { response, toolCalls } = executed;

    steps.push({ request, response });
    finalResult = response;
    if (executed.messages.length) {
      allMessages.push(...executed.messages);
      generatedMessages.push(...executed.messages);
    }

    adapter.checkAbort("after-response", betweenSteps);
    const preflight = await operations.preflightModelResponse(toolCalls, stepOptions, {
      request, step: absoluteStep, tools: planned.tools
    }, executed.preflightResponse, steps.map(step => step.response.usage), adapter.publish);
    if (preflight?.approvalRequests.length) {
      await addApprovals(preflight.approvalRequests);
    }
    await options.onModelStep?.({
      request,
      response,
      step: absoluteStep,
      toolCalls,
      approvalRequests: preflight?.approvalRequests ?? []
    });
    if (!toolCalls.length || preflight?.approvalRequests.length) {
      break;
    }

    if (!(await runTools(preflight!, stepOptions, { request, step: absoluteStep }, toolCalls))) break;
    if (await stopConditionMet(options.stopWhen, steps)) break;
  }

  if (!finalResult) {
    throw new ParseError("Model did not return a result.");
  }

  const usage = operations.aggregateUsage(steps.map((step) => step.response.usage));
  if (adapter.complete) {
    await adapter.complete({
      finishReason: finalResult.finishReason,
      providerFinishReason: finalResult.providerFinishReason,
      usage
    });
  }

  return operations.present(options, {
    text: getTextFromMessages(generatedMessages),
    finishReason: finalResult.finishReason,
    providerFinishReason: finalResult.providerFinishReason,
    usage,
    steps,
    messages: allMessages,
    toolResults,
    approvalRequests
  }, redaction);
};
