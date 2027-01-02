import type {
  AdaptedStandardSchema,
  AgentApprovalResponse,
  AgentDefinition,
  EgressPolicy,
  AgentRunInput,
  AgentCapabilities,
  AgentHookFailurePolicy,
  AgentHandoff,
  AgentMemoryStore,
  AgentRunPolicy,
  AgentRunOutput,
  AgentRunState,
  AgentRunStore,
  AgentStoreScope,
  AgentStreamResult,
  AgentSupportTier,
  AgentTelemetryObserver,
  GenerateObjectOutput,
  GenerateOutputOption,
  GenerateTextOptions,
  GenerateTextOutput,
  InferGenerateOutput,
  JsonValue,
  LanguageModel,
  ModelCatalog,
  ModelCostValuation,
  ModelMessage,
  ProviderAdapter,
  StandardSchemaV1,
  StreamObjectResult,
  StreamTextResult,
  StructuredOutputConfig,
  TokenUsage,
  ToolSet
} from "@zhivex-ai/core";
import type { GatewayMetricsStore } from "./metrics.js";
import type { GatewayCircuitBreaker } from "./circuit-breaker.js";
import type { GatewayAdaptiveCandidate, GatewayAdaptiveRoutingPolicy, GatewayQualityProfile } from "./adaptive-routing.js";

export type GatewayProviderId =
  | "openai"
  | "xai"
  | "meta"
  | "anthropic"
  | "gemini"
  | "vertex"
  | "qwen"
  | "kimi"
  | "deepseek"
  | "minimax"
  | "zai"
  | "bedrock"
  | "ollama"
  | "azure-openai"
  | "openrouter";
export type GatewayRoutingMode = "speed" | "balanced" | "quality";
export type GatewayTaskIntent = "chat" | "reasoning" | "tool-heavy";
export type GatewayUnknownCostPolicy = "reject" | "allow";
export type GatewayAttemptReasonCode =
  | "model-lifecycle"
  | "model-capabilities"
  | "agent-capabilities"
  | "cost-budget"
  | "operation-skip"
  | "request-aborted"
  | "provider-error"
  | "provider-success"
  | "circuit-open"
  | "admission-denied"
  | "budget-denied"
  | "egress-denied";
export type GatewayRouteDecisionReasonCode =
  | "routing-speed"
  | "routing-balanced"
  | "routing-quality"
  | "routing-adaptive";

export interface GatewayImageAttachment {
  dataUrl: string;
  mimeType: string;
}

export interface GatewayMessage {
  role: "user" | "assistant";
  content: string;
  images?: GatewayImageAttachment[];
}

/** Legacy text/image messages or canonical core messages. See the supported history subset in README. */
export type GatewayInputMessage = GatewayMessage | ModelMessage;

/** Pass `GatewayProviderId | "custom"` as `TProvider` to opt in to custom provider IDs. */
export interface GatewayModelTarget<TProvider extends string = GatewayProviderId> {
  provider: TProvider;
  modelId: string;
  /** Identifies a separately configured endpoint/region/credential. */
  deploymentId?: string;
  /**
   * Declared region checked by an egress policy. When `deploymentId` is set, this
   * label must match the deployment registration or be omitted.
   */
  region?: string;
  /**
   * Declared hostname or absolute http(s) URL checked by an egress policy.
   * When `deploymentId` is set, this label must match the deployment registration or be omitted.
   */
  endpoint?: string;
}

export interface GatewayDeployment<TProvider extends string = GatewayProviderId> {
  provider: TProvider;
  adapter: ProviderAdapter;
  /** Explicitly permit catalog-retired IDs served by this private deployment. */
  allowRetiredModels?: boolean;
  /** Server-owned region authorized by the egress policy. */
  region?: string;
  /** Server-owned hostname or absolute http(s) URL authorized by the egress policy. */
  endpoint?: string;
}

