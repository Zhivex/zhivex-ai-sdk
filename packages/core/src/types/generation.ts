import type { BoundedReplayBroadcastOptions } from "../bounded-broadcast.js";
import type { EgressDeclaration, EgressPolicy } from "../egress-types.js";
import type { JsonSchemaType } from "../json-schema.js";
import type { StandardSchemaV1 } from "./schema.js";
import type {
  z,
  ZodTypeAny
} from "zod";
import type {
  AgentApprovalRequest,
  AgentApprovalResolution,
  FinishReason,
  JsonValue,
  ProviderOptions,
  ReasoningConfig,
  RetryOptions,
  StructuredOutputConfig,
  StructuredOutputMode,
  TokenUsage
} from "./common.js";
import type {
  GenerateInputSource,
  ModelMessage,
  ToolCall,
  ToolChoice,
  ToolExecutionResult
} from "./messages.js";
import type {
  LanguageModel,
  ModelGenerateInput,
  ToolApprovalObserver,
  ToolApprovalPolicy,
  ToolApprovalSigner,
  ToolCollection,
  ToolExecutionOptions,
  ToolRuntimeContext,
  ToolSet
} from "./model-tools.js";
import type {
  GenerateResult,
  ObjectStreamEvent,
  StreamEvent
} from "./stream.js";
import type {
  GroundedGenerateResult
} from "./media-data.js";
import type {
  GroundedLanguageModel
} from "./media.js";

export type ProviderOptionsOf<TModel extends LanguageModel> = TModel extends LanguageModel<infer TProviderOptions>
  ? TProviderOptions
  : ProviderOptions;

/**
 * Result of `createRedactionPolicy` or `createLatamSensitiveDataPolicy`.
 * Declared structurally so generation contracts do not import the policy module.
 */
export interface GenerationRedactionPolicy {
  redactText(text: string): string;
  redactJson<T extends JsonValue | undefined>(value: T): T;
  redactMessages(messages: ModelMessage[]): ModelMessage[];
}

/** Option bag accepted by `createRedactionPolicy`. */
export interface GenerationRedactionPolicyOptions {
  rules?: Array<{
    name?: string;
    pattern: RegExp | string;
    replacement?: string | ((match: string) => string);
  }>;
  includeEmails?: boolean;
  replacement?: string;
}

/** Per-channel switches. Every channel except `reasoning` defaults to on when a policy is set. */
export interface GenerationRedactionOptions {
  policy?: GenerationRedactionPolicy | GenerationRedactionPolicyOptions;
  /** User and system text. */
  input?: boolean;
  /** Tool-call arguments in provider requests, stream events, and returned transcripts. */
  toolInputs?: boolean;
  /** Tool results before they are stored, streamed, or sent back to the model. */
  toolResults?: boolean;
  /** Assistant text. */
  output?: boolean;
  /**
   * Experimental. Reasoning stored in `provider-data`. Off by default. `"hide"` removes it and
   * `"redact"` replaces readable reasoning with text masked by `policy`.
   * Applies to returned results and stream events. The provider, lifecycle
   * hooks, and durable agent state keep the original reasoning.
   */
  reasoning?: false | "hide" | "redact";
}

export type GenerationRedaction =
  | GenerationRedactionOptions
  | GenerationRedactionPolicy
  | GenerationRedactionPolicyOptions
  | false;

export interface StopConditionContext {
  readonly steps: readonly GenerateTextStep[];
  readonly stepCount: number;
}

/** Return true to stop before the next model call. Tool calls from the current step still run. */
export type StopCondition = (context: StopConditionContext) => boolean | Promise<boolean>;

export interface PrepareStepInfo {
  /**
   * Zero-based index of the model call about to start.
   * @deprecated Use the one-based `step`, shared with the other lifecycle hooks. Without `stepOffset`, `stepNumber` equals `step - 1`.
   */
  readonly stepNumber: number;
  /** One-based index shared with onBeforeModelStep. */
  readonly step: number;
  readonly steps: readonly GenerateTextStep[];
  readonly model: LanguageModel;
  readonly messages: readonly ModelMessage[];
  readonly tools?: ToolSet;
}

export interface PrepareStepResult {
  model?: LanguageModel | string;
  tools?: ToolCollection;
  toolChoice?: ToolChoice;
  system?: string;
  messages?: ModelMessage[];
  activeTools?: readonly string[];
}

