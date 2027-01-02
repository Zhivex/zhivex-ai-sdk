import {
  ConfigurationError,
  UnsupportedFeatureError,
  imageInputToDataUrl,
  isCallableToolDefinition,
  isHostedToolDefinition,
  toolInputJsonSchema,
  toolResultPayload,
  type ModelCapabilities,
  type ModelGenerateInput,
  type ModelMessage,
  type ToolCall
} from "@zhivex-ai/core/provider";
import { computerInputSchema, computerScreenshotSchema } from "./computer-schema.js";
import type { BodyOptions, TransportContext } from "./context.js";
import type { OpenAIImageOutputFormat } from "./image-events.js";
import {
  getReasoning,
  imageDetailForPart,
  isPromptCacheBreakpointPart,
  markLastContentBlockForPromptCaching,
  promptCacheBreakpointForContentPart
} from "./shared.js";
import type { ResponsesLimits } from "./types.js";

export const hasProgrammaticToolCalling = (ctx: TransportContext, tools: ModelGenerateInput["tools"]) =>
  ctx.extensions.programmaticToolCalling && Object.values(tools ?? {}).some((tool) =>
    isHostedToolDefinition(tool)
      ? tool.type === "programmatic_tool_calling"
      : ctx.metadata.type(tool) === "programmatic_tool_calling"
  );

export const localResponsesTools = (ctx: TransportContext, tools: ModelGenerateInput["tools"]) =>
  new Map(
    Object.values(tools ?? {})
      .filter(isCallableToolDefinition)
      .map((tool) => [ctx.metadata.type(tool), tool.name] as const)
      .filter((entry): entry is readonly [string, string] => Boolean(entry[0]))
  );

export const responsesImageGenerationConfig = (
  ctx: TransportContext,
  tools: ModelGenerateInput["tools"],
  limits?: Pick<Required<ResponsesLimits>, "hostedImageEventBytes" | "hostedImageTotalBytes">
) => {
  if (!ctx.extensions.hostedImages) return undefined;
  const definition = Object.values(tools ?? {}).find(
    (tool) => isHostedToolDefinition(tool) && ctx.ownsTool(tool.provider) && tool.type === "image_generation"
  );
  if (!definition || !isHostedToolDefinition(definition)) {
    return undefined;
  }
  const outputFormat =
    definition.config && typeof definition.config === "object" &&
    ["png", "jpeg", "webp"].includes(String((definition.config as Record<string, unknown>).output_format))
      ? ((definition.config as Record<string, unknown>).output_format as OpenAIImageOutputFormat)
      : "png";
  return {
    outputFormat,
    ...(limits
      ? {
          eventMaxBytes: limits.hostedImageEventBytes,
          totalMaxBytes: limits.hostedImageTotalBytes
        }
      : {})
  };
};

export const assertResponsesToolsSupported = (ctx: TransportContext, tools: ModelGenerateInput["tools"], currentCapabilities: ModelCapabilities["agentCapabilities"]) => {
  const { modelId } = ctx;
  for (const definition of Object.values(tools ?? {})) {
    const type = isCallableToolDefinition(definition) ? ctx.metadata.type(definition) : definition.type;
    if (ctx.checks === "none") {
      if (type === "programmatic_tool_calling" && !ctx.extensions.programmaticToolCalling) {
        throw new UnsupportedFeatureError(
          `Provider "${ctx.provider}" model "${modelId}" does not support Programmatic Tool Calling.`
        );
      }
      continue;
    }
    if (type === "tool_search" && !currentCapabilities?.toolSearch) {
      throw new UnsupportedFeatureError(`Provider "${ctx.provider}" model "${modelId}" does not support the Responses tool_search tool.`);
    }
    if (type === "computer_use_preview" && !currentCapabilities?.computerUse) {
      throw new UnsupportedFeatureError(`Provider "${ctx.provider}" model "${modelId}" does not support the Responses computer_use tool.`);
    }
    if (type === "computer" && !currentCapabilities?.computerUse) {
      throw new UnsupportedFeatureError(`Provider "${ctx.provider}" model "${modelId}" does not support the Responses computer tool.`);
    }
    if (type === "shell" && !currentCapabilities?.shell) {
      throw new UnsupportedFeatureError(`Provider "${ctx.provider}" model "${modelId}" does not support the Responses ${type} tool.`);
    }
    if (type === "apply_patch" && !currentCapabilities?.applyPatch) {
      throw new UnsupportedFeatureError(`Provider "${ctx.provider}" model "${modelId}" does not support the Responses ${type} tool.`);
    }
    if (type === "skill" && !currentCapabilities?.skills) {
      throw new UnsupportedFeatureError(`Provider "${ctx.provider}" model "${modelId}" does not support the Responses skills tool.`);
    }
    if (type === "programmatic_tool_calling" && (!ctx.extensions.programmaticToolCalling || !currentCapabilities?.programmaticToolCalling)) {
      throw new UnsupportedFeatureError(
        `Provider "${ctx.provider}" model "${modelId}" does not support Programmatic Tool Calling.`
      );
    }
  }
};

