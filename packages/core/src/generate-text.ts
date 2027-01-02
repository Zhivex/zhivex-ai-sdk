import { callModel, validateInputParts, validateReasoningConfig, validateReasoningSupport, type CallModel } from "./call-capabilities.js";
import { createHash } from "node:crypto";
import { enforceEgressPolicy } from "./egress-policy.js";
import {
  createHeldTextRedactor,
  holdbackForPolicy,
  redactToolCall,
  createReasoningEventFilter,
  redactReasoningOutput,
  resolveGenerationRedaction,
  sealGenerateResult,
  sealModelMessages,
  sealToolResults,
  selectRedactedStreamOutput,
  type ActiveGenerationRedaction
} from "./generation-redaction.js";

import { mergeCacheWriteTokensDetails } from "./cache-write-usage.js";
import { normalizeMessages as buildMessages } from "./normalize-messages.js";
import { BoundedReplayBroadcast } from "./bounded-broadcast.js";
import {
  GuardrailTriggeredError,
  ParseError,
  ProviderToolCallError,
  UnsupportedFeatureError,
  ValidationError,
  ToolNotRegisteredError
} from "./errors.js";
import { emitLanguageModelTelemetryEvent } from "./middleware-runtime.js";
import {
  createTextMessage,
  getTextFromMessages,
  isCallableToolDefinition,
  normalizeFinishReason,
  providerDataPart,
  resultMessages,
  serializeJsonValue,
  toolCallPart
} from "./messages.js";
import { createMergedAbortSignal, withTimeoutSignal } from "./runtime.js";
import { hasExternalEffects, isComputerEffectTool, isUnknownToolExecution, trackToolDispatch, unknownToolExecution } from "./tool-execution-outcome.js";
import { resolveStepCeiling, selectActiveTools } from "./loop-controls.js";
import { executeGeneration, extractToolCalls, type ExecutorOperations, type StepAdapter } from "./generation-executor.js";
import { resolveLanguageModel } from "./model-registry.js";
import { applyOutputSpec, readObjectOutput, type GenerateOutputSpec } from "./output.js";
import { createStructuredOutputPrompt } from "./structured-output-prompt.js";
import { validateSamplingOptions, warnUnsupportedSampling } from "./sampling.js";
import { toToolSet } from "./tool-registry.js";
import { ToolExecutionSuspendedError } from "./tool-execution-suspension.js";
import type {
  GenerateResult,
  GenerateTextOptions,
  GenerateTextOutput,
  GenerateTextStep,
  JsonValue,
  LanguageModel,
  ModelGenerateInput,
  ModelMessage,
  StreamTextResult,
  StreamEvent,
  TokenUsage,
  ToolApprovalDecision,
  ToolApprovalRequest,
  ToolCall,
  ToolDefinition,
  ToolExecutionContext,
  ToolExecutionResult
} from "./types.js";

type AnyGenerateTextOptions = Omit<GenerateTextOptions<LanguageModel, any>, "model"> & {
  model: LanguageModel;
  output?: GenerateOutputSpec;
};

const bindGenerateOptions = (input: GenerateTextOptions<any, any>): AnyGenerateTextOptions => {
  const model = resolveLanguageModel(input.model, input.modelResolver);
  const toolContext = input.toolsContext !== undefined && input.toolContext?.context === undefined
    ? { ...input.toolContext, context: input.toolsContext }
    : input.toolContext;
  validateSamplingOptions(input);
  validateReasoningConfig(input.reasoning);
  return applyOutputSpec({ ...input, model, toolContext }) as AnyGenerateTextOptions;
};

const terminalStepText = (output: GenerateTextOutput): string | undefined => {
  const response = output.steps?.at(-1)?.response;
  if (!response) return undefined;
  if (typeof response.text === "string") return response.text;
  return response.messages ? getTextFromMessages(response.messages) : undefined;
};

const attachOutput = (
  options: AnyGenerateTextOptions,
  output: GenerateTextOutput
): GenerateTextOutput => {
  const spec = options.output;
  if (!spec) return output;
  if (spec.type === "text") return { ...output, output: output.text };
  if (output.approvalRequests?.length) return output;
  return { ...output, output: readObjectOutput(spec, terminalStepText(output) ?? output.text) };
};

const withPossibleToolEffects = (error: unknown, effectsPossible: boolean): unknown => {
  if (!(error instanceof ProviderToolCallError) || !effectsPossible || error.effectsPossible) {
    return error;
  }

  return new ProviderToolCallError({
    provider: error.provider,
    ...(error.transport ? { transport: error.transport } : {}),
    diagnosticCode: error.diagnosticCode,
    reason: error.reason,
    retryable: false,
    effectsPossible: true,
    usage: error.usage,
    confirmedUsage: error.confirmedUsage,
    usageComplete: error.usageComplete,
    providerRequestCount: error.providerRequestCount,
    cause: error
  });
};

const withToolTimeout = async <T>(
  operation: (signal: AbortSignal | undefined) => Promise<T>,
  timeoutMs?: number,
  abortSignal?: AbortSignal,
  externalEffects = false
): Promise<T> => {
  if (externalEffects) {
    const timeout = withTimeoutSignal({ abortSignal, timeoutMs });
    let onAbort: (() => void) | undefined;
    let started = false;
    try {
      timeout.signal.throwIfAborted();
      const interrupted = new Promise<never>((_, reject) => {
        onAbort = () => reject(started ? unknownToolExecution(timeout.signal.reason) : timeout.signal.reason);
        timeout.signal.addEventListener("abort", onAbort, { once: true });
      });
      return await Promise.race([Promise.resolve().then(() => {
        timeout.signal.throwIfAborted();
        started = true;
        return operation(timeout.signal);
      }), interrupted]);
    } finally {
      if (onAbort) timeout.signal.removeEventListener("abort", onAbort);
      timeout.cleanup();
    }
  }
  if (!timeoutMs) {
    return operation(abortSignal);
  }

  const controller = new AbortController();
  const mergedSignal = createMergedAbortSignal(abortSignal, controller.signal);
  const dispatch = trackToolDispatch(mergedSignal.signal!);
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const timeoutError = new Error(`Tool execution timed out after ${timeoutMs}ms.`);
      // A remote call already sent cannot report its unknown outcome before this deadline wins.
      const failure = dispatch.dispatched ? unknownToolExecution(timeoutError) : timeoutError;
      controller.abort();
      mergedSignal.cleanup();
      reject(failure);
    }, timeoutMs);
    Promise.resolve()
      .then(() => operation(mergedSignal.signal))
      .then((value) => {
        clearTimeout(timer);
        mergedSignal.cleanup();
        resolve(value);
      })
      .catch((error) => {
        clearTimeout(timer);
        mergedSignal.cleanup();
        reject(error);
      });
  });
};

