import { createGatewayDecide } from "./decisions.js";
import { operationControl } from "./operation.js";
import { createGatewayExecutor } from "./execution.js";
import { createRouter } from "./routing.js";
import { createAgentOperations } from "./agent-routing.js";
import { createRoutedLanguageModel } from "./routed-model.js";
import {
  estimateTokens, getInputText, guardPrepareStep, historyAbortSignal, requestHasToolHistory, resolveStreamBuffer,
  targetForResult, type CreateRoute, type RouteOptions
} from "./route.js";
import { gatewayMessagesToModelMessages } from "./compat.js";
import {
  generateObject, generateText, streamObject, streamText,
  type GenerateObjectOptions, type GenerateObjectOutput, type GenerateTextOptions, type GenerateTextOutput,
  type LanguageModel, type StreamObjectResult, type TokenUsage
} from "@zhivex-ai/core/generation";
import {
  GatewayError, type GatewayAgentRequest, type GatewayAgentResponse, type GatewayAgentStreamResult, type GatewayAttempt, type GatewayConfig, type GatewayGenerateObjectRequest,
  type GatewayModelTarget, type GatewayObjectResponse, type GatewayObjectSchema, type GatewayProviderId, type GatewayRequest, type GatewayResponse,
  type GatewayStreamObjectResult, type GatewayStreamTextResult
} from "./types.js";

export type { GatewayDecisionTarget, GatewayDecisionRequest, GatewayDecisionResult } from "./decisions.js";
export { GatewayDeadlineError } from "./operation.js";
export { createGatewayAdmissionController, GatewayAdmissionError } from "./admission.js";
export type { GatewayAdmissionController, GatewayAdmissionLease, GatewayAdmissionOptions } from "./admission.js";
export { createGatewayBudgetStore, GatewayBudgetError } from "./budget.js";
export type { GatewayBudgetStore, GatewayBudgetReservation, GatewayBudgetSnapshot } from "./budget.js";
export { createGatewayRoutingPolicy } from "./adaptive-routing.js";
export type { GatewayAdaptiveCandidate, GatewayAdaptiveRoutingPolicy, GatewayQualityProfile } from "./adaptive-routing.js";
export { createGatewayCircuitBreaker, GatewayCircuitOpenError } from "./circuit-breaker.js";
export type { GatewayCircuitBreaker, GatewayCircuitOptions, GatewayCircuitPermit, GatewayCircuitSnapshot, GatewayCircuitState } from "./circuit-breaker.js";
export { createGatewayMetrics } from "./metrics.js";
export type { GatewayMetricsHandle, GatewayMetricsOptions, GatewayMetricsSnapshot, GatewayMetricsStore, GatewayMetricOutcome } from "./metrics.js";
export { GatewayError } from "./types.js";
export type {
  GatewayAgentRequest,
  GatewayAgentResponse,
  GatewayAgentStreamResult,
  GatewayAttempt,
  GatewayAttemptReasonCode,
  GatewayConfig,
  GatewayGenerateObjectRequest,
  GatewayImageAttachment,
  GatewayInputMessage,
  GatewayMessage,
  GatewayModelTarget,
  GatewayObjectResponse,
  GatewayProviderId,
  GatewayRequest,
  GatewayResponse,
  GatewayRouteDecisionReasonCode,
  GatewayRoutingMode,
  GatewayRoutingScoreContext,
  GatewayStreamObjectResult,
  GatewayStreamTextResult,
  GatewayTaskIntent,
  GatewayUnknownCostPolicy
} from "./types.js";

type GatewayAgentsModule = typeof import("./agents.js");
let gatewayAgentsModule: Promise<GatewayAgentsModule> | undefined;
const loadGatewayAgents = (): Promise<GatewayAgentsModule> => (gatewayAgentsModule ??= import("./agents.js"));

const GATEWAY_PROVIDERS = new Set<GatewayProviderId>([
  "openai",
  "xai",
  "meta",
  "anthropic",
  "gemini",
  "vertex",
  "qwen",
  "kimi",
  "deepseek",
  "minimax",
  "zai",
  "bedrock",
  "ollama",
  "azure-openai",
  "openrouter"
]);

const normalizeUsage = (
  usage: TokenUsage | undefined,
  inputText: string,
  outputText: string
) => {
  const inputTokens = usage?.inputTokens ?? estimateTokens(inputText);
  const outputTokens = usage?.outputTokens ?? estimateTokens(outputText);
  const totalTokens = usage?.totalTokens ?? inputTokens + outputTokens;
  return {
    ...usage,
    inputTokens,
    outputTokens,
    totalTokens,
    estimated: usage?.inputTokens == null || usage?.outputTokens == null || usage?.totalTokens == null
  };
};