/** Core generation options the gateway forwards. Model selection, retries and egress stay with the gateway. */
type GatewayGenerationOption =
  | "temperature"
  | "topP"
  | "maxTokens"
  | "tools"
  | "toolChoice"
  | "toolExecution"
  | "toolApprovalPolicy"
  | "maxSteps"
  | "stopWhen"
  | "prepareStep"
  | "output"
  | "redaction"
  | "streamBuffer"
  | "reasoning"
  | "providerOptions"
  | "abortSignal"
  | "timeoutMs";

type GatewayGenerationOptions = Pick<GenerateTextOptions<LanguageModel, any>, GatewayGenerationOption>;

export interface GatewayRequest<TProvider extends string = GatewayProviderId> extends GatewayGenerationOptions {
  messages: GatewayInputMessage[];
  systemPrompt?: string;
  tools?: ToolSet;
  maxSteps?: number;
  /**
   * Per-step override of tools, tool choice, system or messages.
   * Returning a different `model` is rejected; choose models through `primary` and `fallbacks`.
   * Requests with this hook bypass the gateway cache.
   */
  prepareStep?: GatewayGenerationOptions["prepareStep"];
  /** Requests with stop conditions bypass the gateway cache. */
  stopWhen?: GatewayGenerationOptions["stopWhen"];
  /** Requests with an approval policy bypass the gateway cache. */
  toolApprovalPolicy?: GatewayGenerationOptions["toolApprovalPolicy"];
  /** An active redaction policy bypasses the gateway cache. */
  redaction?: GatewayGenerationOptions["redaction"];
  /** Overrides individual fields of `GatewayConfig.streamBuffer` for this request. */
  streamBuffer?: GatewayGenerationOptions["streamBuffer"];
  requiredCapabilities?: Partial<Record<"streaming" | "tools" | "structuredOutput" | "jsonMode" | "vision" | "reasoning", boolean>>;
  maxCostPer1kTokens?: number;
  routingMode?: GatewayRoutingMode;
  taskIntent?: GatewayTaskIntent;
  /** Total operation deadline, including tools, retries and observers. */
  timeoutMs?: number;
  /** Trusted application budget scope; never accept directly from an untrusted client. */
  budgetScope?: string;
  /** Cache partition, in addition to the configured authentication scope. */
  cacheScope?: string;
  /** Stable conversation/prompt-prefix key, scoped by cacheScope and budgetScope. */
  affinityKey?: string;
  primary: GatewayModelTarget<TProvider>;
  fallbacks?: GatewayModelTarget<TProvider>[];
}

export interface GatewayAgentRequest<TProvider extends string = GatewayProviderId> extends Omit<GatewayRequest<TProvider>, "messages" | "systemPrompt" | "output"> {
  /** Reuse a configured definition while routing its model through the existing Core loop. */
  agent?: AgentDefinition;
  context?: AgentRunInput["context"];
  compaction?: AgentRunInput["compaction"];
  executionEnvironment?: AgentRunInput["executionEnvironment"];
  prompt?: string;
  messages?: GatewayInputMessage[];
  system?: string;
  instructions?: string;
  agentId?: string;
  runId?: string;
  scope?: AgentStoreScope;
  idempotencyKey?: string;
  parentRunId?: string;
  state?: AgentRunState;
  approvals?: AgentApprovalResponse[];
  handoff?: AgentHandoff;
  metadata?: Record<string, JsonValue>;
  store?: AgentRunStore;
  memory?: AgentMemoryStore;
  onTelemetryEvent?: AgentTelemetryObserver;
  hookFailurePolicy?: AgentHookFailurePolicy;
  policy?: AgentRunPolicy;
  requiredAgentCapabilities?: Partial<Omit<AgentCapabilities, "supportTier">> & {
    supportTier?: AgentSupportTier;
  };
}