type GenerateTextStepTiming = {
  provider: string;
  modelId: string;
  startedAt: number;
  finishedAt: number;
};

const stepTimings = new WeakMap<ModelGenerateInput, GenerateTextStepTiming>();

// A routed model can change identity during dispatch. Capture the winner after completion.
const recordStepTiming = (request: ModelGenerateInput, model: LanguageModel, startedAt: number) => {
  stepTimings.set(request, { startedAt, finishedAt: Date.now(), provider: model.provider, modelId: model.modelId });
};

/** @internal Used by the agent runtime to preserve the model-call interval and identity. */
export const getGenerateTextStepTiming = (request: ModelGenerateInput): GenerateTextStepTiming | undefined =>
  stepTimings.get(request);

export const aggregateTokenUsage = (usages: Array<TokenUsage | undefined>): TokenUsage | undefined => {
  let aggregate: TokenUsage | undefined;

  for (const usage of usages) {
    if (!usage) {
      continue;
    }

    aggregate ??= {};
    for (const field of [
      "inputTokens",
      "cachedInputTokens",
      "cacheWriteTokens",
      "outputTokens",
      "reasoningTokens",
      "totalTokens"
    ] as const) {
      if (usage[field] !== undefined) {
        aggregate[field] = (aggregate[field] ?? 0) + usage[field];
      }
    }

    if (usage.speed !== undefined) {
      aggregate.speed = usage.speed;
    }
  }

  const cacheWriteTokensDetails = mergeCacheWriteTokensDetails(usages);
  if (aggregate && cacheWriteTokensDetails) {
    aggregate.cacheWriteTokensDetails = cacheWriteTokensDetails;
  }

  return aggregate;
};

const presentOutput = (
  output: GenerateTextOutput,
  active: ActiveGenerationRedaction | undefined
): GenerateTextOutput => {
  if (!active) return output;
  const presented: GenerateTextOutput = {
    ...output,
    text: active.output ? active.policy.redactText(output.text) : output.text,
    messages: sealModelMessages(output.messages, active),
    toolResults: sealToolResults(output.toolResults, active),
    steps: output.steps.map((step) => ({
      request: { ...step.request, messages: sealModelMessages(step.request.messages, active) },
      response: sealGenerateResult(step.response, active)
    }))
  };
  // Only the returned copy loses reasoning, so later steps still replay it.
  return active.reasoning ? redactReasoningOutput(presented, active.reasoning) : presented;
};

// Matches AbortSignal#throwIfAborted without requiring that method on duck-typed signals.
const throwIfAborted = (signal: AbortSignal | undefined) => {
  if (signal?.aborted) throw signal.reason ?? new DOMException("This operation was aborted", "AbortError");
};

const assertEgress = (options: AnyGenerateTextOptions) =>
  options.egressPolicy
    ? enforceEgressPolicy(options.egressPolicy, options.model, options.egress, options.providerOptions)
    : Promise.resolve();

const toRequest = (options: AnyGenerateTextOptions, messages: ModelMessage[]): ModelGenerateInput => ({
  messages: structuredClone(messages),
  tools: toToolSet(options.tools),
  toolChoice: options.toolChoice,
  toolExecution: options.toolExecution,
  temperature: options.temperature,
  topP: options.topP,
  seed: options.seed,
  stopSequences: options.stopSequences,
  maxTokens: options.maxTokens,
  reasoning: options.reasoning,
  providerOptions: options.providerOptions,
  structuredOutput: options.structuredOutput,
  abortSignal: options.abortSignal,
  timeoutMs: options.timeoutMs,
  maxRetries: options.maxRetries,
  retryBackoffMs: options.retryBackoffMs
});

const planStep = async (
  options: AnyGenerateTextOptions,
  allMessages: ModelMessage[],
  steps: GenerateTextStep[],
  absoluteStep: number,
  stepNumber: number,
  activeRedaction: ActiveGenerationRedaction | undefined
) => {
  let model = options.model;
  let tools = toToolSet(options.tools);
  let toolChoice = options.toolChoice;
  let activeTools = options.activeTools;
  let requestMessages = allMessages;
  if (options.prepareStep) {
    const prepared = await options.prepareStep({
      stepNumber,
      step: absoluteStep,
      steps,
      model,
      messages: structuredClone(allMessages),
      tools
    });
    if (prepared) {
      if (prepared.model !== undefined) model = resolveLanguageModel(prepared.model, options.modelResolver);
      if (prepared.tools !== undefined) tools = toToolSet(prepared.tools);
      if (prepared.toolChoice !== undefined) toolChoice = prepared.toolChoice;
      if (prepared.activeTools !== undefined) activeTools = prepared.activeTools;
      if (prepared.messages !== undefined) {
        requestMessages = structuredClone(prepared.messages);
        allMessages.splice(0, allMessages.length, ...structuredClone(prepared.messages));
      }
      if (prepared.system !== undefined) {
        const systemMessage = createTextMessage("system", prepared.system);
        requestMessages = requestMessages[0]?.role === "system"
          ? [systemMessage, ...requestMessages.slice(1)]
          : [systemMessage, ...requestMessages];
        if (prepared.messages !== undefined) {
          allMessages.splice(0, allMessages.length, ...structuredClone(requestMessages));
        }
      }
    }
  }
  const visibleTools = selectActiveTools(tools, activeTools);
  const stepOptions: AnyGenerateTextOptions = { ...options, model, tools: visibleTools, toolChoice };
  const effective = validateStep(stepOptions, requestMessages, visibleTools);
  const structured = stepOptions.structuredOutput;
  if (options.prepareStep && structured && structured.mode !== "native") {
    if (structured.mode === "auto" && effective.capabilities.structuredOutput) {
      stepOptions.structuredOutput = { ...structured, mode: "native" };
    } else {
      // Keep the instruction local to this request. The next step may support native output.
      const prompt = createStructuredOutputPrompt(structured.schema, {
        name: structured.name, description: structured.description
      });
      requestMessages = [...requestMessages, createTextMessage("system", prompt)];
      stepOptions.structuredOutput = undefined;
    }
  }
  const request = toRequest(stepOptions, sealModelMessages(requestMessages, activeRedaction));
  warnUnsupportedSampling(effective, request);
  return { stepOptions, request, model, capabilities: effective.capabilities, tools: visibleTools ?? {} };
};