const objectCapabilitySkipReason = (
  model: LanguageModel,
  request: { mode?: GatewayGenerateObjectRequest<GatewayObjectSchema>["mode"] }
): string | undefined => {
  const mode = request.mode ?? "auto";

  if (mode === "native" && !model.capabilities.structuredOutput) {
    return "Skipped because model capabilities do not satisfy native structured output.";
  }
  if (mode === "prompted" && !model.capabilities.jsonMode) {
    return "Skipped because model capabilities do not satisfy prompted JSON output.";
  }
  if (mode === "auto" && !model.capabilities.structuredOutput && !model.capabilities.jsonMode) {
    return "Skipped because model capabilities do not satisfy object output.";
  }
  return undefined;
};

const objectSkip = (request: { mode?: GatewayGenerateObjectRequest<GatewayObjectSchema>["mode"] }): RouteOptions["getSkipReason"] =>
  (model) => {
    const message = objectCapabilitySkipReason(model, request);
    return message ? { reasonCode: "operation-skip", message } : undefined;
  };

const createTextOptions = (
  { model, context }: ReturnType<CreateRoute>, request: GatewayRequest, streamBuffer?: GatewayRequest["streamBuffer"]
): GenerateTextOptions<LanguageModel, any> => ({
  model,
  messages: gatewayMessagesToModelMessages(request.messages, request.systemPrompt),
  tools: request.tools,
  toolChoice: request.toolChoice,
  toolExecution: request.toolExecution,
  toolApprovalPolicy: request.toolApprovalPolicy,
  maxSteps: request.maxSteps,
  stopWhen: request.stopWhen,
  prepareStep: guardPrepareStep(request.prepareStep, context),
  output: request.output,
  redaction: request.redaction,
  streamBuffer,
  temperature: request.temperature,
  topP: request.topP,
  maxTokens: request.maxTokens,
  reasoning: request.reasoning,
  providerOptions: request.providerOptions,
  abortSignal: requestHasToolHistory(request) ? historyAbortSignal(request.abortSignal) : request.abortSignal
});

const enrichTextResult = (
  request: GatewayRequest,
  target: GatewayModelTarget,
  attempts: GatewayAttempt[],
  routeDecision: GatewayResponse["routeDecision"],
  startedAt: number,
  result: GenerateTextOutput,
  inputText?: string
): GatewayResponse => ({
  ...result,
  providerUsed: target.provider,
  modelUsed: target.modelId,
  latencyMs: Date.now() - startedAt,
  attempts: [...attempts],
  usage: normalizeUsage(result.usage, inputText ?? getInputText(request), result.text),
  routeDecision
});

const enrichObjectResult = <TSchema extends GatewayObjectSchema>(
  request: GatewayRequest,
  target: GatewayModelTarget,
  attempts: GatewayAttempt[],
  routeDecision: GatewayResponse["routeDecision"],
  startedAt: number,
  result: GenerateObjectOutput<TSchema>,
  inputText?: string
): GatewayObjectResponse<TSchema> => ({
  ...result,
  providerUsed: target.provider,
  modelUsed: target.modelId,
  latencyMs: Date.now() - startedAt,
  attempts: [...attempts],
  usage: normalizeUsage(result.usage, inputText ?? getInputText(request), result.text),
  routeDecision
});