export interface GatewayAttempt<TProvider extends string = GatewayProviderId> {
  deploymentId?: string;
  cacheHit?: boolean;
  provider: TProvider;
  modelId: string;
  ok: boolean;
  latencyMs: number;
  errorMessage?: string;
  reasonCode?: GatewayAttemptReasonCode;
  retry?: number;
  targetRank?: number;
  /** Reported provider usage for this attempt, never an estimated request total. */
  usage?: TokenUsage;
  /** Confirmed lower bound when a later internal request has uncertain usage. */
  confirmedUsage?: TokenUsage;
  usageComplete?: boolean;
  providerRequestCount?: number;
  cost?: ModelCostValuation;
}

export interface GatewayResponse<TProvider extends string = GatewayProviderId, TOutput = unknown> {
  text: string;
  finishReason?: GenerateTextOutput["finishReason"];
  providerFinishReason?: GenerateTextOutput["providerFinishReason"];
  providerUsed: TProvider;
  modelUsed: string;
  latencyMs: number;
  attempts: GatewayAttempt<TProvider>[];
  usage: TokenUsage & { estimated: boolean };
  routeDecision: {
    mode: GatewayRoutingMode;
    intent: GatewayTaskIntent;
    orderedTargets: GatewayModelTarget<TProvider>[];
    reasonCode?: GatewayRouteDecisionReasonCode;
    reason: string;
    /** Catalog lifecycle diagnostics for all requested targets. */
    lifecycle?: Array<{ target: GatewayModelTarget<TProvider>; status: "deprecated" | "retired" | "retired-override"; effectiveAt: string; source: string }>;
    estimatedCosts?: ModelCostValuation[];
    adaptive?: { policyVersion: string; candidates: GatewayAdaptiveCandidate<TProvider>[]; exploration?: boolean; affinity?: boolean };
  };
  steps: GenerateTextOutput["steps"];
  messages: GenerateTextOutput["messages"];
  toolResults: GenerateTextOutput["toolResults"];
  /** Pending local approvals. Resume durable approvals through `runAgent()` or `streamAgent()`. */
  approvalRequests?: GenerateTextOutput["approvalRequests"];
  /** Present when the request set `output` and the call produced a terminal result. */
  output?: TOutput;
}

export type GatewayObjectSchema = StructuredOutputConfig["schema"];

export interface GatewayGenerateObjectRequest<TSchema extends GatewayObjectSchema, TProvider extends string = GatewayProviderId> extends Omit<GatewayRequest<TProvider>, "output"> {
  schema: TSchema;
  mode?: "auto" | "native" | "prompted";
  schemaName?: string;
  schemaDescription?: string;
}

export interface GatewayObjectResponse<TSchema extends GatewayObjectSchema, TProvider extends string = GatewayProviderId>
  extends Omit<GatewayResponse<TProvider>, "text" | "usage">,
    Omit<GenerateObjectOutput<TSchema>, "usage"> {
  text: string;
  usage: GatewayResponse["usage"];
}

export interface GatewayStreamTextResult<TProvider extends string = GatewayProviderId, TOutput = unknown> extends Omit<StreamTextResult, "collect"> {
  collect: () => Promise<GatewayResponse<TProvider, TOutput>>;
}

export interface GatewayAgentResponse<TProvider extends string = GatewayProviderId> extends Omit<AgentRunOutput, "state"> {
  state: AgentRunState & {
    routeDecision: GatewayResponse<TProvider>["routeDecision"];
  };
  providerUsed: TProvider;
  modelUsed: string;
  latencyMs: number;
  attempts: GatewayAttempt<TProvider>[];
  routeDecision: GatewayResponse<TProvider>["routeDecision"];
}

export interface GatewayAgentStreamResult<TProvider extends string = GatewayProviderId> extends Omit<AgentStreamResult, "collect"> {
  collect: () => Promise<GatewayAgentResponse<TProvider>>;
}

export interface GatewayStreamObjectResult<TSchema extends GatewayObjectSchema, TProvider extends string = GatewayProviderId> extends Omit<StreamObjectResult<TSchema>, "collect"> {
  collect: () => Promise<GatewayObjectResponse<TSchema, TProvider>>;
}

