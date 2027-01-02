// Per-tool availability, guardrails, and error recovery shared by the
// generation loop and live agents. Keep free of Node built-ins and agent modules.
import { GuardrailTriggeredError, ValidationError } from "./errors.js";
import { serializeJsonValue } from "./messages.js";
import { hasExternalEffects, isUnknownToolExecution, unknownToolExecution } from "./tool-execution-outcome.js";
import type { JsonValue, ToolCall, ToolDefinition, ToolExecutionContext } from "./types.js";

export interface ToolHookCall {
  call: ToolCall;
  tool?: ToolDefinition;
  parsedInput: unknown;
  executionContext: ToolExecutionContext;
}

export const assertToolEnabled = async (tool: ToolDefinition, call: ToolCall, input: unknown, context: ToolExecutionContext) => {
  if (tool.isEnabled && !(await tool.isEnabled(input, context))) {
    throw new ValidationError(`Tool "${call.name}" is disabled for this execution context.`);
  }
};

export const runToolGuardrails = async (
  item: ToolHookCall,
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

export type ToolFailureOutcome =
  | { recovered: true; output: JsonValue }
  | { recovered: false; error: Error };

/**
 * Decides what follows a failed tool call. Fatal failures reject; the rest
 * become a recovered output or an error result for the model.
 */
export const handleToolFailure = async (
  item: ToolHookCall & { tool: ToolDefinition },
  error: unknown,
  options: {
    returned: boolean;
    /** Bounds `onError` and guardrails for runtimes that race them against cancellation. */
    wait?: <T>(operation: () => T | Promise<T>) => Promise<T>;
  }
): Promise<ToolFailureOutcome> => {
  const { tool } = item;
  const wait = options.wait ?? (async <T>(operation: () => T | Promise<T>) => operation());
  if (isUnknownToolExecution(error)) throw error;
  if (hasExternalEffects(tool) && options.returned && !(error instanceof GuardrailTriggeredError)) {
    throw unknownToolExecution(error);
  }
  const normalizedError = error instanceof Error ? error : new Error(String(error));
  let recoveredOutput: unknown;
  if (tool.onError && !(normalizedError instanceof GuardrailTriggeredError)) {
    recoveredOutput = await wait(() => tool.onError!(normalizedError, {
      tool,
      input: item.parsedInput,
      context: item.executionContext
    }));
  }
  if (recoveredOutput !== undefined) {
    await wait(() => runToolGuardrails(item, "output", recoveredOutput));
    return { recovered: true, output: serializeJsonValue(recoveredOutput) };
  }
  if (normalizedError instanceof GuardrailTriggeredError) {
    throw normalizedError;
  }
  return { recovered: false, error: normalizedError };
};