export const assertResponsesOptionsSupported = (ctx: TransportContext, options: BodyOptions, currentCapabilities: ModelCapabilities["agentCapabilities"]) => {
  if (options.multi_agent?.enabled && (!ctx.extensions.multiAgent || (ctx.checks !== "none" && !currentCapabilities?.multiAgent))) {
    throw new UnsupportedFeatureError(`Provider "${ctx.provider}" model "${ctx.modelId}" does not support Multi-agent.`);
  }
};

export const mapResponsesTools = (ctx: TransportContext, input: ModelGenerateInput["tools"]) =>
  input
    ? Object.values(input).map((tool) => {
        if (isCallableToolDefinition(tool)) {
          const responsesToolType = ctx.metadata.type(tool);
          if (responsesToolType) {
            return {
              type: responsesToolType,
              ...ctx.metadata.config(tool)
            };
          }

          return {
            type: "function",
            name: tool.name,
            description: tool.description,
            parameters: toolInputJsonSchema(tool.schema),
            ...ctx.metadata.functionConfig(tool)
          };
        }

        ctx.assertToolProvider(tool.provider);

        return {
          type: tool.type,
          ...(tool.config && typeof tool.config === "object" ? tool.config : {})
        };
      })
    : undefined;

export const mapResponsesToolChoice = (toolChoice: ModelGenerateInput["toolChoice"]) => {
  if (!toolChoice || typeof toolChoice === "string") {
    return toolChoice;
  }
  return {
    type: "function",
    name: toolChoice.toolName
  };
};

export const mapResponsesStructuredOutput = (input: ModelGenerateInput) => {
  if (!input.structuredOutput || input.structuredOutput.mode !== "native") {
    return undefined;
  }

  return {
    format: {
      type: "json_schema",
      name: input.structuredOutput.name ?? "response",
      strict: true,
      schema: toolInputJsonSchema(input.structuredOutput.schema)
    }
  };
};

export const mapResponsesReasoning = (ctx: TransportContext, input: ModelGenerateInput, providerReasoning?: unknown) => {
  const reasoning = getReasoning(ctx, input);
  if (!reasoning) {
    return {};
  }

  return {
    reasoning: {
      ...(providerReasoning && typeof providerReasoning === "object" && !Array.isArray(providerReasoning)
        ? providerReasoning
        : {}),
      ...(reasoning.effort !== undefined ? { effort: reasoning.effort } : {}),
      ...(reasoning.mode !== undefined ? { mode: reasoning.mode } : {}),
      ...(reasoning.context !== undefined ? { context: reasoning.context } : {}),
      ...(reasoning.includeThoughts ? { summary: "auto" } : {})
    }
  };
};

export const getProviderResponseId = (ctx: TransportContext, messages: ModelMessage[]) => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== "assistant") {
      continue;
    }

    const providerData = message.parts.find(
      (part) =>
        part.type === "provider-data" &&
        ctx.ownsHistory(part.provider) &&
        part.data &&
        typeof part.data === "object" &&
        typeof (part.data as Record<string, unknown>).responseId === "string"
    );

    if (providerData?.type === "provider-data") {
      return {
        responseId: (providerData.data as { responseId: string }).responseId,
        index
      };
    }
  }

  return undefined;
};

export const parseComputerCallInput = (item: Record<string, unknown>) => computerInputSchema.parse({
  call_id: item.call_id,
  actions: item.actions ?? (item.action ? [item.action] : undefined),
  ...(item.pending_safety_checks !== undefined ? { pending_safety_checks: item.pending_safety_checks } : {})
});

