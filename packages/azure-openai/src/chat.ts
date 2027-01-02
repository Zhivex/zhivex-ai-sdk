import { isAzureReasoningChatModel } from "./capabilities.js";
import { azureOpenAILocalResponsesToolType } from "./responses.js";
import {
  imageInputToDataUrl,
  UnsupportedFeatureError,
  isCallableToolDefinition,
  toolInputJsonSchema,
  isHostedToolDefinition,
  type ModelGenerateInput,
  type ModelMessage
} from "@zhivex-ai/core/provider";

const mapContentParts = (message: ModelMessage) => {
  const textParts = message.parts.filter((part) => part.type === "text");
  const imageParts = message.parts.filter((part) => part.type === "image");

  if (!imageParts.length) {
    return textParts.map((part) => part.text).join("");
  }

  return [
    ...textParts.map((part) => ({
      type: "text",
      text: part.text
    })),
    ...imageParts.map((part) => ({
      type: "image_url",
      image_url: {
        url: imageInputToDataUrl(part)
      }
    }))
  ];
};

export const mapMessages = (messages: ModelMessage[]) =>
  messages.map((message) => {
    if (message.role === "tool") {
      const toolResult = message.parts.find((part) => part.type === "tool-result");
      return {
        role: "tool",
        tool_call_id: toolResult?.type === "tool-result" ? toolResult.toolResult.toolCallId : undefined,
        content:
          toolResult?.type === "tool-result"
            ? JSON.stringify(toolResult.toolResult.isError ? toolResult.toolResult.error : toolResult.toolResult.output)
            : ""
      };
    }

    const toolCalls = message.parts
      .filter((part) => part.type === "tool-call")
      .map((part) => ({
        id: part.toolCall.id,
        type: "function",
        function: {
          name: part.toolCall.name,
          arguments: JSON.stringify(part.toolCall.input)
        }
      }));

    const payload: Record<string, unknown> = {
      role: message.role,
      content: mapContentParts(message)
    };

    if (toolCalls.length) {
      payload.tool_calls = toolCalls;
    }

    return payload;
  });

export const hasResponsesOnlyTools = (tools: ModelGenerateInput["tools"]) =>
  Object.values(tools ?? {}).some(
    (tool) => isHostedToolDefinition(tool) || (isCallableToolDefinition(tool) && azureOpenAILocalResponsesToolType(tool))
  );

export const mapTools = (input: ModelGenerateInput["tools"]) =>
  input
    ? Object.values(input).map((tool) => {
        if (isCallableToolDefinition(tool)) {
          return {
            type: "function",
            function: {
              name: tool.name,
              description: tool.description,
              parameters: toolInputJsonSchema(tool.schema)
            }
          };
        }

        if (tool.provider && tool.provider !== "azure-openai" && tool.provider !== "openai") {
          throw new UnsupportedFeatureError(
            `Provider "azure-openai" does not support hosted tools declared for provider "${tool.provider}".`
          );
        }

        return {
          type: tool.type,
          ...(tool.config && typeof tool.config === "object" ? tool.config : {})
        };
      })
    : undefined;

export const mapToolChoice = (toolChoice: ModelGenerateInput["toolChoice"]) => {
  if (!toolChoice) {
    return undefined;
  }

  if (typeof toolChoice === "string") {
    return toolChoice;
  }

  return {
    type: "function",
    function: {
      name: toolChoice.toolName
    }
  };
};

export const mapStructuredOutput = (input: ModelGenerateInput) => {
  if (!input.structuredOutput || input.structuredOutput.mode !== "native") {
    return undefined;
  }

  return {
    type: "json_schema",
    json_schema: {
      name: input.structuredOutput.name ?? "response",
      strict: true,
      schema: toolInputJsonSchema(input.structuredOutput.schema)
    }
  };
};

export const mapReasoning = (input: ModelGenerateInput) => {
  if (!input.reasoning) {
    return {};
  }

  if (input.reasoning.budgetTokens !== undefined) {
    throw new UnsupportedFeatureError('Provider "azure-openai" does not support "reasoning.budgetTokens".');
  }

  return input.reasoning.effort === undefined ? {} : { reasoning_effort: input.reasoning.effort };
};

export const chatTokenFields = (modelId: string, input: ModelGenerateInput) => {
  if (input.maxTokens === undefined) {
    return {};
  }
  if (input.reasoning || isAzureReasoningChatModel(modelId)) {
    return { max_completion_tokens: input.maxTokens };
  }
  return { max_tokens: input.maxTokens };
};

export const azureBodyOptions = (input: Pick<ModelGenerateInput, "providerOptions">) => {
  const { apiMode: _apiMode, baseModel: _baseModel, ...body } = input.providerOptions ?? {};
  return body;
};

export const parseAssistantMessage = (message: any): ModelMessage => ({
  role: "assistant",
  parts: [
    ...(typeof message.content === "string" && message.content
      ? [{ type: "text", text: message.content } as const]
      : []),
    ...((message.tool_calls ?? []).map((call: any) => ({
      type: "tool-call" as const,
      toolCall: {
        id: call.id,
        name: call.function.name,
        input: JSON.parse(call.function.arguments ?? "{}")
      }
    })) ?? [])
  ]
});
