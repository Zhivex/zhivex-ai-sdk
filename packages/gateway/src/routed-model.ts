import { isProviderToolCallError } from "./core-errors.js";
import {
  createStructuredOutputPrompt, createTextMessage, validateMessageParts,
  type GenerateResult, type LanguageModel, type ModelGenerateInput, type StreamEvent, type TokenUsage
} from "@zhivex-ai/core/generation";
import { GatewayAdmissionError } from "./admission.js";
import { GatewayBudgetError } from "./budget.js";
import { GatewayCircuitOpenError } from "./circuit-breaker.js";
import { cachedResults } from "./cache.js";
import type { createGatewayExecutor } from "./execution.js";
import { hasToolHistory } from "./history.js";
import type { GatewayMetricsHandle, GatewayMetricOutcome } from "./metrics.js";
import {
  abortableSleep, createAttemptControl, createIdleEventReader, getAttemptTimeoutMs, getMaxRetries,
  getMaxTotalAttempts, getStreamIdleTimeoutMs, isEgressDeniedError, normalizeError, retryBackoffMs, type ErrorDisposition
} from "./attempt-policy.js";
import {
  abortReason, createAttempt, historySkipReason, historyTransport, modelForCall, supportsReasoning, type RouteCandidate, type RouteContext
} from "./route.js";
import { GatewayError, type GatewayConfig, type GatewayModelTarget } from "./types.js";

const historyInputSkipReason = (model: LanguageModel, input: ModelGenerateInput) => {
  if (!hasToolHistory(input.messages)) return undefined;
  if (historyTransport(model) === "json" && input.messages.some((message) => {
    let seenCall = false;
    return message.parts.some((part) => {
      if (part.type === "tool-call") seenCall = true;
      return seenCall && part.type === "text";
    });
  })) return "Skipped because the destination cannot preserve text interleaved after tool calls.";
  if (model.provider !== "deepseek" && model.provider !== "qwen") return undefined;
  const options = input.providerOptions ?? {};
  const thinking = options.thinking as { type?: string } | undefined;
  if ((input.reasoning && (input.reasoning.effort !== "none" || input.reasoning.includeThoughts)) ||
      thinking?.type === "enabled" || options.enable_thinking === true ||
      (options.reasoning_effort !== undefined && options.reasoning_effort !== "none") ||
      options.thinking_budget !== undefined) {
    return "Skipped because portable tool history cannot replay provider-specific thinking state.";
  }
  return undefined;
};

const prepareHistoryInput = (model: LanguageModel, input: ModelGenerateInput, enabled: boolean): ModelGenerateInput => {
  if (!enabled) return input;
  const providerOptions = { ...(input.providerOptions ?? {}) };
  // Portable replay contains no private reasoning state. Default these hybrid models to non-thinking.
  if (model.provider === "deepseek") providerOptions.thinking = { type: "disabled" };
  if (model.provider === "qwen") providerOptions.enable_thinking = false;
  return {
    ...input,
    messages: structuredClone(input.messages),
    toolResultFormat: historyTransport(model) === "json" ? "envelope" : input.toolResultFormat,
    providerOptions
  };
};

const modelInputSkipReason = (model: LanguageModel, input: ModelGenerateInput): string | undefined => {
  if ((input.tools || hasToolHistory(input.messages)) && !model.capabilities.tools) {
    return "Skipped because model does not support tools.";
  }
  if (!supportsReasoning(model, input.reasoning)) {
    return "Skipped because model does not support reasoning.";
  }
  if (input.toolChoice && !model.capabilities.toolChoice) {
    return "Skipped because model does not support tool choice.";
  }
  try {
    validateMessageParts(model, input.messages);
  } catch {
    return "Skipped because model does not support the message parts.";
  }
  if (input.structuredOutput?.mode === "native" && !model.capabilities.structuredOutput) {
    return "Skipped because model does not support native structured output.";
  }
  return undefined;
};