type ValidatedToolCall = {
  validationError?: ToolExecutionResult["error"];
  call: ToolCall;
  tool?: ToolDefinition;
  parsedInput: unknown;
  executionContext: ToolExecutionContext;
};

type ToolPreflightResult = {
  validatedCalls: ValidatedToolCall[];
  decisions: Map<ValidatedToolCall, ToolApprovalDecision>;
  approvalRequests: NonNullable<GenerateTextOutput["approvalRequests"]>;
};

const assertUniqueToolCallIds = (toolCalls: ToolCall[]) => {
  const seen = new Set<string>();
  for (const call of toolCalls) {
    if (seen.has(call.id)) {
      throw new ValidationError(`Duplicate tool-call ID "${call.id}" is not allowed.`);
    }
    seen.add(call.id);
  }
};

const preflightModelResponse = async (
  toolCalls: ToolCall[], options: AnyGenerateTextOptions,
  context: { request: ModelGenerateInput; step: number; tools: NonNullable<ReturnType<typeof toToolSet>> },
  response: GenerateResult, usages: Array<TokenUsage | undefined>,
  publish?: (event: StreamEvent) => Promise<void>
): Promise<ToolPreflightResult | undefined> => {
  try {
    return toolCalls.length ? await preflightTools(toolCalls, options, context) : undefined;
  } catch (error) {
    if (!(error instanceof ToolNotRegisteredError)) throw error;
    error.usage = aggregateTokenUsage(usages);
    error.finishReason = response.finishReason;
    error.providerFinishReason = response.providerFinishReason;
    const failedToolResults: ToolExecutionResult[] = toolCalls.map(call => ({
      toolCallId: call.id, toolName: call.name, isError: true,
      error: !Object.hasOwn(context.tools, call.name) || !context.tools[call.name]
        ? { code: "TOOL_NOT_REGISTERED", message: "Tool is not registered." }
        : { code: "TOOL_BATCH_NOT_EXECUTED", message: "Tool batch rejected before execution." }
    }));
    await options.onModelStep?.({ request: context.request, response, step: context.step,
      toolCalls, approvalRequests: [], failedToolResults });
    for (const toolResult of failedToolResults) await publish?.({ type: "tool-result", toolResult });
    throw error;
  }
};