export interface GenerateOutputOption {
  readonly type: "text" | "object";
  /** Zod schema, or the adapted form `Output.object()` creates for a Standard Schema. */
  readonly schema?: import("zod").ZodTypeAny | JsonSchemaType<any>;
  readonly name?: string;
  readonly description?: string;
  readonly mode?: StructuredOutputMode;
}

/** Value inferred for `result.output`. Stays `unknown` when the option is absent or not statically known. */
export type InferGenerateOutput<TOption> =
  0 extends 1 & TOption ? unknown
  : TOption extends { readonly type: "text" } ? string
  : TOption extends { readonly type: "object"; readonly schema: infer TSchema }
    ? TSchema extends ZodTypeAny ? z.infer<TSchema>
    : TSchema extends JsonSchemaType<infer TOutput> ? TOutput
    : unknown
  : unknown;

export type GenerateTextOptions<
  TModel extends LanguageModel = LanguageModel,
  TContext = unknown
> = RetryOptions &
  GenerateInputSource & {
    /** Language model, or a `provider/model` string resolved by `modelResolver` or `registerModelProvider`. */
    model: TModel | string;
    /** Instance-local resolver used when `model` is a string. Wins over the process registry. */
    modelResolver?: { model(identifier: string): TModel };
    system?: string;
    tools?: ToolCollection;
    /** Names of tools the model may see for this call. Other registered tools are omitted. */
    activeTools?: readonly string[];
    /** Stops the loop when any condition returns true. Omission keeps the maxSteps default of 1. */
    stopWhen?: StopCondition | readonly StopCondition[];
    /** Per-step override of model, tools, system, or messages. Applies to that step only unless messages are replaced. */
    prepareStep?: (context: PrepareStepInfo) => PrepareStepResult | undefined | Promise<PrepareStepResult | undefined>;
    /** `Output.text()` or `Output.object({ schema })`. Tools may be set in the same call. */
    output?: GenerateOutputOption;
    toolChoice?: ToolChoice;
    toolExecution?: ToolExecutionOptions;
    toolApprovalPolicy?: ToolApprovalPolicy<TContext>;
    toolApprovalSigner?: ToolApprovalSigner;
    /** Resolved local approvals supplied by a durable agent runtime. */
    toolApprovalResolutions?: AgentApprovalResolution[];
    toolContext?: ToolRuntimeContext<TContext>;
    /**
     * Application context forwarded to `tool.execute` as `context.context`
     * when `toolContext.context` is omitted.
     * @deprecated Use `toolContext: { context }` instead.
     */
    toolsContext?: TContext;
    onToolApprovalDecision?: ToolApprovalObserver;
    /** Durable runtimes may replace the active context before each provider request. */
    prepareModelMessages?: (context: {
      messages: readonly ModelMessage[];
      step: number;
    }) => ModelMessage[] | undefined | Promise<ModelMessage[] | undefined>;
    /** Called immediately before each model request. Throw to stop the loop. */
    onBeforeModelStep?: (context: { request: ModelGenerateInput; step: number }) => void | Promise<void>;
    /** Called before a batch of approved local tool calls is executed. */
    onBeforeToolExecution?: (context: {
      request: ModelGenerateInput;
      step: number;
      toolCalls: ToolCall[];
    }) => void | Promise<void>;
    /** Durable runtimes use this hook to checkpoint a model response before tools run. */
    onModelStep?: (context: {
      request: ModelGenerateInput;
      response: GenerateResult;
      step: number;
      toolCalls: ToolCall[];
      approvalRequests: AgentApprovalRequest[];
      /** Terminal preflight failure: paired results for the entire unexecuted batch. */
      failedToolResults?: ToolExecutionResult[];
    }) => void | Promise<void>;
    /** Durable runtimes use this hook to checkpoint tool results before the next model request. */
    onToolExecutionComplete?: (context: {
      request: ModelGenerateInput;
      step: number;
      toolResults: ToolExecutionResult[];
    }) => void | Promise<void>;
    /** Existing completed steps preceding this invocation. */
    stepOffset?: number;
    /** Positive safe integer, or explicit "unlimited" opt-in. Defaults to 1. */
    maxSteps?: number | "unlimited";
    /** Streaming replay/queue limits. Full replay with overflow errors is the default. */
    streamBuffer?: BoundedReplayBroadcastOptions;
    /**
     * How `streamText` and `streamObject` treat a model stream that ends without a
     * `finish` event. `"ignore"` (default) reports `finishReason: "stop"`. `"error"`
     * fails with `ParseError` before that step's tools run. `generateText` ignores it.
     */
    missingFinishMode?: "ignore" | "error";
    temperature?: number;
    topP?: number;
    seed?: number;
    stopSequences?: readonly string[];
    maxTokens?: number;
    reasoning?: ReasoningConfig;
    providerOptions?: ProviderOptionsOf<TModel>;
    structuredOutput?: StructuredOutputConfig;
    /**
     * Experimental public beta. Fail closed before the provider call.
     * The caller declares `egress.region` and `egress.endpoint`; adapters do not reveal a private base URL.
     */
    egressPolicy?: EgressPolicy;
    /** Region and endpoint for this call. A conflict with the model or provider options is denied. */
    egress?: EgressDeclaration;
    /** `false` leaves text, tool arguments, and tool results unchanged. */
    redaction?: GenerationRedaction;
  };