const buildGateway = (config: GatewayConfig) => {
  for (const value of [config.resourceTimeoutMs, config.cache?.timeoutMs]) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 1 || value > 60000)) throw new GatewayError("Invalid resource/cache timeout.", false);
  }
  const executor = createGatewayExecutor(config);
  if (config.budget && (!config.modelCatalog || !config.budget.currency.trim() || !Number.isFinite(config.budget.reserveAmount) || config.budget.reserveAmount <= 0)) throw new GatewayError("Budget requires a catalog, currency and positive reservation amount.", false);
  if (config.cache && !config.cache.scope.trim()) throw new GatewayError("Cache requires an authentication scope.", false);
  const router = createRouter(config, GATEWAY_PROVIDERS);
  const createStandardRoute: CreateRoute = (request, options) => {
    const context = router.select(request, options);
    return { context, model: createRoutedLanguageModel(config, executor, context) };
  };

  const createTextRoute = (request: GatewayRequest, options: RouteOptions) => {
    const output = request.output?.type === "object" ? request.output : undefined;
    const route = createStandardRoute(request, output ? { ...options, getSkipReason: objectSkip(output) } : options);
    if (output) route.context.autoObject = (output.mode ?? "auto") === "auto";
    return route;
  };
  const createObjectRoute = <TSchema extends GatewayObjectSchema>(
    request: GatewayGenerateObjectRequest<TSchema>, options: RouteOptions
  ) => {
    if ((request as GatewayRequest).output !== undefined) {
      throw new GatewayError('Object requests use "schema". Pass "output" to generate() or streamText().', false);
    }
    const route = createStandardRoute(request, { ...options, getSkipReason: objectSkip(request) });
    route.context.autoObject = (request.mode ?? "auto") === "auto";
    return route;
  };

  const gateway = {
    ...createAgentOperations(config, createStandardRoute, loadGatewayAgents),

    async generate(request: GatewayRequest): Promise<GatewayResponse> {
      const route = createTextRoute(request, { measureInputText: true });
      const result = await generateText(createTextOptions(route, request));
      return enrichTextResult(
        request,
        targetForResult(route.context),
        route.context.attempts,
        route.context.routeDecision,
        route.context.startedAt,
        result,
        route.context.inputText
      );
    },

    streamText(request: GatewayRequest): GatewayStreamTextResult {
      const route = createTextRoute(request, {
        measureInputText: true,
        extraRequiredCapabilities: { streaming: true }
      });
      const streamResult = streamText(createTextOptions(route, request, resolveStreamBuffer(config.streamBuffer, request.streamBuffer)));

      return {
        eventStream: streamResult.eventStream,
        textStream: streamResult.textStream,
        collect: async () => {
          const result = await streamResult.collect();
          return enrichTextResult(
            request,
            targetForResult(route.context),
            route.context.attempts,
            route.context.routeDecision,
            route.context.startedAt,
            result,
            route.context.inputText
          );
        }
      };
    },

    async generateObject<TSchema extends GatewayObjectSchema>(
      request: GatewayGenerateObjectRequest<TSchema>
    ): Promise<GatewayObjectResponse<TSchema>> {
      const route = createObjectRoute(request, { measureInputText: true });
      const result = await generateObject({
        ...createTextOptions(route, request),
        schema: request.schema,
        mode: request.mode,
        schemaName: request.schemaName,
        schemaDescription: request.schemaDescription
      } as GenerateObjectOptions<TSchema>);

      return enrichObjectResult(
        request,
        targetForResult(route.context),
        route.context.attempts,
        route.context.routeDecision,
        route.context.startedAt,
        { ...result, objectMode: route.context.autoObject
          ? (route.context.winner!.model.capabilities.structuredOutput ? "native" : "prompted")
          : result.objectMode } as GenerateObjectOutput<TSchema>,
        route.context.inputText
      );
    },

    streamObject<TSchema extends GatewayObjectSchema>(
      request: GatewayGenerateObjectRequest<TSchema>
    ): GatewayStreamObjectResult<TSchema> {
      const route = createObjectRoute(request, {
        measureInputText: true,
        extraRequiredCapabilities: { streaming: true }
      });
      const streamResult = streamObject({
        ...createTextOptions(route, request, resolveStreamBuffer(config.streamBuffer, request.streamBuffer)),
        schema: request.schema,
        mode: request.mode,
        schemaName: request.schemaName,
        schemaDescription: request.schemaDescription
      } as GenerateObjectOptions<TSchema>) as StreamObjectResult<TSchema>;

      return {
        eventStream: streamResult.eventStream,
        partialObjectStream: streamResult.partialObjectStream,
        textStream: streamResult.textStream,
        collect: async () => {
          const result = await streamResult.collect();
          return enrichObjectResult(
            request,
            targetForResult(route.context),
            route.context.attempts,
            route.context.routeDecision,
            route.context.startedAt,
            { ...result, objectMode: route.context.autoObject
              ? (route.context.winner!.model.capabilities.structuredOutput ? "native" : "prompted")
              : result.objectMode },
            route.context.inputText
          );
        }
      };
    }
  };

  const snapshotRequest = <T extends { providerOptions?: GatewayRequest["providerOptions"] }>(request: T): T =>
    request.providerOptions ? { ...request, providerOptions: { ...request.providerOptions } } : request;

  const operationSignal = (request: { abortSignal?: AbortSignal }) => {
    const candidate = request as GatewayAgentRequest;
    return requestHasToolHistory(candidate) || candidate.state?.metadata?.gatewayPortableHistory === true
      ? historyAbortSignal(request.abortSignal) : request.abortSignal;
  };
  const timeoutFor = (request: { timeoutMs?: number }) => {
    for (const value of [request.timeoutMs, config.timeoutMs]) {
      if (value !== undefined && (!Number.isSafeInteger(value) || value < 1 || value > 2147483647)) throw new GatewayError("Invalid operation timeoutMs.", false);
    }
    return request.timeoutMs === undefined ? config.timeoutMs : config.timeoutMs === undefined ? request.timeoutMs : Math.min(request.timeoutMs, config.timeoutMs);
  };
  const managedCall = async <TRequest extends Pick<GatewayRequest, "abortSignal" | "timeoutMs" | "providerOptions">, TResult>(request: TRequest, start: (request: TRequest) => Promise<TResult>): Promise<TResult> => {
    const control = operationControl(operationSignal(request), timeoutFor(request));
    try { control.signal.throwIfAborted(); return await control.wait(start(snapshotRequest({ ...request, abortSignal: control.signal }))); }
    finally { control.dispose(); }
  };
  const managedStream = <TRequest extends Pick<GatewayRequest, "abortSignal" | "timeoutMs" | "providerOptions">, TResult extends { collect: () => Promise<unknown> }>(
    request: TRequest, start: (request: TRequest) => TResult
  ): TResult => {
    const timeoutMs = timeoutFor(request);
    if (!config.metrics && !config.circuitBreaker && !config.admission && !config.budget && timeoutMs === undefined) return start(snapshotRequest(request));
    const control = operationControl(operationSignal(request), timeoutMs);
    try {
      control.signal.throwIfAborted();
      const result = start(snapshotRequest({ ...request, abortSignal: control.signal }));
      const completion = control.wait(result.collect()).finally(control.dispose);
      void completion.catch(() => undefined);
      const wrapped = { ...result, collect: () => completion } as TResult;
      for (const key of ["eventStream", "textStream", "partialObjectStream"] as const) {
        const source = (result as Record<string, unknown>)[key] as AsyncIterable<unknown> | undefined;
        if (!source) continue;
        (wrapped as Record<string, unknown>)[key] = {
          [Symbol.asyncIterator]() {
            const iterator = source[Symbol.asyncIterator]();
            return {
              next: () => control.wait(Promise.resolve(iterator.next())),
              return: async () => {
                control.cancel(); control.dispose();
                try { void Promise.resolve(iterator.return?.()).catch(() => undefined); } catch { /* Best effort. */ }
                return { done: true as const, value: undefined };
              }
            };
          }
        };
      }
      return wrapped;
    } catch (error) { control.cancel(); control.dispose(); throw error; }
  };
  return {
    ...gateway,
    /** Experimental; uses only explicitly registered decision models. */
    decide: createGatewayDecide(config.decisions, config.timeoutMs),
    flushControls: executor.flush,
    flushObservers: router.flushObservers,
    diagnostics: () => ({ ...router.diagnostics(), ...executor.diagnostics() }),
    generate: (request: GatewayRequest) => managedCall(request, gateway.generate),
    generateObject: <TSchema extends GatewayObjectSchema>(request: GatewayGenerateObjectRequest<TSchema>) => managedCall(request, gateway.generateObject<TSchema>),
    runAgent: (request: GatewayAgentRequest) => managedCall(request, gateway.runAgent),
    streamText: (request: GatewayRequest) => managedStream(request, gateway.streamText),
    streamObject: <TSchema extends GatewayObjectSchema>(request: GatewayGenerateObjectRequest<TSchema>) => managedStream(request, gateway.streamObject<TSchema>),
    streamAgent: (request: GatewayAgentRequest) => managedStream(request, gateway.streamAgent)
  };
};