/** `generateObject()` and `streamObject()` request for a Standard Schema. */
export interface GatewayStandardObjectRequest<TSchema extends StandardSchemaV1<any, any>, TProvider extends string = GatewayProviderId>
  extends Omit<GatewayGenerateObjectRequest<GatewayObjectSchema, TProvider>, "schema"> {
  schema: TSchema;
  /** JSON Schema sent to the model. Required when the schema does not implement Standard JSON Schema. */
  jsonSchema?: Record<string, unknown>;
}

type GatewayTypedRequest<TProvider extends string, TOutput extends GenerateOutputOption | undefined> =
  GatewayRequest<TProvider> & { output?: TOutput };

/** @internal Generation methods that infer output types. The Zod overloads stay last for `Parameters` and `ReturnType`. */
export interface GatewayGenerationMethods<TProvider extends string> {
  generate: <TOutput extends GenerateOutputOption | undefined = GenerateOutputOption>(
    request: GatewayTypedRequest<TProvider, TOutput>
  ) => Promise<GatewayResponse<TProvider, InferGenerateOutput<TOutput>>>;
  streamText: <TOutput extends GenerateOutputOption | undefined = GenerateOutputOption>(
    request: GatewayTypedRequest<TProvider, TOutput>
  ) => GatewayStreamTextResult<TProvider, InferGenerateOutput<TOutput>>;
  generateObject: {
    <TSchema extends GatewayObjectSchema>(request: GatewayGenerateObjectRequest<TSchema, TProvider>): Promise<GatewayObjectResponse<TSchema, TProvider>>;
    <TSchema extends StandardSchemaV1<any, any>>(request: GatewayStandardObjectRequest<TSchema, TProvider>): Promise<GatewayObjectResponse<AdaptedStandardSchema<TSchema>, TProvider>>;
    <TSchema extends GatewayObjectSchema>(request: GatewayGenerateObjectRequest<TSchema, TProvider>): Promise<GatewayObjectResponse<TSchema, TProvider>>;
  };
  streamObject: {
    <TSchema extends GatewayObjectSchema>(request: GatewayGenerateObjectRequest<TSchema, TProvider>): GatewayStreamObjectResult<TSchema, TProvider>;
    <TSchema extends StandardSchemaV1<any, any>>(request: GatewayStandardObjectRequest<TSchema, TProvider>): GatewayStreamObjectResult<AdaptedStandardSchema<TSchema>, TProvider>;
    <TSchema extends GatewayObjectSchema>(request: GatewayGenerateObjectRequest<TSchema, TProvider>): GatewayStreamObjectResult<TSchema, TProvider>;
  };
}

export interface GatewayRoutingScoreContext<TProvider extends string = GatewayProviderId> {
  mode: GatewayRoutingMode;
  intent: GatewayTaskIntent;
  target: GatewayModelTarget<TProvider>;
  isPrimary: boolean;
  configuredCostPer1kTokens?: number;
  catalogCostPer1kTokens?: number;
  latencyBiasMs?: number;
}

