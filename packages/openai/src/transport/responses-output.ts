import {
  normalizeFinishReason,
  providerDataPart,
  type FinishReason,
  type GeneratedMedia,
  type JsonValue,
  type ModelMessage,
  type TokenUsage
} from "@zhivex-ai/core/provider";
import { computerInputSchema } from "./computer-schema.js";
import { DEFAULT_TOOL_CALL_ARGUMENT_CHARS, type TransportContext } from "./context.js";
import { normalizeImageGenerationCall, type OpenAIImageOutputFormat } from "./image-events.js";
import { mapResponsesUsage } from "./shared.js";

export const responsesUsage = (ctx: TransportContext, usage: any): TokenUsage | undefined =>
  ctx.policy.mapUsage ? ctx.policy.mapUsage(usage) : mapResponsesUsage(usage);

export const parseComputerCallInput = (item: Record<string, unknown>) => computerInputSchema.parse({
  call_id: item.call_id,
  actions: item.actions ?? (item.action ? [item.action] : undefined),
  ...(item.pending_safety_checks !== undefined ? { pending_safety_checks: item.pending_safety_checks } : {})
});

export const parseResponsesProviderData = (ctx: TransportContext, item: unknown) => {
  if (!item || typeof item !== "object") {
    return undefined;
  }

  const typedItem = item as Record<string, unknown>;
  if (
    typeof typedItem.type !== "string" ||
    ["message", "function_call"].includes(typedItem.type) ||
    (typedItem.type === "image_generation_call" && ctx.extensions.hostedImages)
  ) {
    return undefined;
  }

  return item as JsonValue;
};

export const parseShellCallInput = (item: Record<string, unknown>) => {
  const action = item.action && typeof item.action === "object" ? (item.action as Record<string, unknown>) : undefined;
  return {
    command:
      typeof action?.command === "string"
        ? action.command
        : Array.isArray(action?.commands) && typeof action.commands[0] === "string"
          ? action.commands[0]
          : typeof item.command === "string"
            ? item.command
            : undefined,
    action: action as JsonValue | undefined,
    maxOutputLength:
      typeof action?.max_output_length === "number"
        ? action.max_output_length
        : typeof item.max_output_length === "number"
          ? item.max_output_length
          : typeof item.maxOutputLength === "number"
            ? item.maxOutputLength
            : undefined
  };
};

export const parseApplyPatchCallInput = (item: Record<string, unknown>) => ({
  operation: item.operation && typeof item.operation === "object" ? (item.operation as JsonValue) : {}
});

export const parseResponsesToolArguments = (
  ctx: TransportContext,
  rawArguments: unknown,
  maxChars: number,
  effectsPossible = false
): JsonValue => {
  if (typeof rawArguments !== "string") {
    throw ctx.toolCallError("incomplete_arguments", effectsPossible);
  }
  if (rawArguments.trim().length === 0) {
    throw ctx.toolCallError("empty_arguments", effectsPossible);
  }
  if (rawArguments.length > maxChars) {
    throw ctx.toolCallError("arguments_too_large", effectsPossible);
  }

  try {
    return JSON.parse(rawArguments) as JsonValue;
  } catch {
    throw ctx.toolCallError("invalid_json", effectsPossible);
  }
};