type GatewayWithProviders<TProvider extends string> = Omit<ReturnType<typeof buildGateway>,
  "generate" | "generateObject" | "runAgent" | "streamText" | "streamObject" | "streamAgent"
> & {
  generate: (request: GatewayRequest<TProvider>) => Promise<GatewayResponse<TProvider>>;
  generateObject: <TSchema extends GatewayObjectSchema>(request: GatewayGenerateObjectRequest<TSchema, TProvider>) => Promise<GatewayObjectResponse<TSchema, TProvider>>;
  runAgent: (request: GatewayAgentRequest<TProvider>) => Promise<GatewayAgentResponse<TProvider>>;
  streamText: (request: GatewayRequest<TProvider>) => GatewayStreamTextResult<TProvider>;
  streamObject: <TSchema extends GatewayObjectSchema>(request: GatewayGenerateObjectRequest<TSchema, TProvider>) => GatewayStreamObjectResult<TSchema, TProvider>;
  streamAgent: (request: GatewayAgentRequest<TProvider>) => GatewayAgentStreamResult<TProvider>;
};

// The first overload applies only with an explicit type argument. The original signature
// stays last so `ReturnType` and `Parameters` keep the built-in provider union.
/**
 * Provider IDs default to the built-in `GatewayProviderId` union. Opt in to custom IDs
 * explicitly, for example `createGateway<GatewayProviderId | "acme">({ adapters: { acme } })`.
 */
export const createGateway: {
  <TProvider extends string = never>(config: [TProvider] extends [never] ? never : NoInfer<GatewayConfig<TProvider>>): GatewayWithProviders<TProvider>;
  (config: GatewayConfig): ReturnType<typeof buildGateway>;
} = buildGateway as unknown as (...args: any[]) => any;