export interface GatewayConfig<TProvider extends string = GatewayProviderId> {
  /** Experimental public beta. Checked once per provider attempt, before cache and network. */
  egressPolicy?: EgressPolicy;
  /** Experimental, explicit destinations for decide(); independent of chat routing. */
  decisions?: Readonly<Record<string, import("./decisions.js").GatewayDecisionTarget>>;
  /** Explicit deployment registrations; unknown IDs never fall back to the default adapter. */
  deployments?: Record<string, GatewayDeployment<TProvider>>;
  timeoutMs?: number;
  affinity?: { ttlMs?: number; maxEntries?: number; maxScoreLoss?: number };
  admission?: import("./admission.js").GatewayAdmissionController<TProvider>;
  /** Maximum wait for asynchronous settlement/release before reporting failure. */
  resourceTimeoutMs?: number;
  budget?: { store: import("./budget.js").GatewayBudgetStore; currency: string; reserveAmount: number };
  cache?: { store: import("@zhivex-ai/core").GenerateCache; scope: string; timeoutMs?: number };
  /** Legacy preserves detached callbacks. Background bounds capacity; await waits per attempt. */
  observerMode?: "legacy" | "await" | "background";
  observerQueueCapacity?: number;
  adapters: Partial<Record<TProvider, ProviderAdapter>>;
  metrics?: GatewayMetricsStore<TProvider>;
  circuitBreaker?: GatewayCircuitBreaker<TProvider>;
  adaptiveRouting?: GatewayAdaptiveRoutingPolicy<TProvider>;
  modelCatalog?: ModelCatalog;
  /** Opt-in valuation from the detailed catalog; does not replace the legacy rate budget. */
  costAccounting?: {
    unknownCostPolicy?: GatewayUnknownCostPolicy;
    expectedOutputTokens?: number;
    cacheAssumption?: "reported" | "none";
    reasoningAccounting?: Partial<Record<TProvider, "included" | "additional">>;
  };
  providerCostsPer1kTokens?: Partial<Record<TProvider, number>>;
  latencyBiasMs?: Partial<Record<TProvider, number>>;
  unknownCostPolicy?: GatewayUnknownCostPolicy;
  /** Catalog rates used by maxCostPer1kTokens: legacy scalar (default), or conservative directional maximum. */
  costBudgetRate?: "legacy" | "conservative";
  /** Default ordering policy. Legacy retains model-name boosts; evidence uses only explicit signals. */
  routingPolicy?: {
    mode?: "legacy" | "evidence";
    /** Task-specific evaluation scores, using the same contract as adaptive routing. */
    qualityProfiles?: GatewayQualityProfile<TProvider>[];
    /** Rate penalty when neither configured nor catalog rates are known. Defaults to 1. */
    unknownCostPenalty?: number;
  };
  scoreTarget?: (context: GatewayRoutingScoreContext<TProvider>) => number;
  /** Maximum fallback targets accepted per request. Defaults to 8 and cannot exceed 32. */
  maxFallbacks?: number;
  /** Retries per target. Defaults to 2 and cannot exceed 5. */
  maxRetries?: number;
  /** Maximum provider calls across one routed operation, including agent steps. Defaults to 32 and cannot exceed 128. */
  maxTotalAttempts?: number;
  attemptTimeoutMs?: number;
  attemptTimeoutsMs?: Partial<Record<TProvider, number>>;
  /** Default replay and subscriber limits for text, object and agent streams. */
  streamBuffer?: GatewayGenerationOptions["streamBuffer"];
  /** Maximum wait between provider stream events. Defaults to 60 seconds; set false to disable. */
  streamIdleTimeoutMs?: number | false;
  streamIdleTimeoutsMs?: Partial<Record<TProvider, number | false>>;
  /** Base delay for exponential retry backoff with full jitter. Defaults to 200ms. */
  retryBackoffMs?: number;
  /**
   * Unit interval for retry jitter. Defaults to Math.random.
   * Finite values are clamped to [0, 1].
   */
  retryRandom?: () => number;
  /** Maximum time spent awaiting a best-effort observer. Defaults to 1 second. */
  observerTimeoutMs?: number;
  onAttempt?: (attempt: GatewayAttempt<TProvider> & {
    retry: number;
    targetRank: number;
    abortSignal: AbortSignal;
  }) => void | Promise<void>;
  onAgentRoute?: (selection: {
    provider: TProvider;
    modelId: string;
    routeDecision: GatewayResponse<TProvider>["routeDecision"];
    attempts: GatewayAttempt<TProvider>[];
    targetRank: number;
    abortSignal: AbortSignal;
  }) => void | Promise<void>;
}

export class GatewayError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean
  ) {
    super(message);
    this.name = "GatewayError";
  }
}