export const parseResponsesAssistantMessage = (
  ctx: TransportContext,
  json: any,
  multiAgentEnabled = false,
  localTools: Map<string, string> = new Map(),
  toolCallArgumentChars = DEFAULT_TOOL_CALL_ARGUMENT_CHARS
): ModelMessage => {
  const parts: ModelMessage["parts"] = [];
  const output = Array.isArray(json.output) ? json.output : [];
  const responseStatus = typeof json.status === "string" ? json.status : undefined;
  const isExecutableToolOutput = (item: any) =>
    item?.type === "function_call" ||
    (item?.type === "shell_call" && localTools.has("shell")) ||
    (item?.type === "apply_patch_call" && localTools.has("apply_patch")) ||
    (item?.type === "computer_call" && ctx.extensions.computerCalls);
  const hasExecutableToolOutput = output.some(isExecutableToolOutput);

  if (hasExecutableToolOutput && responseStatus !== "completed") {
    throw ctx.toolCallError(
      responseStatus === "failed"
        ? "response_failed"
        : responseStatus === "incomplete"
          ? "response_incomplete"
          : "inconsistent_metadata"
    );
  }
  const nonCompletedToolOutput = output.find(
    (item: any) =>
      isExecutableToolOutput(item) &&
      typeof item.status === "string" &&
      item.status !== "completed"
  );
  if (nonCompletedToolOutput) {
    throw ctx.toolCallError(
      nonCompletedToolOutput.status === "failed" ? "response_failed" : "incomplete_arguments"
    );
  }

  for (const [index, item] of output.entries()) {
    if (item?.type === "message") {
      if (multiAgentEnabled && (item.agent?.agent_name !== "/root" || item.phase !== "final_answer")) {
        continue;
      }
      for (const content of item.content ?? []) {
        if (typeof content?.text === "string" && content.text) {
          parts.push({ type: "text", text: content.text });
        } else if (typeof content?.refusal === "string" && content.refusal) {
          parts.push({ type: "text", text: content.refusal });
        }
      }
      continue;
    }

    if (item?.type === "function_call") {
      if (
        typeof item.call_id !== "string" ||
        item.call_id.length === 0 ||
        typeof item.name !== "string" ||
        item.name.length === 0
      ) {
        throw ctx.toolCallError("inconsistent_metadata");
      }
      if (item.status === "incomplete" || item.status === "failed") {
        throw ctx.toolCallError(
          item.status === "failed" ? "response_failed" : "incomplete_arguments"
        );
      }
      parts.push({
        type: "tool-call",
        toolCall: {
          id: item.call_id,
          name: item.name,
          input: parseResponsesToolArguments(ctx, item.arguments, toolCallArgumentChars),
          ...(ctx.extensions.programmaticToolCalling && item.caller && typeof item.caller === "object"
            ? { providerMetadata: { caller: item.caller as JsonValue } }
            : {})
        }
      });
      continue;
    }

    if (item?.type === "shell_call" && localTools.has("shell")) {
      parts.push({
        type: "tool-call",
        toolCall: {
          id: item.call_id ?? item.id ?? `shell-${index}`,
          name: localTools.get("shell")!,
          input: parseShellCallInput(item) as JsonValue,
          providerMetadata: { responsesToolType: "shell" }
        }
      });
      continue;
    }

    if (item?.type === "apply_patch_call" && localTools.has("apply_patch")) {
      parts.push({
        type: "tool-call",
        toolCall: {
          id: item.call_id ?? item.id ?? `apply_patch-${index}`,
          name: localTools.get("apply_patch")!,
          input: parseApplyPatchCallInput(item) as JsonValue,
          providerMetadata: { responsesToolType: "apply_patch" }
        }
      });
      continue;
    }

    if (item?.type === "computer_call" && ctx.extensions.computerCalls) {
      parts.push({
        type: "tool-call",
        toolCall: {
          id: item.call_id ?? item.id ?? `computer-${index}`,
          name: localTools.get("computer") ?? "computer",
          input: parseComputerCallInput(item) as JsonValue,
          providerMetadata: { responsesToolType: "computer", computerCallInput: JSON.stringify(parseComputerCallInput(item)) }
        }
      });
      continue;
    }

    const providerData = parseResponsesProviderData(ctx, item);
    if (providerData) {
      parts.push(providerDataPart(ctx.provider, providerData));
    }
  }

  if (Array.isArray(json.output) && json.output.length) {
    parts.push(
      providerDataPart(ctx.provider, {
        type: "responses_output",
        items: json.output
      } as JsonValue)
    );
  }

  if (!multiAgentEnabled && !parts.some((part) => part.type === "text") && typeof json.output_text === "string" && json.output_text) {
    parts.push({ type: "text", text: json.output_text });
  }

  if (typeof json.id === "string") {
    parts.push({
      type: "provider-data",
      provider: ctx.provider,
      data: {
        responseId: json.id
      }
    });
  }

  return {
    role: "assistant",
    parts
  };
};

export const extractResponsesImageOutputs = (
  response: Record<string, unknown>,
  outputFormat: OpenAIImageOutputFormat = "png"
): GeneratedMedia[] =>
  (Array.isArray(response.output) ? response.output : []).flatMap((item) => {
    const normalized = normalizeImageGenerationCall(item, outputFormat);
    return normalized?.image ? [normalized.image] : [];
  });

export const normalizeResponsesFinishReason = (
  ctx: TransportContext,
  response: any,
  status: string | undefined,
  hasToolCalls: boolean,
  hasRefusal = false
): FinishReason | undefined => {
  if (status === "failed") {
    return "error" as const;
  }

  if (hasToolCalls) {
    return "tool-calls" as const;
  }

  if (hasRefusal) {
    return "refusal" as const;
  }

  if (status === "completed") {
    return "stop" as const;
  }

  if (status === "incomplete" && ctx.policy.mapIncompleteDetails) {
    const reason = response?.incomplete_details?.reason;
    if (reason === "content_filter") return "content-filter";
    if (reason === "max_output_tokens") return "length";
  }

  return normalizeFinishReason(status);
};
