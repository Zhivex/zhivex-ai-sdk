import { hasToolHistory } from "./history.js";
import type { LanguageModel, ModelGenerateInput } from "@zhivex-ai/core/generation";
import { GatewayError, type GatewayAttempt, type GatewayAttemptReasonCode, type GatewayModelTarget,
  type GatewayRequest, type GatewayResponse, type GatewayTaskIntent } from "./types.js";

type RouteSkip = {
  reasonCode: Extract<
    GatewayAttemptReasonCode,
    "model-capabilities" | "agent-capabilities" | "cost-budget" | "operation-skip"
  >;
  message: string;
};

export type RouteCandidate = {
  target: GatewayModelTarget;
  targetRank: number;
  model: LanguageModel;
};

export type RouteRequest = Pick<
  GatewayRequest,
  | "primary"
  | "fallbacks"
  | "routingMode"
  | "taskIntent"
  | "requiredCapabilities"
  | "maxCostPer1kTokens"
  | "tools"
  | "toolChoice"
  | "reasoning"
  | "providerOptions"
  | "abortSignal"
  | "maxTokens"
  | "budgetScope"
  | "cacheScope"
  | "affinityKey"
> & {
  messages?: GatewayRequest["messages"];
  prompt?: string;
  systemPrompt?: string;
  system?: string;
  instructions?: string;
};

export type RouteRequiredCapabilities = NonNullable<GatewayRequest["requiredCapabilities"]> & {
  toolChoice?: boolean;
};

export type RouteContext = {
  budgetScope?: string;
  cacheScope?: string;
  autoObject?: boolean;
  toolHistory: boolean;
  /** Input text measured once for usage estimation. */
  inputText?: string;
  attempts: GatewayAttempt[];
  candidates: RouteCandidate[];
  routeDecision: GatewayResponse["routeDecision"];
  startedAt: number;
  winner?: RouteCandidate;
  flushAttempts: () => Promise<void>;
  recordAttempt: (attempt: GatewayAttempt) => Promise<void>;
  lock: (candidate: RouteCandidate) => Promise<void>;
};

export type RouteOptions = {
  defaultIntent?: GatewayTaskIntent;
  measureInputText?: boolean;
  extraRequiredCapabilities?: NonNullable<GatewayRequest["requiredCapabilities"]>;
  getSkipReason?: (model: LanguageModel, target: GatewayModelTarget) => RouteSkip | undefined;
  onWinner?: (
    candidate: RouteCandidate,
    attempts: GatewayAttempt[],
    abortSignal: AbortSignal
  ) => void | Promise<void>;
};

export type CreateRoute = (request: RouteRequest, options?: RouteOptions) => {
  context: RouteContext;
  model: LanguageModel;
};

export const boundedInteger = (
  name: string,
  value: number | undefined,
  defaultValue: number,
  options: { min: number; max: number }
) => {
  const normalized = value ?? defaultValue;
  if (
    !Number.isSafeInteger(normalized) ||
    normalized < options.min ||
    normalized > options.max
  ) {
    throw new GatewayError(
      `${name} must be a safe integer between ${options.min} and ${options.max}.`,
      false
    );
  }
  return normalized;
};

export const estimateTokens = (text: string) => Math.max(1, Math.ceil(text.trim().length / 4));

export const abortReason = (signal: AbortSignal): Error => {
  if (signal.reason instanceof Error) {
    return signal.reason;
  }
  return new DOMException("The gateway request was aborted.", "AbortError");
};

export const redactSensitiveErrorMessage = (message: string): string =>
  message
    .replace(
      /([?&](?:api[-_]?key|key|token|access[-_]?token|secret)=)[^&#\s]*/gi,
      "$1[REDACTED]"
    )
    .replace(/\b(Bearer)\s+[a-z\d._~+/=-]+/gi, "$1 [REDACTED]");

export const createAttempt = (
  target: GatewayModelTarget,
  ok: boolean,
  latencyMs: number,
  targetRank: number,
  options: Pick<GatewayAttempt, "errorMessage" | "reasonCode" | "retry" | "usage" | "cacheHit"> = {}
): GatewayAttempt => ({
  provider: target.provider,
  modelId: target.modelId,
  ...(target.deploymentId ? { deploymentId: target.deploymentId } : {}),
  ok,
  latencyMs,
  targetRank,
  ...options
});

export const getInputText = (request: { systemPrompt?: string; messages: GatewayRequest["messages"] }) =>
  `${request.systemPrompt ?? ""}\n${request.messages.map((message) => "parts" in message ? JSON.stringify(message.parts) : message.content).join("\n")}`.trim();

export const requestHasImages = (request: { messages?: GatewayRequest["messages"] }) =>
  request.messages?.some((message) => "parts" in message ? message.parts.some((part) => part.type === "image") : (message.images?.length ?? 0) > 0) ?? false;

export const requestHasToolHistory = (request: Pick<RouteRequest, "messages">) =>
  request.messages?.some((message) => "parts" in message && hasToolHistory([message])) ?? false;

// Native Anthropic support predates the optional capability. New adapters opt in explicitly.
export const historyTransport = (model: LanguageModel) =>
  model.capabilities.toolHistory ?? (model.provider === "anthropic" ? "native" : undefined);

export const historySkipReason = (model: LanguageModel, history: boolean) =>
  history && (!historyTransport(model) || !model.capabilities.tools)
    ? "Skipped because model does not support the gateway tool history contract."
    : undefined;

const historySignals = new WeakMap<AbortSignal, AbortSignal>();
export const historyAbortSignal = (signal?: AbortSignal): AbortSignal | undefined => {
  if (!signal) return undefined;
  const existing = historySignals.get(signal);
  if (existing) return existing;
  const controller = new AbortController();
  const abort = () => controller.abort(new DOMException("Gateway request aborted.", "AbortError"));
  if (signal.aborted) abort();
  else signal.addEventListener("abort", abort, { once: true });
  historySignals.set(signal, controller.signal);
  return controller.signal;
};

export const targetForResult = (context: RouteContext) =>
  (context.winner ?? context.candidates[0]!).target;

// A route is scoped to one request. Never mutate a shared adapter's static profile.
export const modelForCall = (model: LanguageModel, providerOptions: ModelGenerateInput["providerOptions"]): LanguageModel => {
  if (!model.resolveCapabilities) return model;
  return {
    provider: model.provider,
    modelId: model.modelId,
    capabilities: model.resolveCapabilities({ providerOptions }),
    resolveCapabilities: model.resolveCapabilities.bind(model),
    generate: model.generate.bind(model),
    stream: model.stream?.bind(model)
  };
};

export const supportsReasoning = (model: LanguageModel, reasoning: ModelGenerateInput["reasoning"]) => {
  if (!reasoning) return true;
  const { reasoningEfforts, reasoningModes, reasoningContexts } = model.capabilities;
  return model.capabilities.reasoning &&
    (reasoning.effort === undefined || (reasoningEfforts?.includes(reasoning.effort) ?? reasoning.effort !== "max")) &&
    (reasoning.mode === undefined || reasoningModes?.includes(reasoning.mode) === true) &&
    (reasoning.context === undefined || reasoningContexts?.includes(reasoning.context) === true);
};