export interface GenerateTextStep {
  request: ModelGenerateInput;
  response: GenerateResult;
}

export interface GenerateTextOutput<TOutput = unknown> {
  text: string;
  finishReason?: FinishReason;
  providerFinishReason?: string;
  usage?: TokenUsage;
  steps: GenerateTextStep[];
  messages: ModelMessage[];
  toolResults: ToolExecutionResult[];
  /** Local resumable approval requests produced before any tool in the batch executes. */
  approvalRequests?: AgentApprovalRequest[];
  /** Present when `output` is set and the call produced a terminal result. */
  output?: TOutput;
}

export type GenerateGroundedTextOptions<TModel extends GroundedLanguageModel = GroundedLanguageModel> = RetryOptions &
  GenerateInputSource & {
    model: TModel;
    system?: string;
    temperature?: number;
    maxTokens?: number;
    reasoning?: ReasoningConfig;
    providerOptions?: TModel extends GroundedLanguageModel<infer TProviderOptions> ? TProviderOptions : ProviderOptions;
  };

export interface GenerateGroundedTextOutput extends GroundedGenerateResult {
  messages: ModelMessage[];
}

export type GenerateObjectOptions<
  TSchema extends ZodTypeAny,
  TModel extends LanguageModel = LanguageModel
> = GenerateTextOptions<TModel> & {
  schema: TSchema;
  mode?: StructuredOutputMode;
  schemaName?: string;
  schemaDescription?: string;
  /** Minimum new characters between object snapshots and partial parsing. Defaults to 1.
   * Text deltas remain unchanged; a final pending snapshot is always flushed. */
  snapshotIntervalChars?: number;
};

export interface GenerateObjectOutput<TSchema extends ZodTypeAny> extends GenerateTextOutput {
  object: z.infer<TSchema>;
  objectMode: Exclude<StructuredOutputMode, "auto">;
}

export interface StreamObjectResult<TSchema extends ZodTypeAny> {
  /** Cooperatively abort generation. Custom result implementations may omit this hook. */
  cancel?: (reason?: unknown) => void;
  eventStream: AsyncIterable<ObjectStreamEvent<z.infer<TSchema>, Partial<z.infer<TSchema>>>>;
  partialObjectStream: AsyncIterable<Partial<z.infer<TSchema>>>;
  /** Text only. Provider errors are reported by eventStream and collect(); await collect() to verify success. */
  textStream: AsyncIterable<string>;
  collect: () => Promise<GenerateObjectOutput<TSchema>>;
}

/** `generateObject` and `streamObject` options for a Standard Schema. */
export type StandardGenerateObjectOptions<
  TSchema extends StandardSchemaV1<any, any>,
  TModel extends LanguageModel = LanguageModel
> = GenerateTextOptions<TModel> & {
  schema: TSchema;
  mode?: StructuredOutputMode;
  schemaName?: string;
  schemaDescription?: string;
  snapshotIntervalChars?: number;
  /** JSON Schema sent to the model. Required when the schema does not implement Standard JSON Schema. */
  jsonSchema?: Record<string, unknown>;
};

export interface StreamTextResult<TOutput = unknown> {
  /** Cooperatively abort generation. Custom result implementations may omit this hook. */
  cancel?: (reason?: unknown) => void;
  eventStream: AsyncIterable<StreamEvent>;
  /** Text only. Provider errors are reported by eventStream and collect(); await collect() to verify success. */
  textStream: AsyncIterable<string>;
  collect: () => Promise<GenerateTextOutput<TOutput>>;
}
