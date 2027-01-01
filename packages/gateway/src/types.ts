import type {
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
  GenerateTextOptions,
  GenerateTextOutput,
  JsonValue,
  LanguageModel,
  ModelCatalog,
  ModelCostValuation,
  ModelMessage,
  ProviderAdapter,
  StreamObjectResult,
  StreamTextResult,
  StructuredOutputConfig,
  TokenUsage,
  ToolSet
} from "@zhivex-ai/core";
import type { GatewayMetricsStore } from "./metrics.js";
import type { GatewayCircuitBreaker } from "./circuit-breaker.js";
import type { GatewayAdaptiveCandidate, GatewayAdaptiveRoutingPolicy, GatewayQualityProfile } from "./adaptive-routing.js";

/** Built-in provider IDs keep autocompletion; custom IDs must be registered on the gateway. */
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
  | "openrouter"
  | (string & {});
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

export interface GatewayModelTarget {
  provider: GatewayProviderId;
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

export interface GatewayDeployment {
  provider: GatewayProviderId;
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

export interface GatewayRequest extends GatewayGenerationOptions {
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
  primary: GatewayModelTarget;
  fallbacks?: GatewayModelTarget[];
}

export interface GatewayAgentRequest extends Omit<GatewayRequest, "messages" | "systemPrompt" | "output"> {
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

export interface GatewayAttempt {
  deploymentId?: string;
  cacheHit?: boolean;
  provider: GatewayProviderId;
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

export interface GatewayResponse {
  text: string;
  finishReason?: GenerateTextOutput["finishReason"];
  providerFinishReason?: GenerateTextOutput["providerFinishReason"];
  providerUsed: GatewayProviderId;
  modelUsed: string;
  latencyMs: number;
  attempts: GatewayAttempt[];
  usage: TokenUsage & { estimated: boolean };
  routeDecision: {
    mode: GatewayRoutingMode;
    intent: GatewayTaskIntent;
    orderedTargets: GatewayModelTarget[];
    reasonCode?: GatewayRouteDecisionReasonCode;
    reason: string;
    /** Catalog lifecycle diagnostics for all requested targets. */
    lifecycle?: Array<{ target: GatewayModelTarget; status: "deprecated" | "retired" | "retired-override"; effectiveAt: string; source: string }>;
    estimatedCosts?: ModelCostValuation[];
    adaptive?: { policyVersion: string; candidates: GatewayAdaptiveCandidate[]; exploration?: boolean; affinity?: boolean };
  };
  steps: GenerateTextOutput["steps"];
  messages: GenerateTextOutput["messages"];
  toolResults: GenerateTextOutput["toolResults"];
  /** Pending local approvals. Resume durable approvals through `runAgent()` or `streamAgent()`. */
  approvalRequests?: GenerateTextOutput["approvalRequests"];
  /** Present when the request set `output` and the call produced a terminal result. */
  output?: GenerateTextOutput["output"];
}

export type GatewayObjectSchema = StructuredOutputConfig["schema"];

export interface GatewayGenerateObjectRequest<TSchema extends GatewayObjectSchema> extends Omit<GatewayRequest, "output"> {
  schema: TSchema;
  mode?: "auto" | "native" | "prompted";
  schemaName?: string;
  schemaDescription?: string;
}

export interface GatewayObjectResponse<TSchema extends GatewayObjectSchema>
  extends Omit<GatewayResponse, "text" | "usage">,
    Omit<GenerateObjectOutput<TSchema>, "usage"> {
  text: string;
  usage: GatewayResponse["usage"];
}

export interface GatewayStreamTextResult extends Omit<StreamTextResult, "collect"> {
  collect: () => Promise<GatewayResponse>;
}

export interface GatewayAgentResponse extends Omit<AgentRunOutput, "state"> {
  state: AgentRunState & {
    routeDecision: GatewayResponse["routeDecision"];
  };
  providerUsed: GatewayProviderId;
  modelUsed: string;
  latencyMs: number;
  attempts: GatewayAttempt[];
  routeDecision: GatewayResponse["routeDecision"];
}

export interface GatewayAgentStreamResult extends Omit<AgentStreamResult, "collect"> {
  collect: () => Promise<GatewayAgentResponse>;
}

export interface GatewayStreamObjectResult<TSchema extends GatewayObjectSchema> extends Omit<StreamObjectResult<TSchema>, "collect"> {
  collect: () => Promise<GatewayObjectResponse<TSchema>>;
}

export interface GatewayRoutingScoreContext {
  mode: GatewayRoutingMode;
  intent: GatewayTaskIntent;
  target: GatewayModelTarget;
  isPrimary: boolean;
  configuredCostPer1kTokens?: number;
  catalogCostPer1kTokens?: number;
  latencyBiasMs?: number;
}

export interface GatewayConfig {
  /** Experimental public beta. Checked once per provider attempt, before cache and network. */
  egressPolicy?: EgressPolicy;
  /** Experimental, explicit destinations for decide(); independent of chat routing. */
  decisions?: Readonly<Record<string, import("./decisions.js").GatewayDecisionTarget>>;
  /** Explicit deployment registrations; unknown IDs never fall back to the default adapter. */
  deployments?: Record<string, GatewayDeployment>;
  timeoutMs?: number;
  affinity?: { ttlMs?: number; maxEntries?: number; maxScoreLoss?: number };
  admission?: import("./admission.js").GatewayAdmissionController;
  /** Maximum wait for asynchronous settlement/release before reporting failure. */
  resourceTimeoutMs?: number;
  budget?: { store: import("./budget.js").GatewayBudgetStore; currency: string; reserveAmount: number };
  cache?: { store: import("@zhivex-ai/core").GenerateCache; scope: string; timeoutMs?: number };
  /** Legacy preserves detached callbacks. Background bounds capacity; await waits per attempt. */
  observerMode?: "legacy" | "await" | "background";
  observerQueueCapacity?: number;
  adapters: Partial<Record<GatewayProviderId, ProviderAdapter>>;
  metrics?: GatewayMetricsStore;
  circuitBreaker?: GatewayCircuitBreaker;
  adaptiveRouting?: GatewayAdaptiveRoutingPolicy;
  modelCatalog?: ModelCatalog;
  /** Opt-in valuation from the detailed catalog; does not replace the legacy rate budget. */
  costAccounting?: {
    unknownCostPolicy?: GatewayUnknownCostPolicy;
    expectedOutputTokens?: number;
    cacheAssumption?: "reported" | "none";
    reasoningAccounting?: Partial<Record<GatewayProviderId, "included" | "additional">>;
  };
  providerCostsPer1kTokens?: Partial<Record<GatewayProviderId, number>>;
  latencyBiasMs?: Partial<Record<GatewayProviderId, number>>;
  unknownCostPolicy?: GatewayUnknownCostPolicy;
  /** Catalog rates used by maxCostPer1kTokens: legacy scalar (default), or conservative directional maximum. */
  costBudgetRate?: "legacy" | "conservative";
  /** Default ordering policy. Legacy retains model-name boosts; evidence uses only explicit signals. */
  routingPolicy?: {
    mode?: "legacy" | "evidence";
    /** Task-specific evaluation scores, using the same contract as adaptive routing. */
    qualityProfiles?: GatewayQualityProfile[];
    /** Rate penalty when neither configured nor catalog rates are known. Defaults to 1. */
    unknownCostPenalty?: number;
  };
  scoreTarget?: (context: GatewayRoutingScoreContext) => number;
  /** Maximum fallback targets accepted per request. Defaults to 8 and cannot exceed 32. */
  maxFallbacks?: number;
  /** Retries per target. Defaults to 2 and cannot exceed 5. */
  maxRetries?: number;
  /** Maximum provider calls across one routed operation, including agent steps. Defaults to 32 and cannot exceed 128. */
  maxTotalAttempts?: number;
  attemptTimeoutMs?: number;
  attemptTimeoutsMs?: Partial<Record<GatewayProviderId, number>>;
  /** Default replay and subscriber limits for text, object and agent streams. */
  streamBuffer?: GatewayGenerationOptions["streamBuffer"];
  /** Maximum wait between provider stream events. Defaults to 60 seconds; set false to disable. */
  streamIdleTimeoutMs?: number | false;
  streamIdleTimeoutsMs?: Partial<Record<GatewayProviderId, number | false>>;
  /** Base delay for exponential retry backoff with full jitter. Defaults to 200ms. */
  retryBackoffMs?: number;
  /**
   * Unit interval for retry jitter. Defaults to Math.random.
   * Finite values are clamped to [0, 1].
   */
  retryRandom?: () => number;
  /** Maximum time spent awaiting a best-effort observer. Defaults to 1 second. */
  observerTimeoutMs?: number;
  onAttempt?: (attempt: GatewayAttempt & {
    retry: number;
    targetRank: number;
    abortSignal: AbortSignal;
  }) => void | Promise<void>;
  onAgentRoute?: (selection: {
    provider: GatewayProviderId;
    modelId: string;
    routeDecision: GatewayResponse["routeDecision"];
    attempts: GatewayAttempt[];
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