type LegacyTools = { names: ReadonlySet<string>; ordinaryCalls: ReadonlySet<string> };

const inferLegacyType = (legacy: LegacyTools | undefined, name: string | undefined, callId: string) =>
  legacy && name !== undefined && legacy.names.has(name) && !legacy.ordinaryCalls.has(callId) ? name : undefined;

const asRecord = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

const shellCallLimit = (call: ToolCall | undefined) => {
  const input = asRecord(call?.input);
  const action = asRecord(input?.action);
  const limit = input?.maxOutputLength ?? input?.max_output_length ?? action?.max_output_length ?? action?.maxOutputLength;
  return typeof limit === "number" ? limit : undefined;
};

/** Rebuilds a legacy shell or apply patch call in the item shape its output refers to. */
const legacyCallItem = (type: string, call: ToolCall) => {
  const input = asRecord(call.input) ?? {};
  if (type === "apply_patch") {
    return { type: "apply_patch_call", call_id: call.id, status: "completed", operation: asRecord(input.operation) ?? {} };
  }
  const action = asRecord(input.action) ?? {};
  const single = input.command ?? action.command;
  const limit = shellCallLimit(call);
  return {
    type: "shell_call",
    call_id: call.id,
    status: "completed",
    action: {
      commands: Array.isArray(action.commands) ? action.commands : typeof single === "string" ? [single] : [],
      ...(typeof action.timeout_ms === "number" ? { timeout_ms: action.timeout_ms } : {}),
      ...(limit !== undefined ? { max_output_length: limit } : {})
    }
  };
};

