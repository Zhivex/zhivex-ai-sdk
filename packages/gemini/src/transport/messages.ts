import {
  UnsupportedFeatureError,
  isCallableToolDefinition,
  isHostedToolDefinition,
  toolInputJsonSchema
} from "@zhivex-ai/core/provider";
import type { HostedToolDefinition, JsonValue, ModelGenerateInput, ModelMessage } from "@zhivex-ai/core/contracts";
import { mapLongDecodeMessages } from "./long-decode.js";
import { toBase64 } from "../encoding.js";
import { withoutThoughts } from "./thoughts.js";

export interface GenerateContentMessage {
  role: "model" | "user";
  parts: Array<Record<string, unknown>>;
}

/** Collects system text into a GenerateContent `systemInstruction`. */
export const mapGenerateContentSystemInstruction = (messages: ModelMessage[]) => {
  const text = messages
    .filter((message) => message.role === "system")
    .flatMap((message) => message.parts)
    .filter((part): part is Extract<ModelMessage["parts"][number], { type: "text" }> => part.type === "text")
    .map((part) => part.text)
    .join("\n");

  return text ? { parts: [{ text }] } : undefined;
};

const mapPart = (part: ModelMessage["parts"][number]) => {
  switch (part.type) {
    case "text":
      return { text: part.text };
    case "image":
      return {
        inlineData: {
          mimeType: part.mediaType ?? "image/jpeg",
          data: part.image
        }
      };
    case "audio":
      return {
        inlineData: {
          mimeType: part.mediaType,
          data: toBase64(part.data)
        }
      };
    case "file":
      return {
        fileData: {
          mimeType: part.mediaType,
          fileUri: part.data
        }
      };
    case "tool-call":
      return {
        functionCall: {
          id: part.toolCall.id,
          name: part.toolCall.name,
          args: part.toolCall.input
        },
        ...(typeof part.toolCall.providerMetadata?.geminiThoughtSignature === "string"
          ? { thoughtSignature: part.toolCall.providerMetadata.geminiThoughtSignature }
          : {})
      };
    case "tool-result":
      return {
        functionResponse: {
          id: part.toolResult.toolCallId,
          name: part.toolResult.toolName,
          response: {
            name: part.toolResult.toolName,
            content: part.toolResult.isError ? part.toolResult.error : part.toolResult.output
          }
        }
      };
    default:
      return {
        text: JSON.stringify(part)
      };
  }
};

/** Maps conversation history for GenerateContent. Thought summaries are never replayed. */
export const mapGenerateContentMessages = (
  messages: ModelMessage[],
  options: { longDecode?: boolean; provider?: string } = {}
): GenerateContentMessage[] => {
  const history = withoutThoughts(messages, options.provider);
  return options.longDecode
    ? mapLongDecodeMessages(history, mapPart)
    : history
      .filter((message) => message.role !== "system")
      .map((message) => ({
        role: message.role === "assistant" ? "model" : "user",
        parts: message.parts.map(mapPart)
      }));
};

/** Removes JSON Schema keywords that GenerateContent does not accept. */
export const toGenerateContentSchema = (schema: unknown): JsonValue => {
  if (Array.isArray(schema)) {
    return schema.map(toGenerateContentSchema) as JsonValue;
  }

  if (!schema || typeof schema !== "object") {
    return schema as JsonValue;
  }

  const mapped: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(schema as Record<string, unknown>)) {
    if (key.startsWith("$") || key === "additionalProperties" || value === undefined) {
      continue;
    }
    mapped[key] = toGenerateContentSchema(value);
  }
  return mapped;
};

export interface GenerateContentToolOptions {
  /** Only hosted tools declared for this provider, or for none, are accepted. */
  provider: string;
  /** Host-specific encoding of a hosted tool. Return `undefined` to use the default. */
  mapHostedTool?: (tool: HostedToolDefinition) => Record<string, unknown> | undefined;
  /** Extra `toolConfig.retrievalConfig` derived from the tools. */
  retrievalConfig?: (tools: ModelGenerateInput["tools"]) => Record<string, unknown> | undefined;
}

/** Maps callable and hosted tools to the GenerateContent `tools` array. */
export const mapGenerateContentTools = (tools: ModelGenerateInput["tools"], options: GenerateContentToolOptions) => {
  if (!tools) return undefined;
  const mappedTools: Array<Record<string, unknown>> = [];
  const functionDeclarations = Object.values(tools)
    .filter(isCallableToolDefinition)
    .map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: toGenerateContentSchema(toolInputJsonSchema(tool.schema))
    }));

  if (functionDeclarations.length) {
    mappedTools.push({ functionDeclarations });
  }

  for (const tool of Object.values(tools).filter(isHostedToolDefinition)) {
    if (tool.provider && tool.provider !== options.provider) {
      throw new UnsupportedFeatureError(
        `Provider "${options.provider}" does not support hosted tools declared for provider "${tool.provider}".`
      );
    }

    mappedTools.push(options.mapHostedTool?.(tool) ?? {
      [tool.type]: tool.config && typeof tool.config === "object" ? tool.config : {}
    });
  }

  return mappedTools.length ? mappedTools : undefined;
};

const functionCallingConfig = (
  toolChoice: ModelGenerateInput["toolChoice"],
  tools: ModelGenerateInput["tools"],
  messages: ModelMessage[],
  provider: string
): { mode: "NONE" | "ANY"; allowedFunctionNames?: string[] } | undefined => {
  // A forced initial call must not prevent answering after its result arrives.
  if (messages.at(-1)?.role === "tool" && toolChoice !== "none") return undefined;
  if (!toolChoice || toolChoice === "auto") return undefined;
  if (toolChoice === "none") return { mode: "NONE" };
  if (toolChoice === "required") return { mode: "ANY" };

  const selectedTool = tools?.[toolChoice.toolName];
  if (selectedTool && isHostedToolDefinition(selectedTool)) {
    throw new UnsupportedFeatureError(`Provider "${provider}" does not support selecting a hosted tool by name.`);
  }
  return { mode: "ANY", allowedFunctionNames: [toolChoice.toolName] };
};

/** Maps a tool choice to GenerateContent `toolConfig`. */
export const mapGenerateContentToolConfig = (
  toolChoice: ModelGenerateInput["toolChoice"],
  tools: ModelGenerateInput["tools"],
  messages: ModelMessage[],
  options: GenerateContentToolOptions
) => {
  const retrievalConfig = options.retrievalConfig?.(tools);
  const calling = functionCallingConfig(toolChoice, tools, messages, options.provider);
  if (!retrievalConfig && !calling) return undefined;
  return {
    ...(retrievalConfig ? { retrievalConfig } : {}),
    ...(calling ? { functionCallingConfig: calling } : {})
  };
};