export const createRoutedLanguageModel = (
  config: GatewayConfig,
  executor: ReturnType<typeof createGatewayExecutor>,
  context: RouteContext
): LanguageModel => {
  const beginMetrics = (target: GatewayModelTarget, signal?: AbortSignal) => {
    let handle: GatewayMetricsHandle | undefined;
    try { handle = config.metrics?.begin(target); } catch { /* Metrics cannot affect execution. */ }
    let ended = false;
    const end = (outcome: GatewayMetricOutcome, outputTokens?: number) => {
      if (ended) return; ended = true;
      signal?.removeEventListener("abort", onAbort);
      try { handle?.end(outcome, outputTokens); } catch { /* Best effort. */ }
    };
    const onAbort = () => end("cancelled");
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    return { end, firstText: () => { try { handle?.firstText(); } catch { /* Best effort. */ } } };
  };

  const first = context.candidates[0]!;
  // Core validates a prepared step before dispatch. Defer that choice to the per-candidate checks.
  const deferredCapabilities = context.preparedSteps
    ? Object.fromEntries((["tools", "toolChoice", "vision", "files", "audioInput"] as const)
      .filter(key => context.candidates.some(candidate => candidate.model.capabilities[key] === true))
      .map(key => [key, true]))
    : undefined;
  const maxTotalAttempts = getMaxTotalAttempts(config);
  let totalProviderAttempts = 0;
  const prepareInput = (model: LanguageModel, input: ModelGenerateInput): ModelGenerateInput => {
    const structured = input.structuredOutput;
    if (!context.autoObject || !structured || model.capabilities.structuredOutput) return input;
    return {
      ...input,
      structuredOutput: undefined,
      messages: [...input.messages, createTextMessage("system", createStructuredOutputPrompt(structured.schema, {
        name: structured.name, description: structured.description
      }))]
    };
  };
  const dispositionFor = (error: unknown): ErrorDisposition => {
    const disposition = normalizeError(error);
    if (context.toolHistory && !(isProviderToolCallError(disposition.error)) && !isEgressDeniedError(disposition.error)) {
      disposition.error = new GatewayError(
        "Gateway provider failed while continuing tool history.",
        disposition.error.retryable
      );
    }
    return disposition;
  };

  const admissionMessageJsonLength = (messages: ModelGenerateInput["messages"], maxTokens: number | undefined) =>
    config.admission && maxTokens !== undefined ? JSON.stringify(messages).length : undefined;

  const providerRequestLimit = (input: ModelGenerateInput) => Math.min(
    input.maxProviderRequests ?? Number.MAX_SAFE_INTEGER,
    (config.budget || config.admission) ? 1 : maxTotalAttempts - totalProviderAttempts + 1
  );
  const recordInternalRequests = (count?: number) => {
    if (count !== undefined && Number.isSafeInteger(count) && count > 1) totalProviderAttempts += count - 1;
  };
  const reserveProviderAttempt = () => {
    if (totalProviderAttempts >= maxTotalAttempts) {
      throw new GatewayError(
        `Gateway operation exceeded the configured maximum of ${maxTotalAttempts} provider attempts.`,
        false
      );
    }
    totalProviderAttempts += 1;
  };

  const recordInputSkip = async (candidate: RouteCandidate, message: string) => {
    await context.recordAttempt(
      createAttempt(candidate.target, false, 0, candidate.targetRank, {
        reasonCode: "operation-skip",
        errorMessage: message
      })
    );
  };

  const throwFinalError = (lastAttemptError?: ErrorDisposition["error"]): never => {
    if (isProviderToolCallError(lastAttemptError)) throw lastAttemptError;
    if (isEgressDeniedError(lastAttemptError)) throw lastAttemptError;
    if (context.attempts.at(-1)?.reasonCode === "circuit-open") throw new GatewayCircuitOpenError();
    if (context.attempts.at(-1)?.reasonCode === "admission-denied") throw new GatewayAdmissionError();
    throw new GatewayError(
      context.attempts.at(-1)?.errorMessage ?? "All gateway attempts failed.",
      false
    );
  };

  // Both modes share candidate selection, permits, attempt accounting and retry policy.
  // After the first event the returned iterator owns completion and cannot re-enter this loop.
  function dispatch(input: ModelGenerateInput, streaming: false): Promise<GenerateResult>;
  function dispatch(input: ModelGenerateInput, streaming: true): Promise<AsyncIterable<StreamEvent>>;
  async function dispatch(input: ModelGenerateInput, streaming: boolean): Promise<GenerateResult | AsyncIterable<StreamEvent>> {
    await context.flushAttempts();
    let lastAttemptError: ErrorDisposition["error"] | undefined;
    const previous = context.candidates.find(candidate => candidate.target === context.winner?.target);
    const candidates = previous
      ? [previous, ...context.candidates.filter(candidate => candidate !== previous)]
      : context.candidates;
    const maxRetries = getMaxRetries(config);
    let sharedMessageJsonLength: number | undefined;
    let measuredSharedMessages = false;
    const messageJsonLengthFor = (messages: ModelGenerateInput["messages"], maxTokens: number | undefined) => {
      if (messages !== input.messages) return admissionMessageJsonLength(messages, maxTokens);
      if (!measuredSharedMessages) {
        sharedMessageJsonLength = admissionMessageJsonLength(input.messages, input.maxTokens);
        measuredSharedMessages = true;
      }
      return sharedMessageJsonLength;
    };

    for (const selected of candidates) {
      let candidate = selected;
      if (selected.model.resolveCapabilities) {
        try {
          candidate = { ...selected, model: modelForCall(selected.model, input.providerOptions) };
        } catch {
          await recordInputSkip(selected, "Skipped because the model could not resolve its capabilities.");
          continue;
        }
      }
      const candidateInput = prepareInput(candidate.model, input);
      const inputSkipReason = modelInputSkipReason(candidate.model, candidateInput) ??
        (context.toolHistory ? historySkipReason(candidate.model, hasToolHistory(input.messages)) ?? historyInputSkipReason(candidate.model, input) : undefined);
      if (inputSkipReason) {
        await recordInputSkip(candidate, inputSkipReason);
        continue;
      }
      if (streaming && (!candidate.model.stream || !candidate.model.capabilities.streaming)) {
        await recordInputSkip(candidate, "Skipped because model does not support streaming.");
        continue;
      }
      const messageJsonLength = messageJsonLengthFor(candidateInput.messages, candidateInput.maxTokens);

      for (let retry = 0; retry <= maxRetries; retry += 1) {
        const timeoutMs = getAttemptTimeoutMs(config, candidate.target.provider);
        const permit = config.circuitBreaker?.acquire(candidate.target);
        if (config.circuitBreaker && !permit) {
          await context.recordAttempt(createAttempt(candidate.target, false, 0, candidate.targetRank, { reasonCode: "circuit-open", errorMessage: "Destination circuit is open or probe capacity is exhausted." }));
          break;
        }
        try { reserveProviderAttempt(); } catch (error) { permit?.end("neutral"); throw error; }
        const attemptStartedAt = Date.now();
        const control = createAttemptControl(
          input.abortSignal,
          timeoutMs
        );
        let iterator: AsyncIterator<StreamEvent> | undefined;
        const metrics = beginMetrics(candidate.target, input.abortSignal);

        try {
          const request = {
            ...prepareHistoryInput(candidate.model, candidateInput, context.toolHistory),
            abortSignal: control.signal,
            maxRetries: 0,
            maxProviderRequests: providerRequestLimit(candidateInput)
          };
          if (!streaming) {
            const result = await control.waitFor(
              executor.generate(candidate.model, candidate.target, request, context.budgetScope, context.cacheScope, messageJsonLength)
            );
            recordInternalRequests(result.providerRequestCount);
            control.stopTimeout();
            metrics.end(cachedResults.has(result) ? "cache" : "success", result.usage?.outputTokens);
            permit?.end(cachedResults.has(result) ? "neutral" : "success");
            await context.recordAttempt(
              createAttempt(candidate.target, true, Date.now() - attemptStartedAt, candidate.targetRank, {
                retry,
                reasonCode: "provider-success",
                ...(cachedResults.has(result) ? { cacheHit: true } : {}),
                ...(config.costAccounting ? { usage: result.usage } : {}),
                ...(result.providerRequestCount !== undefined ? { providerRequestCount: result.providerRequestCount } : {})
              })
            );
            await context.lock(candidate);
            control.dispose();
            return result;
          }
          const providerStream = await control.waitFor(
            executor.stream(candidate.model, candidate.target, request, context.budgetScope, messageJsonLength)
          );
          iterator = providerStream[Symbol.asyncIterator]();
          const firstEvent = await control.waitFor(iterator.next());

          if (firstEvent.done) {
            throw new GatewayError("Provider stream ended before emitting an event.", false);
          }
          if (firstEvent.value.type === "error") {
            throw firstEvent.value.error;
          }
          if (firstEvent.value.type === "text-delta") metrics.firstText();

          control.stopTimeout();
          await context.lock(candidate);
          const streamIdleTimeoutMs = getStreamIdleTimeoutMs(
            config,
            candidate.target.provider
          );
          const reader = createIdleEventReader(control, iterator, streamIdleTimeoutMs);

          return (async function* () {
            let completed = false;
            let providerRequestCount = firstEvent.value.type === "finish" ? firstEvent.value.providerRequestCount : undefined;
            if (providerRequestCount !== undefined) recordInternalRequests(providerRequestCount);
            let usage: TokenUsage | undefined = firstEvent.value.type === "finish" ? firstEvent.value.usage : undefined;
            try {
              yield firstEvent.value;
              for (;;) {
                const next = await reader.nextEvent();
                if (next.done) {
                  completed = true;
                  metrics.end("success", usage?.outputTokens);
                  permit?.end("success");
                  await context.recordAttempt(createAttempt(candidate.target, true, Date.now() - attemptStartedAt, candidate.targetRank, {
                    retry, reasonCode: "provider-success", ...(config.costAccounting ? { usage } : {}),
                    ...(providerRequestCount !== undefined ? { providerRequestCount } : {})
                  }));
                  return;
                }
                if (next.value.type === "error") throw next.value.error;
                if (next.value.type === "text-delta") metrics.firstText();
                if (next.value.type === "finish") {
                  if (next.value.usage) usage = { ...usage, ...next.value.usage };
                  if (next.value.providerRequestCount !== undefined && providerRequestCount === undefined) {
                    providerRequestCount = next.value.providerRequestCount;
                    recordInternalRequests(providerRequestCount);
                  }
                }
                yield next.value;
              }
            } catch (error) {
              const aborted = input.abortSignal?.aborted === true;
              metrics.end(aborted ? "cancelled" : "error");
              if (isProviderToolCallError(error)) recordInternalRequests(error.providerRequestCount);
              const disposition = dispositionFor(error);
              permit?.end(aborted ? "neutral" : disposition.retrySameTarget ? "retryable-error" : "neutral", disposition.retryAfterMs);
              const diagnostic = disposition.error;
              // Validated terminal tool-error counters supersede earlier finish usage.
              if (isProviderToolCallError(diagnostic) && diagnostic.usage) usage = diagnostic.usage;
              const failure = aborted ? abortReason(input.abortSignal!) : context.toolHistory ? diagnostic : error;
              await context.recordAttempt(createAttempt(candidate.target, false, Date.now() - attemptStartedAt, candidate.targetRank, {
                retry,
                ...(config.costAccounting || isProviderToolCallError(diagnostic) ? { usage } : {}),
                ...(isProviderToolCallError(diagnostic) ? {
                  confirmedUsage: diagnostic.confirmedUsage, usageComplete: diagnostic.usageComplete,
                  providerRequestCount: diagnostic.providerRequestCount
                } : {}),
                reasonCode: aborted ? "request-aborted" : "provider-error",
                errorMessage: aborted ? abortReason(input.abortSignal!).message : diagnostic.message
              }));
              throw failure;
            } finally {
              if (!completed) {
                metrics.end("cancelled");
                permit?.end("neutral");
                control.abort(new DOMException("Gateway stream consumer closed.", "AbortError"));
              }
              reader.dispose();
              control.dispose();
              // Cleanup is best-effort: an iterator may ignore abort while next() is pending.
              // Never let return() mask the original failure or hold collect() open.
              if (iterator?.return) {
                try {
                  void Promise.resolve(iterator.return()).catch(() => undefined);
                } catch { /* Synchronous cleanup failures are also best-effort. */ }
              }
            }
          })();
        } catch (rawError) {
          const callerAborted = input.abortSignal?.aborted === true;
          metrics.end(callerAborted || rawError instanceof GatewayAdmissionError || rawError instanceof GatewayBudgetError ? "cancelled" : "error");
          const error = control.timedOut() ? control.timeoutError : rawError;
          control.abort(error);
          control.dispose();
          if (iterator?.return) {
            try {
              void Promise.resolve(iterator.return()).catch(() => undefined);
            } catch { /* Cleanup must not prevent fallback. */ }
          }

          if (callerAborted) {
            permit?.end("neutral");
            await context.recordAttempt(
              createAttempt(candidate.target, false, Date.now() - attemptStartedAt, candidate.targetRank, {
                retry,
                reasonCode: "request-aborted",
                errorMessage: abortReason(input.abortSignal!).message
              })
            );
            throw abortReason(input.abortSignal!);
          }

          if (isProviderToolCallError(error)) recordInternalRequests(error.providerRequestCount);
          const disposition = dispositionFor(error);
          if (!isEgressDeniedError(error) || !lastAttemptError || isEgressDeniedError(lastAttemptError)) {
            lastAttemptError = disposition.error;
          }
          permit?.end(disposition.retrySameTarget ? "retryable-error" : "neutral", disposition.retryAfterMs);
          await context.recordAttempt(
            createAttempt(candidate.target, false, Date.now() - attemptStartedAt, candidate.targetRank, {
              retry,
              reasonCode: isEgressDeniedError(error) ? "egress-denied" : error instanceof GatewayAdmissionError ? "admission-denied" : error instanceof GatewayBudgetError ? "budget-denied" : "provider-error",
              errorMessage: disposition.error.message,
              ...(isProviderToolCallError(error) ? {
                usage: error.usage, confirmedUsage: error.confirmedUsage,
                usageComplete: error.usageComplete, providerRequestCount: error.providerRequestCount
              } : {})
            })
          );

          if (!disposition.fallbackNextTarget) throw disposition.error;
          if (config.circuitBreaker?.snapshot(candidate.target)?.state === "open") break;
          if (retry < maxRetries && disposition.retrySameTarget) {
            await abortableSleep(retryBackoffMs(config, retry, disposition.retryAfterMs), input.abortSignal);
            continue;
          }
          break;
        }
      }
    }

    return throwFinalError(lastAttemptError);
  }

  return {
    get provider() {
      return (context.winner ?? first).target.provider;
    },
    get modelId() {
      return (context.winner ?? first).target.modelId;
    },
    get capabilities() {
      const selected = context.winner?.model.capabilities ?? first.model.capabilities;
      const capabilities = deferredCapabilities ? { ...selected, ...deferredCapabilities } : selected;
      // Keep the schema in Core input; each destination resolves auto independently.
      return context.autoObject ? { ...capabilities, structuredOutput: true } : capabilities;
    },
    generate: input => dispatch(input, false),
    stream: input => dispatch(input, true)
  };
};