export const serializeToolOutput = (
  ctx: TransportContext,
  message: ModelMessage,
  format: ModelGenerateInput["toolResultFormat"],
  calls: Map<string, ToolCall>,
  legacy?: LegacyTools
) =>
  message.parts
    .filter((part): part is Extract<ModelMessage["parts"][number], { type: "tool-result" }> => part.type === "tool-result")
    .map((part) => {
      const resultType = part.toolResult.providerMetadata?.responsesToolType;
      const call = calls.get(part.toolResult.toolCallId);
      const callType = call?.providerMetadata?.responsesToolType;
      const declaredType = resultType ?? callType;
      const legacyName = call?.name ?? part.toolResult.toolName;
      const responsesToolType = declaredType ?? inferLegacyType(legacy, legacyName, part.toolResult.toolCallId);
      if (
        (responsesToolType !== undefined &&
          (typeof responsesToolType !== "string" || !["shell", "apply_patch", "computer"].includes(responsesToolType))) ||
        (call && resultType !== undefined && resultType !== callType) ||
        (call && part.toolResult.toolName !== undefined && part.toolResult.toolName !== call.name)
      ) {
        throw new ConfigurationError(`${ctx.label} Responses tool result has inconsistent call metadata.`);
      }
      if (responsesToolType === "shell") {
        const rawOutput = part.toolResult.output;
        const rawOutputs = Array.isArray(rawOutput)
          ? rawOutput
          : rawOutput && typeof rawOutput === "object" && Array.isArray((rawOutput as Record<string, unknown>).output)
            ? ((rawOutput as Record<string, unknown>).output as unknown[])
            : rawOutput
              ? [rawOutput]
              : [];
        const firstRawOutput =
          rawOutputs[0] && typeof rawOutputs[0] === "object"
            ? (rawOutputs[0] as Record<string, unknown>)
            : undefined;
        const output = rawOutputs.map((entry) => {
          const result = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
          const outcome =
            result.outcome && typeof result.outcome === "object"
              ? (result.outcome as Record<string, unknown>)
              : { type: "exit", exit_code: 0 };
          return {
            stdout: typeof result.stdout === "string" ? result.stdout : "",
            stderr: typeof result.stderr === "string" ? result.stderr : "",
            outcome: ctx.policy.normalizeShellOutput && outcome.type === "timeout"
              ? { type: "timeout" }
              : {
                  type: outcome.type ?? "exit",
                  exit_code: outcome.exit_code ?? outcome.exitCode
                }
          };
        });
        const callLimit = ctx.policy.normalizeShellOutput ? shellCallLimit(call) : undefined;
        return {
          type: "shell_call_output",
          call_id: part.toolResult.toolCallId,
          max_output_length: callLimit ?? (
            rawOutput && typeof rawOutput === "object"
              ? ((rawOutput as Record<string, unknown>).max_output_length ??
                (rawOutput as Record<string, unknown>).maxOutputLength ??
                firstRawOutput?.max_output_length ??
                firstRawOutput?.maxOutputLength)
              : undefined),
          output: part.toolResult.isError
            ? [{
                stdout: "",
                stderr: part.toolResult.error?.message ?? "Shell execution failed.",
                outcome: { type: "exit", exit_code: 1 }
              }]
            : output
        };
      }

      if (responsesToolType === "apply_patch") {
        const output = part.toolResult.output;
        const outputRecord =
          output && typeof output === "object" && !Array.isArray(output)
            ? (output as Record<string, unknown>)
            : undefined;
        return {
          type: "apply_patch_call_output",
          call_id: part.toolResult.toolCallId,
          status: part.toolResult.isError ? "failed" : outputRecord?.status ?? "completed",
          output: part.toolResult.isError ? part.toolResult.error?.message : outputRecord?.output
        };
      }

      if (responsesToolType === "computer" && ctx.extensions.computerCalls) {
        if (part.toolResult.isError) {
          throw new Error(
            `${ctx.label} computer action execution failed: ${part.toolResult.error?.message ?? "unknown error"}`
          );
        }
        const raw = part.toolResult.output as Record<string, unknown> | undefined;
        const input = call ? computerInputSchema.parse(call.input) : undefined;
        if ((input && input.call_id !== part.toolResult.toolCallId) || (raw?.call_id !== undefined && raw.call_id !== part.toolResult.toolCallId) || (!input && (raw?.call_id !== undefined || raw?.acknowledged_safety_checks !== undefined))) {
          throw new ConfigurationError(`${ctx.label} computer result is missing its correlated call identity.`);
        }
        const pending = input?.pending_safety_checks ?? [];
        const acknowledged = raw?.acknowledged_safety_checks ?? [];
        if (JSON.stringify(pending) !== JSON.stringify(acknowledged)) {
          throw new ConfigurationError(`${ctx.label} computer safety acknowledgements do not match the pending checks.`);
        }
        return {
          type: "computer_call_output",
          call_id: part.toolResult.toolCallId,
          output: computerScreenshotSchema.parse(raw),
          ...(pending.length ? { acknowledged_safety_checks: pending } : {})
        };
      }

      return {
        type: "function_call_output",
        call_id: part.toolResult.toolCallId,
        output: JSON.stringify(format === "envelope" ? toolResultPayload(part.toolResult) : part.toolResult.isError ? part.toolResult.error : part.toolResult.output ?? null),
        ...(ctx.extensions.programmaticToolCalling && part.toolResult.providerMetadata?.caller !== undefined
          ? { caller: part.toolResult.providerMetadata.caller }
          : {})
      };
    });

export const serializeProviderDataInput = (ctx: TransportContext, message: ModelMessage) =>
  message.parts
    .filter(
      (part): part is Extract<ModelMessage["parts"][number], { type: "provider-data" }> =>
        part.type === "provider-data" &&
        ctx.ownsHistory(part.provider) &&
        part.data !== null &&
        typeof part.data === "object" &&
        typeof (part.data as Record<string, unknown>).type === "string" &&
        !["prompt_cache_breakpoint", "responses_output"].includes(
          (part.data as Record<string, unknown>).type as string
        )
    )
    .map((part) => part.data as Record<string, unknown>);

export const serializedResponsesOutput = (ctx: TransportContext, message: ModelMessage) =>
  message.parts.flatMap((part) => {
    if (
      part.type !== "provider-data" ||
      !ctx.ownsHistory(part.provider) ||
      !part.data ||
      typeof part.data !== "object" ||
      (part.data as Record<string, unknown>).type !== "responses_output" ||
      !Array.isArray((part.data as Record<string, unknown>).items)
    ) {
      return [];
    }
    return (part.data as Record<string, unknown>).items as Array<Record<string, unknown>>;
  });

