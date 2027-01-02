import { IndeterminateToolExecutionError } from "./errors.js";
import type { ToolDefinition } from "./types.js";

/** Fail-closed marker shared by application-owned effect executors. These fields are a documented contract. */
export const isUnknownToolExecution = (error: unknown): error is Error & { effectsPossible: true; outcome: "unknown"; retryable: false } =>
  error instanceof Error && "effectsPossible" in error && error.effectsPossible === true &&
  "outcome" in error && error.outcome === "unknown" && "retryable" in error && error.retryable === false;

export const unknownToolExecution = (cause: unknown): IndeterminateToolExecutionError =>
  new IndeterminateToolExecutionError(undefined, { cause });

export const isComputerEffectTool = (tool: ToolDefinition | undefined): boolean =>
  tool?.metadata?.["openai.responses_tool_type"] === "computer";

/** The legacy OpenAI computer metadata remains an alias and cannot be opted out of. */
export const hasExternalEffects = (tool: ToolDefinition | undefined): boolean =>
  tool?.externalEffects === true || isComputerEffectTool(tool);

/** HTTP statuses after which a dispatched request may still have taken effect. */
export const isAmbiguousHttpStatus = (status: number): boolean => status === 408 || status >= 500;

/**
 * Dispatch tracking for remote tool calls. The owner of a deadline attaches a
 * tracker to the signal it creates, and the transport marks it immediately
 * before sending. Global symbols keep this working across duplicate core copies.
 */
const DISPATCH_TRACKER = Symbol.for("@zhivex-ai/core/tool-dispatch");
const DISPATCH_REPORTER = Symbol.for("@zhivex-ai/core/tool-dispatch-reporter");

export interface ToolDispatchTracker {
  dispatched: boolean;
  mark(): void;
}

const trackerOf = (signal: AbortSignal | undefined): ToolDispatchTracker | undefined =>
  signal ? (signal as AbortSignal & { [DISPATCH_TRACKER]?: ToolDispatchTracker })[DISPATCH_TRACKER] : undefined;

/** Only attach to a signal created for one call; caller signals can be shared. */
export const trackToolDispatch = (signal: AbortSignal, parent?: AbortSignal): ToolDispatchTracker => {
  const outer = trackerOf(parent);
  const tracker: ToolDispatchTracker = {
    dispatched: false,
    mark() {
      tracker.dispatched = true;
      outer?.mark();
    }
  };
  Object.defineProperty(signal, DISPATCH_TRACKER, { value: tracker });
  return tracker;
};

export const markToolDispatched = (signal: AbortSignal | undefined): void => trackerOf(signal)?.mark();

/** Declares that a transport call reports dispatch through `markToolDispatched`. */
export const reportsToolDispatch = <T extends Function>(call: T): T => {
  Object.defineProperty(call, DISPATCH_REPORTER, { value: true });
  return call;
};

export const isToolDispatchReporter = (call: unknown): boolean =>
  typeof call === "function" && (call as { [DISPATCH_REPORTER]?: unknown })[DISPATCH_REPORTER] === true;