const canonicalJson = (value: JsonValue): string => {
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

const localApprovalBinding = (
  options: AnyGenerateTextOptions,
  item: ValidatedToolCall,
  step: number
) => {
  const input = serializeJsonValue(item.parsedInput);
  const toolVersion = item.tool!.approvalVersion ?? "1";
  const payload = canonicalJson({
    runId: options.toolContext?.runId ?? null,
    step,
    toolCallId: item.call.id,
    toolName: item.call.name,
    input,
    toolVersion
  });
  const inputDigest = createHash("sha256").update(payload).digest("hex");
  return {
    id: `approval_${inputDigest}`,
    input,
    inputDigest,
    payload,
    toolVersion
  };
};

const localApprovalResolutionPayload = (
  inputDigest: string,
  approve: boolean,
  reason?: string
): string => JSON.stringify({
  inputDigest,
  approve,
  reason: reason ?? null
});

const normalizeApprovalDecision = (
  rawDecision: ToolApprovalDecision | boolean | undefined,
  toolName: string
): ToolApprovalDecision =>
  typeof rawDecision === "boolean"
    ? {
        approved: rawDecision,
        reason: rawDecision ? undefined : `Tool "${toolName}" was denied by the approval policy.`
      }
    : rawDecision ?? { approved: true };

const validateToolCalls = async (
  toolCalls: ToolCall[],
  options: AnyGenerateTextOptions,
  context: {
    request: ModelGenerateInput;
    step: number;
    tools: NonNullable<ReturnType<typeof toToolSet>>;
  }
): Promise<ValidatedToolCall[]> => {
  const missing = toolCalls.find(call =>
    (!Object.hasOwn(context.tools, call.name) || !context.tools[call.name]) &&
    (options.toolExecution?.unknownToolMode !== "tool-result" || options.toolExecution.stopOnError || call.providerMetadata?.responsesToolType === "computer")
  );
  if (missing) throw new ToolNotRegisteredError(createHash("sha256").update(missing.name).digest("hex"));
  const validated: ValidatedToolCall[] = [];
  for (const call of toolCalls) {
    const tool = Object.hasOwn(context.tools, call.name) ? context.tools[call.name] : undefined;
    if (!tool) {
      if (options.toolExecution?.unknownToolMode !== "tool-result" || options.toolExecution.stopOnError) {
        throw new ToolNotRegisteredError(createHash("sha256").update(call.name).digest("hex"));
      }
      validated.push({
        call, parsedInput: undefined,
        executionContext: { ...options.toolContext, abortSignal: context.request.abortSignal,
          toolCall: call, step: context.step, model: options.model, request: context.request,
          messages: context.request.messages },
        validationError: { code: "TOOL_NOT_REGISTERED", message: "Tool is not registered. Use an available tool with its exact name." }
      });
      continue;
    }
    if (call.providerMetadata?.responsesToolType === "computer" && (!isCallableToolDefinition(tool) || !isComputerEffectTool(tool))) {
      throw new ValidationError("Native computer calls require a registered native computer executor.");
    }
    if (!isCallableToolDefinition(tool)) {
      throw new ValidationError(
        `Tool "${call.name}" is provider-hosted and cannot be executed by the local tool loop.`
      );
    }
    const parsed = tool.schema.safeParse(call.input);
    if (!parsed.success && (options.toolExecution?.validationErrorMode !== "tool-result" || tool.isEnabled)) {
      throw new ValidationError(`Invalid input for tool "${call.name}": ${parsed.error.message}`);
    }
    const executionContext = {
      ...options.toolContext,
      abortSignal: context.request.abortSignal,
      toolCall: call,
      step: context.step,
      model: options.model,
      request: context.request,
      messages: context.request.messages
    } satisfies ToolExecutionContext;
    if (!parsed.success) {
      // Never forward schema messages, received values, union payloads or custom
      // error metadata. Availability predicates require valid input, so tools
      // with isEnabled remain strict above.
      validated.push({
        call, tool, parsedInput: undefined, executionContext,
        validationError: {
          code: "TOOL_INPUT_VALIDATION_ERROR",
          message: "Tool arguments do not match the input schema.",
          issues: parsed.error.issues.map((issue: { code: string; path: PropertyKey[] }) => ({
            code: issue.code,
            path: issue.path.filter((part): part is string | number => typeof part === "string" || typeof part === "number")
          }))
        }
      });
      continue;
    }
    if (tool.isEnabled && !(await tool.isEnabled(parsed.data, executionContext))) {
      throw new ValidationError(`Tool "${call.name}" is disabled for this execution context.`);
    }
    validated.push({
      call,
      tool,
      parsedInput: parsed.data,
      executionContext
    });
  }
  return validated;
};

const preflightTools = async (
  toolCalls: ToolCall[],
  options: AnyGenerateTextOptions,
  context: {
    request: ModelGenerateInput;
    step: number;
    tools: NonNullable<ReturnType<typeof toToolSet>>;
  }
): Promise<ToolPreflightResult> => {
  assertUniqueToolCallIds(toolCalls);
  const validatedCalls = await validateToolCalls(toolCalls, options, context);
  const decisions = new Map<ValidatedToolCall, ToolApprovalDecision>();
  const approvalRequests: NonNullable<GenerateTextOutput["approvalRequests"]> = [];

  for (const item of validatedCalls) {
    if (item.validationError || !item.tool) continue;
    await runToolGuardrails(item, "input");
    const binding = localApprovalBinding(options, item, context.step);
    const resolution = options.toolApprovalResolutions?.find(
      (candidate) =>
        candidate.kind === "local-tool" &&
        candidate.requestId === binding.id &&
        candidate.toolCallId === item.call.id
    );

    let decision: ToolApprovalDecision;
    if (resolution) {
      if (
        resolution.inputDigest !== binding.inputDigest ||
        resolution.toolVersion !== binding.toolVersion ||
        resolution.step !== context.step
      ) {
        throw new ValidationError(`Approval request "${resolution.requestId}" no longer matches tool "${item.call.name}".`);
      }
      if (options.toolApprovalSigner) {
        if (!resolution.signature) {
          throw new ValidationError(`Approval request "${resolution.requestId}" is missing its required signature.`);
        }
        const resolutionPayload = localApprovalResolutionPayload(
          resolution.inputDigest,
          resolution.approve,
          resolution.reason
        );
        const validSignature = options.toolApprovalSigner.verify
          ? await options.toolApprovalSigner.verify(resolutionPayload, resolution.signature)
          : (await options.toolApprovalSigner.sign(resolutionPayload)) === resolution.signature;
        if (!validSignature) {
          throw new ValidationError(`Approval request "${resolution.requestId}" has an invalid signature.`);
        }
      }
      decision = {
        approved: resolution.approve,
        reason: resolution.reason
      };
    } else if (item.tool.requiresApproval && item.tool.approvalMode === "interrupt") {
      decision = {
        approved: false,
        approvalRequired: true,
        reason: `Tool "${item.call.name}" requires human approval.`
      };
    } else if (!options.toolApprovalPolicy) {
      decision = item.tool.requiresApproval
        ? {
            approved: false,
            reason: `Tool "${item.call.name}" requires approval, but no toolApprovalPolicy is configured.`
          }
        : { approved: true };
    } else {
      const approvalRequest = {
        toolCall: item.call,
        tool: item.tool,
        input: binding.input,
        step: context.step,
        model: options.model,
        request: context.request,
        executionContext: item.executionContext
      } satisfies ToolApprovalRequest;
      decision = normalizeApprovalDecision(
        await options.toolApprovalPolicy(approvalRequest),
        item.call.name
      );
    }

    const approvalRequest = {
      toolCall: item.call,
      tool: item.tool,
      input: binding.input,
      step: context.step,
      model: options.model,
      request: context.request,
      executionContext: item.executionContext
    } satisfies ToolApprovalRequest;
    if (decision.approved && decision.approvalRequired) {
      throw new ValidationError(
        `Tool approval decision for "${item.call.name}" cannot be both approved and approvalRequired.`
      );
    }
    await options.onToolApprovalDecision?.({
      request: approvalRequest,
      decision
    });

    decisions.set(item, decision);
    if (decision.approvalRequired) {
      const signature = options.toolApprovalSigner
        ? await options.toolApprovalSigner.sign(binding.inputDigest)
        : undefined;
      approvalRequests.push({
        kind: "local-tool",
        provider: "zhivex",
        id: binding.id,
        name: item.call.name,
        arguments: canonicalJson(binding.input),
        toolCallId: item.call.id,
        step: context.step,
        inputDigest: binding.inputDigest,
        toolVersion: binding.toolVersion,
        signature,
        rawData: {
          type: "tool_approval_request",
          id: binding.id,
          name: item.call.name,
          arguments: canonicalJson(binding.input),
          tool_call_id: item.call.id,
          step: context.step,
          input_digest: binding.inputDigest,
          tool_version: binding.toolVersion,
          ...(signature ? { signature } : {})
        }
      });
    }
  }

  return {
    validatedCalls,
    decisions,
    approvalRequests
  };
};

const runToolGuardrails = async (
  item: ValidatedToolCall,
  stage: "input" | "output",
  output?: unknown
) => {
  if (!item.tool) return;
  const guardrails = stage === "input" ? item.tool.inputGuardrails : item.tool.outputGuardrails;
  for (const guardrail of guardrails ?? []) {
    const trigger = await guardrail({
      tool: item.tool,
      input: item.parsedInput,
      context: item.executionContext,
      ...(stage === "output" ? { output } : {})
    } as never);
    if (trigger?.triggered) {
      throw new GuardrailTriggeredError(
        stage === "input" ? "tool-input" : "tool-output",
        trigger.reason ?? `Tool "${item.call.name}" ${stage} guardrail triggered.`,
        { metadata: trigger.metadata }
      );
    }
  }
};

const executeTools = async (
  preflight: ToolPreflightResult,
  options: AnyGenerateTextOptions,
  context: {
    request: ModelGenerateInput;
    step: number;
  }
): Promise<ToolExecutionResult[]> => {
  const { validatedCalls, decisions } = preflight;
  const parallel = !validatedCalls.some(item => isComputerEffectTool(item.tool)) && (options.toolExecution?.parallel ?? callModel(options.model, options.providerOptions).capabilities.parallelToolCalls);
  const maxConcurrency = Math.max(1, options.toolExecution?.maxConcurrency ?? validatedCalls.length ?? 1);
  const timeoutMs = options.toolExecution?.timeoutMs;
  const stopOnError = options.toolExecution?.stopOnError ?? false;
  const results = new Array<ToolExecutionResult>(validatedCalls.length);

  const executeSingleTool = async (
    item: ValidatedToolCall,
    index: number
  ): Promise<void> => {
    const { call, tool } = item;
    if (context.request.abortSignal?.aborted) {
      throw context.request.abortSignal.reason ?? new Error("Tool execution aborted.");
    }
    if (item.validationError) {
      if (isComputerEffectTool(tool)) throw new ValidationError(item.validationError.message);
      results[index] = {
        toolCallId: call.id,
        toolName: call.name,
        isError: true,
        error: item.validationError
      };
      return;
    }
    if (!tool) throw new ValidationError("Missing validated tool.");
    const approval = decisions.get(item);
    if (!approval) {
      throw new ValidationError(`Tool "${call.name}" is missing an approval decision for this call.`);
    }
    if (!approval.approved) {
      if (isComputerEffectTool(tool)) throw new ValidationError(approval.reason ?? "Computer action was denied by the approval policy.");
      results[index] = {
        toolCallId: call.id,
        toolName: call.name,
        error: {
          message: approval.reason ?? `Tool "${call.name}" was denied by the approval policy.`
        },
        isError: true,
        providerMetadata: call.providerMetadata
      } satisfies ToolExecutionResult;
      return;
    }

    const startedAt = Date.now();
    await emitLanguageModelTelemetryEvent(options.model, {
      type: "tool-execution-start",
      model: options.model,
      input: context.request,
      step: context.step,
      toolCall: call,
      startedAt
    });

    const externalEffects = hasExternalEffects(tool);
    let returned = false;
    try {
      // Schema and availability are deliberately rechecked immediately before
      // the side effect. Input guardrails already ran in this preflight and run
      // again when a persisted approval is resumed.
      const reparsed = tool.schema.safeParse(call.input);
      if (!reparsed.success) {
        throw new ValidationError(`Invalid input for tool "${call.name}": ${reparsed.error.message}`);
      }
      item.parsedInput = reparsed.data;
      if (tool.isEnabled && !(await tool.isEnabled(reparsed.data, item.executionContext))) {
        throw new ValidationError(`Tool "${call.name}" is disabled for this execution context.`);
      }
      const rawOutput = await withToolTimeout(
        async (abortSignal) => tool.execute(item.parsedInput, {
          ...item.executionContext,
          abortSignal,
          messages: context.request.messages
        }),
        timeoutMs,
        context.request.abortSignal,
        externalEffects
      );
      returned = true;
      await runToolGuardrails(item, "output", rawOutput);
      const output = serializeJsonValue(rawOutput);
      const result = {
        toolCallId: call.id,
        toolName: call.name,
        output,
        isError: false,
        providerMetadata: call.providerMetadata
      } satisfies ToolExecutionResult;
      results[index] = result;

      const finishedAt = Date.now();
      await emitLanguageModelTelemetryEvent(options.model, {
        type: "tool-execution-finish",
        model: options.model,
        input: context.request,
        step: context.step,
        toolCall: call,
        toolResult: result,
        startedAt,
        finishedAt,
        latencyMs: finishedAt - startedAt
      });
    } catch (error) {
      if (error instanceof ToolExecutionSuspendedError || isUnknownToolExecution(error) || isComputerEffectTool(tool)) {
        throw error;
      }
      if (externalEffects && returned && !(error instanceof GuardrailTriggeredError)) {
        throw unknownToolExecution(error);
      }
      const normalizedError = error instanceof Error ? error : new Error(String(error));
      let recoveredOutput: unknown;
      if (tool.onError && !(normalizedError instanceof GuardrailTriggeredError)) {
        recoveredOutput = await tool.onError(normalizedError, {
          tool,
          input: item.parsedInput,
          context: item.executionContext
        });
      }
      if (recoveredOutput !== undefined) {
        await runToolGuardrails(item, "output", recoveredOutput);
        const recoveredResult = {
          toolCallId: call.id,
          toolName: call.name,
          output: serializeJsonValue(recoveredOutput),
          isError: false,
          providerMetadata: call.providerMetadata
        } satisfies ToolExecutionResult;
        results[index] = recoveredResult;
        const finishedAt = Date.now();
        await emitLanguageModelTelemetryEvent(options.model, {
          type: "tool-execution-finish",
          model: options.model,
          input: context.request,
          step: context.step,
          toolCall: call,
          toolResult: recoveredResult,
          startedAt,
          finishedAt,
          latencyMs: finishedAt - startedAt
        });
        return;
      }
      if (normalizedError instanceof GuardrailTriggeredError) {
        throw normalizedError;
      }
      const result = {
        toolCallId: call.id,
        toolName: call.name,
        error: { message: normalizedError.message },
        isError: true,
        providerMetadata: call.providerMetadata
      } satisfies ToolExecutionResult;
      results[index] = result;

      const finishedAt = Date.now();
      await emitLanguageModelTelemetryEvent(options.model, {
        type: "tool-execution-error",
        model: options.model,
        input: context.request,
        step: context.step,
        toolCall: call,
        error: normalizedError,
        startedAt,
        finishedAt,
        latencyMs: finishedAt - startedAt
      });
    }
  };

  if (parallel && options.toolExecution?.independentOnly) {
    if (options.toolExecution.maxConcurrency !== undefined && (!Number.isSafeInteger(options.toolExecution.maxConcurrency) || options.toolExecution.maxConcurrency < 1)) throw new ValidationError("Independent tool maxConcurrency must be a positive integer.");
    const independent = (index: number) => validatedCalls[index]?.tool?.independent === true && validatedCalls[index]?.tool?.metadata?.type !== "subagent";
    let start = 0;
    while (start < validatedCalls.length) {
      let end = start + 1;
      if (independent(start)) while (end < validatedCalls.length && independent(end)) end++;
      let cursor = start;
      let failure: unknown;
      let failed = false;
      const workers = Array.from({ length: Math.min(maxConcurrency, end - start) }, async () => {
        while (cursor < end && !failed) {
          const index = cursor++;
          try {
            await executeSingleTool(validatedCalls[index], index);
            if (stopOnError && results[index]?.isError) throw new Error(`Tool "${validatedCalls[index]!.call.name}" failed: ${results[index]?.error?.message ?? "Unknown tool error."}`);
          } catch (error) { if (!failed) failure = error; failed = true; }
        }
      });
      // Finish active journal writes before publishing a failure or starting a serial barrier.
      await Promise.all(workers);
      if (failed) {
        if (failure instanceof ToolExecutionSuspendedError) throw new ToolExecutionSuspendedError(failure.approvals, results.filter((result): result is ToolExecutionResult => Boolean(result)));
        throw failure;
      }
      start = end;
    }
    return results;
  }

  if (!parallel || validatedCalls.length <= 1) {
    for (const [index, item] of validatedCalls.entries()) {
      try {
        await executeSingleTool(item, index);
      } catch (error) {
        if (error instanceof ToolExecutionSuspendedError) {
          throw new ToolExecutionSuspendedError(
            error.approvals,
            results.filter((result): result is ToolExecutionResult => Boolean(result))
          );
        }
        throw error;
      }
      if (stopOnError && results[index]?.isError) {
        throw new Error(`Tool "${item.call.name}" failed: ${results[index]?.error?.message ?? "Unknown tool error."}`);
      }
    }
    return results;
  }

  let cursor = 0;
  let failed = false;
  const workers = Array.from({ length: Math.min(maxConcurrency, validatedCalls.length) }, async () => {
    while (cursor < validatedCalls.length && !failed) {
      const index = cursor++;
      try {
        await executeSingleTool(validatedCalls[index], index);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  });
  await Promise.all(workers);

  if (stopOnError) {
    const firstError = results.find((result) => result?.isError);
    if (firstError) {
      throw new Error(`Tool "${firstError.toolName}" failed: ${firstError.error?.message ?? "Unknown tool error."}`);
    }
  }
  return results;
};

export { normalizeMessages } from "./normalize-messages.js";

/** Rebuild step-local tools when resuming a previously planned agent batch. */
const recoveryTools = async (
  options: AnyGenerateTextOptions,
  messages: ModelMessage[],
  tools: NonNullable<ReturnType<typeof toToolSet>>
) => {
  const step = options.stepOffset;
  if (!step || !options.prepareStep) return tools;
  const prepared = await options.prepareStep({
    step, stepNumber: step - 1, steps: [], messages: structuredClone(messages),
    model: options.model, tools: toToolSet(options.tools)
  });
  return selectActiveTools(toToolSet(prepared?.tools ?? options.tools), prepared?.activeTools ?? options.activeTools) ?? {};
};

const validateToolChoice = (options: {
  model: CallModel;
  tools?: ReturnType<typeof toToolSet>;
  toolChoice?: AnyGenerateTextOptions["toolChoice"];
}) => {
  if (!options.toolChoice) {
    return;
  }

  if (!options.model.capabilities.tools) {
    throw new UnsupportedFeatureError(`Model "${options.model.provider}/${options.model.modelId}" does not support tools.`);
  }

  if (!options.model.capabilities.toolChoice) {
    throw new UnsupportedFeatureError(
      `Model "${options.model.provider}/${options.model.modelId}" does not support tool choice.`
    );
  }

  if (!options.tools || Object.keys(options.tools).length === 0) {
    throw new ValidationError('The "toolChoice" option requires at least one registered tool.');
  }

  if (typeof options.toolChoice === "object" && !options.tools[options.toolChoice.toolName]) {
    throw new ValidationError(`The selected tool "${options.toolChoice.toolName}" is not registered.`);
  }
};

// Preflight fixed requests synchronously, then check the final plan after any step hooks.
const validateStep = (
  options: AnyGenerateTextOptions,
  messages: ModelMessage[],
  tools: ReturnType<typeof toToolSet>
) => {
  const model = callModel(options.model, options.providerOptions);
  validateInputParts(model, messages);
  validateReasoningSupport(model, options.reasoning);
  validateToolChoice({ model, tools, toolChoice: options.toolChoice });
  if (tools && !model.capabilities.tools) {
    throw new UnsupportedFeatureError(`Model "${model.provider}/${model.modelId}" does not support tools.`);
  }
  if (options.structuredOutput?.mode === "native" && !model.capabilities.structuredOutput) {
    throw new UnsupportedFeatureError("Model does not support native structured output.");
  }
  return model;
};

type PlannedStep = Awaited<ReturnType<typeof planStep>>;

const executorOperations: ExecutorOperations<AnyGenerateTextOptions, PlannedStep, ToolPreflightResult> = {
  toRequest,
  recoveryTools,
  planStep,
  assertEgress,
  preflightTools,
  preflightModelResponse,
  executeTools,
  aggregateUsage: aggregateTokenUsage,
  present: (options, output, active) => attachOutput(options, presentOutput(output, active))
};

const prepareExecution = (input: GenerateTextOptions<any, any>) => {
  // A fresh, non-serializable identity spans every step of this invocation. The
  // enumerable symbol survives runtime context spreads but never enters JSON state.
  const bound = bindGenerateOptions(input);
  const options: AnyGenerateTextOptions = { ...bound, toolContext: { ...bound.toolContext,
    [Symbol.for("@zhivex-ai/core/tool-execution-scope")]: Object.freeze({}) } };
  const redaction = resolveGenerationRedaction(options.redaction);
  const maxSteps = resolveStepCeiling(options);
  const messages = buildMessages(options);
  const tools = selectActiveTools(toToolSet(options.tools), options.activeTools);
  return { execution: { options, redaction, maxSteps, messages, tools: tools ?? {} }, tools };
};

const batchAdapter = (
  options: AnyGenerateTextOptions,
  redaction: ActiveGenerationRedaction | undefined
): StepAdapter<PlannedStep> => {
  let effectsPossible = false;
  return {
    onToolEffects: () => { effectsPossible = true; },
    checkAbort(point, betweenSteps) {
      // Stop between steps, after tool results are checkpointed. The first dispatch
      // leaves cancellation to the adapter, and a completed response is still reported.
      if (betweenSteps && (point === "before-step" || point === "before-dispatch")) throwIfAborted(options.abortSignal);
    },
    async execute(planned) {
      const startedAt = Date.now();
      let response: GenerateResult;
      try {
        response = await planned.model.generate(planned.request);
      } catch (error) {
        throw withPossibleToolEffects(error, effectsPossible);
      }
      recordStepTiming(planned.request, planned.model, startedAt);
      const responseMessages = resultMessages(response);
      const toolCalls = extractToolCalls(responseMessages);
      const stored = sealGenerateResult({ ...response, messages: responseMessages }, redaction);
      return { response: stored, messages: stored.messages ?? [], toolCalls, preflightResponse: response };
    }
  };
};

export const generateText = async <
  TModel extends LanguageModel,
  TContext = unknown
>(
  input: GenerateTextOptions<TModel, TContext>
): Promise<GenerateTextOutput> => {
  const { execution, tools } = prepareExecution(input);
  const { options } = execution;
  if (!options.prepareStep) {
    validateStep(options, options.prepareModelMessages ? [] : execution.messages, tools);
  }
  return executeGeneration(execution, executorOperations, batchAdapter(options, execution.redaction));
};

const assertStreamingSupport = (model: LanguageModel, capabilities: { streaming: boolean }) => {
  if (!model.stream || !capabilities.streaming) {
    throw new ValidationError(`Model "${model.provider}/${model.modelId}" does not support streaming.`);
  }
};

export const streamText = <
  TModel extends LanguageModel,
  TContext = unknown
>(
  input: GenerateTextOptions<TModel, TContext>
): StreamTextResult => {
  const { execution, tools } = prepareExecution(input);
  let options = execution.options;
  const activeRedaction = execution.redaction;
  const missingFinishMode = options.missingFinishMode ?? "ignore";
  if (missingFinishMode !== "ignore" && missingFinishMode !== "error") {
    throw new ValidationError('The "missingFinishMode" option must be "ignore" or "error".');
  }
  if (!options.prepareStep) {
    const effective = validateStep(options, options.prepareModelMessages ? [] : execution.messages, tools);
    assertStreamingSupport(options.model, effective.capabilities);
  }

  const broadcast = new BoundedReplayBroadcast<StreamEvent>(options.streamBuffer);
  const cancellation = new AbortController();
  const cancellationSignal = createMergedAbortSignal(options.abortSignal, cancellation.signal);
  options = { ...options, abortSignal: cancellationSignal.signal };
  let finalResultPromise: Promise<GenerateTextOutput> | undefined;
  let effectsPossible = false;

  const reasoningFilter = activeRedaction?.reasoning
    ? createReasoningEventFilter<StreamEvent>(activeRedaction.reasoning)
    : undefined;
  const emit = async (event: StreamEvent, terminal = false) => {
    // Progressive binary previews are useful only to live consumers. Retaining
    // them for collect(), textStream, or a late eventStream replay duplicates
    // potentially large buffers without changing the final generated result.
    await broadcast.publish(event, {
      replay: event.type !== "image-generation" || !event.partial,
      terminal
    });
  };
  const publish = async (event: StreamEvent, terminal = false) => {
    if (!reasoningFilter) return emit(event, terminal);
    const events = reasoningFilter.push(event);
    for (let index = 0; index < events.length; index += 1) {
      await emit(events[index]!, terminal && index === events.length - 1);
    }
  };

  const createEventStream = (
    accepts: (event: StreamEvent) => boolean = () => true
  ) => broadcast.stream(accepts);

  const adapter: StepAdapter<PlannedStep> = {
    checkAbort: () => options.abortSignal?.throwIfAborted(),
    validatePlan: (planned) => assertStreamingSupport(planned.model, planned.capabilities),
    publish,
    async complete(result) {
      await publish({ type: "finish", ...result, scope: "operation" }, true);
      broadcast.close();
    },
    onToolEffects: () => { effectsPossible = true; },
    async execute(planned, step) {
      const { request } = planned;
      const startedAt = Date.now();
      const stream = await planned.model.stream!(request);
      const stepParts: ModelMessage["parts"] = [];
      // Default adapters collect text first. Signed histories must keep interleaved blocks in order.
      const textParts: ModelMessage["parts"] = planned.capabilities.preserveStreamPartOrder ? stepParts : [];
      let textBuffer = "";
      let plainTextStart = 0;
      const flushPlainText = () => {
        if (plainTextStart < textBuffer.length) {
          textParts.push({ type: "text", text: textBuffer.slice(plainTextStart) });
        }
        plainTextStart = textBuffer.length;
      };
      const textRedactor = activeRedaction?.output
        ? createHeldTextRedactor(
          (text) => activeRedaction.policy.redactText(text),
          holdbackForPolicy(activeRedaction.policy)
        )
        : undefined;
      const generatedImages: NonNullable<GenerateResult["images"]> = [];
      let finishReason = normalizeFinishReason("stop");
      let providerFinishReason: string | undefined;
      let providerRequestCount: number | undefined;
      let usage = undefined;
      let pendingFinish: Extract<StreamEvent, { type: "finish" }> | undefined;
      let finished = false;

      for await (const event of stream) {
        options.abortSignal?.throwIfAborted();
        // The runner catch publishes one terminal error and rejects collect().
        // Do not execute tool calls accumulated from a failed provider response.
        if (event.type === "error") throw event.error;

        if (event.type === "text-delta" && textRedactor) {
          // Held text must not let buffered reasoning outlive its block.
          if (reasoningFilter) for (const held of reasoningFilter.flush()) await emit(held);
          const textDelta = textRedactor.push(event.textDelta);
          if (textDelta) await publish({ ...event, textDelta });
        } else if (event.type === "tool-call" && activeRedaction?.toolInputs) {
          await publish({ ...event, toolCall: redactToolCall(event.toolCall, activeRedaction.policy) });
        } else if (event.type === "finish") {
          const stepFinish: StreamEvent = { ...event, scope: "step" };
          if (textRedactor) pendingFinish = stepFinish;
          else await publish(stepFinish);
        } else {
          await publish(event);
        }

        if (event.type === "text-delta") {
          if (event.providerMetadata) {
            flushPlainText();
            textParts.push({ type: "text", text: event.textDelta, providerMetadata: event.providerMetadata });
          }
          textBuffer += event.textDelta;
          if (event.providerMetadata) plainTextStart = textBuffer.length;
        }

        if (event.type === "tool-call" || event.type === "provider-data") {
          if (textParts === stepParts) flushPlainText();
          stepParts.push(event.type === "tool-call"
            ? toolCallPart(event.toolCall)
            : providerDataPart(event.provider, event.data));
        }

        if (event.type === "image-generation" && !event.partial) {
          generatedImages.push(event.image);
        }

        if (event.type === "finish") {
          finished = true;
          finishReason = event.finishReason;
          providerFinishReason = event.providerFinishReason;
          usage = event.usage;
          providerRequestCount = event.providerRequestCount;
        }
      }
      if (!finished && missingFinishMode === "error") {
        // Cancellation wins over truncation. Tool calls from an incomplete response never run.
        options.abortSignal?.throwIfAborted();
        throw new ParseError(`Model "${planned.model.provider}/${planned.model.modelId}" stream ended without a finish event at step ${step}.`);
      }
      flushPlainText();
      const collectedParts = textParts === stepParts || !textParts.length ? stepParts : textParts.concat(stepParts);
      let parts = collectedParts;
      if (textRedactor && activeRedaction) {
        const tail = textRedactor.flush();
        if (tail) await publish({ type: "text-delta", textDelta: tail });
        ({ text: textBuffer, parts } = selectRedactedStreamOutput(
          collectedParts, textBuffer, textRedactor.value(), (text) => activeRedaction.policy.redactText(text)
        ));
      }
      if (pendingFinish) await publish(pendingFinish);
      recordStepTiming(request, planned.model, startedAt);

      const stepMessages: ModelMessage[] = parts.length ? [{ role: "assistant", parts }] : [];
      const toolCalls = extractToolCalls(stepMessages);
      const sealedStepMessages = sealModelMessages(stepMessages, activeRedaction);
      const finalResult = sealGenerateResult({
        messages: sealedStepMessages,
        text: textBuffer,
        images: generatedImages.length ? generatedImages : undefined,
        finishReason,
        providerFinishReason,
        usage,
        ...(providerRequestCount !== undefined ? { providerRequestCount } : {})
      }, activeRedaction);

      return {
        response: finalResult,
        messages: finalResult.messages ?? sealedStepMessages,
        toolCalls,
        preflightResponse: finalResult
      };
    }
  };

  finalResultPromise = executeGeneration({ ...execution, options }, executorOperations, adapter).catch(async (error) => {
    const contextualizedError = withPossibleToolEffects(error, effectsPossible);
    if (!broadcast.isClosed) {
      const failure: StreamEvent = {
        type: "error",
        error: contextualizedError instanceof Error ? contextualizedError : new Error(String(contextualizedError))
      };
      // A failing reasoning policy must not keep the stream open.
      await (reasoningFilter ? publish(failure, true).catch(() => emit(failure, true)) : emit(failure, true));
      broadcast.close();
    }
    throw contextualizedError;
  }).finally(cancellationSignal.cleanup);
  // eventStream/textStream consumers need not call collect(). Observe the
  // rejection immediately while preserving the original promise for collect().
  void finalResultPromise.catch(() => {});

  return {
    cancel: (reason?: unknown) => {
      const error = reason ?? new DOMException("Stream cancelled.", "AbortError");
      cancellation.abort(error);
      broadcast.fail(error);
    },
    eventStream: createEventStream(),
    textStream: (async function* () {
      for await (const event of createEventStream((candidate) => candidate.type === "text-delta")) {
        if (event.type === "text-delta") {
          yield event.textDelta;
        }
      }
    })(),
    collect: async () => finalResultPromise
  };
};