export const toResponsesInput = (
  ctx: TransportContext,
  messages: ModelMessage[],
  format?: ModelGenerateInput["toolResultFormat"],
  history: ModelMessage[] = messages,
  tools?: ModelGenerateInput["tools"]
) => {
  // Keep the original call available even when previous_response_id trims the wire history.
  const calls = new Map<string, ToolCall>();
  const ordinaryCalls = new Set<string>();
  let legacy: LegacyTools | undefined;
  if (ctx.policy.inferToolTypeFromName) {
    const names = new Set(["shell", "apply_patch"]);
    for (const tool of Object.values(tools ?? {})) {
      if (isCallableToolDefinition(tool) && !ctx.metadata.type(tool)) names.delete(tool.name);
    }
    legacy = { names, ordinaryCalls };
  }
  for (const message of history) {
    if (message.role !== "assistant") continue;
    // Turns recorded with their output items always carry tool metadata.
    const recorded = legacy !== undefined && serializedResponsesOutput(ctx, message).length > 0;
    for (const part of message.parts) {
      if (part.type !== "tool-call") continue;
      calls.set(part.toolCall.id, part.toolCall);
      if (recorded) ordinaryCalls.add(part.toolCall.id);
    }
  }
  const input: Array<Record<string, unknown>> = [];

  for (const message of messages) {
    if (message.role === "tool") {
      input.push(...serializeToolOutput(ctx, message, format, calls, legacy));
      continue;
    }

    const rawResponsesOutput = serializedResponsesOutput(ctx, message);
    if (message.role === "assistant" && rawResponsesOutput.length) {
      input.push(...rawResponsesOutput);
      continue;
    }

    input.push(...serializeProviderDataInput(ctx, message));

    const content: Array<Record<string, unknown>> = [];
    const assistantOutputItems: Array<Record<string, unknown>> = [];
    for (const part of message.parts) {
      switch (part.type) {
        case "text":
          content.push({
            type: message.role === "assistant" ? "output_text" : "input_text",
            text: part.text,
            ...(message.role === "assistant" ? { annotations: [] } : {}),
            ...promptCacheBreakpointForContentPart(ctx, part)
          });
          break;
        case "image":
          const detail = imageDetailForPart(part);
          content.push({
            type: "input_image",
            image_url: imageInputToDataUrl(part),
            ...(detail ? { detail } : {}),
            ...promptCacheBreakpointForContentPart(ctx, part)
          });
          break;
        case "audio": {
          const encoded = ctx.policy.encodeMediaInput?.(part);
          if (!encoded) {
            throw new UnsupportedFeatureError(`Provider "${ctx.provider}" model "${ctx.modelId}" does not support audio input on Responses.`);
          }
          content.push(encoded);
          break;
        }
        case "file":
          content.push(ctx.policy.encodeMediaInput?.(part) ?? {
            type: "input_file",
            file_id: part.data,
            ...promptCacheBreakpointForContentPart(ctx, part)
          });
          break;
        case "tool-call":
          if (message.role === "assistant") {
            const declared = part.toolCall.providerMetadata?.responsesToolType;
            const harnessType = legacy && (declared === "shell" || declared === "apply_patch")
              ? declared
              : declared === undefined ? inferLegacyType(legacy, part.toolCall.name, part.toolCall.id) : undefined;
            if (harnessType) {
              assistantOutputItems.push(legacyCallItem(harnessType, part.toolCall));
              break;
            }
            const caller = ctx.extensions.programmaticToolCalling ? part.toolCall.providerMetadata?.caller : undefined;
            assistantOutputItems.push({
              type: "function_call",
              call_id: part.toolCall.id,
              name: part.toolCall.name,
              arguments: JSON.stringify(part.toolCall.input),
              ...(caller !== undefined ? { caller } : {})
            });
          }
          break;
        case "provider-data":
          if (isPromptCacheBreakpointPart(ctx, part)) {
            markLastContentBlockForPromptCaching(ctx, content, part.data);
          }
          break;
      }
    }

    if (content.length) {
      const asString = ctx.policy.assistantTextFormat === "string" && message.role === "assistant" &&
        content.every((entry) => entry.type === "output_text" && entry.prompt_cache_breakpoint === undefined);
      input.push({
        role: message.role,
        content: asString ? content.map((entry) => entry.text).join("") : content
      });
    }
    input.push(...assistantOutputItems);
  }

  return input;
};
