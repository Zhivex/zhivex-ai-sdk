import { routerMedia } from "./media.js";
import { withManualRedirect } from "./manual-redirect.js";
import { resolveOpenRouterCapabilities } from "./model-profiles.js";

import {
  imageInputToDataUrl,
  ConfigurationError,
  ProviderHTTPError,
  UnsupportedFeatureError,
  assertTrustedEndpoint,
  createProviderAdapter,
  hostedTool,
  isCallableToolDefinition,
  toolInputJsonSchema,
  isHostedToolDefinition,
  normalizeFinishReason,
  readErrorBodyWithLimit,
  readJsonWithLimit,
  streamChatCompletions,
  withResponseRetry,
  withTimeoutSignal,
  type CallableProviderAdapter,
  type GenerateResult,
  type JsonValue,
  type LanguageModel,
  type ModelCapabilities,
  type ModelGenerateInput,
  type ModelMessage,
  type StreamEvent
} from "@zhivex-ai/core/provider";

export interface OpenRouterProviderOptions {
  apiKey?: string;
  /** Legacy restores historical capabilities for unrecognized host model IDs. */
  unknownModelCapabilities?: "conservative" | "legacy";
  /** Explicit per-model declarations for host features verified by the caller. */
  modelCapabilities?: Record<string, Omit<Partial<ModelCapabilities>, "agentCapabilities"> & {
    agentCapabilities?: Partial<NonNullable<ModelCapabilities["agentCapabilities"]>>;
  }>;
  baseURL?: string;
  appName?: string;
  appURL?: string;
  allowUnsafeEndpoints?: boolean;
  fetch?: typeof globalThis.fetch;
}

export interface OpenRouterLanguageModelOptions {
  provider?: Record<string, unknown>;
  plugins?: Array<Record<string, unknown>>;
  models?: Array<{ model: string }>;
  route?: "fallback";
  transforms?: string[];
  top_p?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  stop?: string | string[];
  seed?: number;
  user?: string;
  reasoning?: Record<string, unknown>;
  parallel_tool_calls?: boolean;
  tool_choice?: "none" | "auto" | "required" | { type: "function"; function: { name: string } };
  [key: string]: unknown;
}

export interface OpenRouterWebSearchToolConfig {
  engine?: "auto" | "native" | "exa" | "firecrawl" | "parallel";
  max_results?: number;
  max_total_results?: number;
  search_context_size?: "low" | "medium" | "high";
  user_location?: {
    type: "approximate";
    city?: string;
    region?: string;
    country?: string;
    timezone?: string;
  };
  allowed_domains?: string[];
  excluded_domains?: string[];
}

const jsonHeaders = (apiKey: string, appName?: string, appURL?: string) => ({
  "content-type": "application/json",
  authorization: `Bearer ${apiKey}`,
  ...(appURL ? { "http-referer": appURL } : {}),
  ...(appName ? { "x-title": appName } : {})
});

const parseJson = async (response: Response) => {
  if (!response.ok) {
    const body = await readErrorBodyWithLimit(response);
    throw new ProviderHTTPError(`OpenRouter request failed with status ${response.status}.`, response.status, {
      responseBody: body
    });
  }
  return readJsonWithLimit<any>(response, {
    maxBytes: 128 * 1024 * 1024,
    provider: "openrouter",
    endpoint: response.url || undefined
  });
};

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

const mapMessages = (messages: ModelMessage[]) =>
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

const mapTools = (input: ModelGenerateInput["tools"]) =>
  input
    ? (() => {
        return Object.values(input).map((tool) => {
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

          if (tool.provider && tool.provider !== "openrouter") {
            throw new UnsupportedFeatureError(
              `Provider "openrouter" does not support hosted tools declared for provider "${tool.provider}".`
            );
          }

          return {
            type: tool.type,
            ...(tool.config && typeof tool.config === "object" ? tool.config : {})
          };
        });
      })()
    : undefined;

const mapToolChoice = (toolChoice: ModelGenerateInput["toolChoice"]) => {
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

const mapStructuredOutput = (input: ModelGenerateInput) => {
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

const mapReasoning = (input: ModelGenerateInput) => {
  if (!input.reasoning) {
    return undefined;
  }

  return {
    effort: input.reasoning.effort,
    ...(input.reasoning.budgetTokens !== undefined ? { max_tokens: input.reasoning.budgetTokens } : {})
  };
};

const parseAssistantMessage = (message: any): ModelMessage => ({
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

class OpenRouterLanguageModel implements LanguageModel<OpenRouterLanguageModelOptions> {
  readonly provider = "openrouter";
  readonly capabilities: ModelCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly appName: string | undefined,
    private readonly appURL: string | undefined,
    private readonly fetcher: typeof globalThis.fetch,
    options: Pick<OpenRouterProviderOptions, "unknownModelCapabilities" | "modelCapabilities">
  ) {
    this.capabilities = resolveOpenRouterCapabilities(modelId, options.unknownModelCapabilities, (options.modelCapabilities && Object.hasOwn(options.modelCapabilities, modelId) ? options.modelCapabilities[modelId] : undefined));
  }

  private assertSupported(input: ModelGenerateInput<OpenRouterLanguageModelOptions>) {
    if (/^anthropic\/claude-(?:opus|sonnet)-5\.6$/.test(this.modelId)) {
      const raw = input.providerOptions;
      if (input.toolChoice === "required" || typeof input.toolChoice === "object" ||
          raw?.tool_choice === "required" || typeof raw?.tool_choice === "object") {
        throw new UnsupportedFeatureError("Claude 5.6 on OpenRouter only supports auto or none for tool choice.");
      }
      if (input.reasoning?.budgetTokens !== undefined || raw?.reasoning?.enabled === false ||
          raw?.reasoning?.effort === "none" || raw?.reasoning_effort === "none") {
        throw new UnsupportedFeatureError("Claude 5.6 on OpenRouter requires adaptive reasoning.");
      }
    }
    // https://openrouter.ai/docs/cookbook/evaluate-and-optimize/model-migrations/claude-5-5
    if (this.modelId === "anthropic/claude-sonnet-5.5" || this.modelId === "anthropic/claude-haiku-5.5") {
      // OpenRouter accepts Claude 5.5 budgets but does not forward them upstream.
      if (input.reasoning?.budgetTokens !== undefined) {
        throw new UnsupportedFeatureError("Claude 5.5 on OpenRouter uses adaptive reasoning; set reasoning.effort instead of a budget.");
      }
      const raw = input.providerOptions;
      if (this.modelId === "anthropic/claude-sonnet-5.5" && (input.toolChoice === "required" || typeof input.toolChoice === "object" ||
          raw?.tool_choice === "required" || typeof raw?.tool_choice === "object")) {
        throw new UnsupportedFeatureError("Claude Sonnet 5.5 on OpenRouter only supports auto or none for tool choice.");
      }
    }
    if (!this.capabilities.tools && (Object.values(input.tools ?? {}).some(isCallableToolDefinition) || input.messages.some(message => message.parts.some(part => part.type === "tool-call" || part.type === "tool-result")))) {
      throw new UnsupportedFeatureError(`OpenRouter model "${this.modelId}" has no declared tool support.`);
    }
    if (!this.capabilities.vision && input.messages.some(message => message.parts.some(part => part.type === "image"))) {
      throw new UnsupportedFeatureError(`OpenRouter model "${this.modelId}" has no declared vision support.`);
    }
    const format = input.providerOptions?.response_format as { type?: string } | undefined;
    if (!this.capabilities.structuredOutput && (input.structuredOutput?.mode === "native" || format?.type === "json_schema")) {
      throw new UnsupportedFeatureError(`OpenRouter model "${this.modelId}" has no declared native structured output support.`);
    }
    if (!this.capabilities.jsonMode && format?.type === "json_object") {
      throw new UnsupportedFeatureError(`OpenRouter model "${this.modelId}" has no declared JSON mode support.`);
    }
    if (!this.capabilities.toolChoice && (input.toolChoice !== undefined || input.providerOptions?.tool_choice !== undefined)) {
      throw new UnsupportedFeatureError(`OpenRouter model "${this.modelId}" has no declared tool choice support.`);
    }
    if (!this.capabilities.parallelToolCalls && input.providerOptions?.parallel_tool_calls === true) {
      throw new UnsupportedFeatureError(`OpenRouter model "${this.modelId}" has no declared parallel tool calling support.`);
    }
    if (!this.capabilities.reasoning && (input.reasoning || input.providerOptions?.reasoning)) {
      throw new UnsupportedFeatureError(`OpenRouter model "${this.modelId}" has no declared reasoning support.`);
    }
    if (
      input.reasoning?.effort !== undefined &&
      this.capabilities.reasoningEfforts !== undefined &&
      !this.capabilities.reasoningEfforts.includes(input.reasoning.effort)
    ) {
      throw new UnsupportedFeatureError(
        `OpenRouter model "${this.modelId}" does not support reasoning effort "${input.reasoning.effort}".`
      );
    }
  }

  async generate(input: ModelGenerateInput<OpenRouterLanguageModelOptions>): Promise<GenerateResult> {
    this.assertSupported(input);
    const { signal, cleanup } = withTimeoutSignal(input);

    try {
      const response = await withResponseRetry(
        () =>
          this.fetcher(`${this.baseURL}/chat/completions`, {
            method: "POST",
            headers: jsonHeaders(this.apiKey, this.appName, this.appURL),
            signal,
            body: JSON.stringify({
              ...input.providerOptions,
              model: this.modelId,
              messages: mapMessages(input.messages),
              tools: mapTools(input.tools),
              tool_choice: mapToolChoice(input.toolChoice),
              response_format: mapStructuredOutput(input) ?? input.providerOptions?.response_format,
              temperature: input.temperature,
              max_tokens: input.maxTokens,
              stream: false,
              reasoning: mapReasoning(input)
            })
          }),
        { ...input, abortSignal: signal },
        "OpenRouter"
      );

      const json = await parseJson(response);
      const choice = json.choices?.[0];
      const message = choice?.message ?? {};
      const assistantMessage = parseAssistantMessage(message);

      return {
        messages: [assistantMessage],
        text: assistantMessage.parts
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join(""),
        finishReason: normalizeFinishReason(choice?.finish_reason),
        providerFinishReason: choice?.finish_reason,
        usage: {
          inputTokens: json.usage?.prompt_tokens,
          outputTokens: json.usage?.completion_tokens,
          totalTokens: json.usage?.total_tokens
        },
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }

  async stream(input: ModelGenerateInput<OpenRouterLanguageModelOptions>): Promise<AsyncIterable<StreamEvent>> {
    this.assertSupported(input);
    const { signal, cleanup } = withTimeoutSignal(input);
    const response = await withResponseRetry(
      () =>
        this.fetcher(`${this.baseURL}/chat/completions`, {
          method: "POST",
          headers: jsonHeaders(this.apiKey, this.appName, this.appURL),
          signal,
          body: JSON.stringify({
            ...input.providerOptions,
            model: this.modelId,
            messages: mapMessages(input.messages),
            tools: mapTools(input.tools),
            tool_choice: mapToolChoice(input.toolChoice),
            response_format: mapStructuredOutput(input) ?? input.providerOptions?.response_format,
            temperature: input.temperature,
            max_tokens: input.maxTokens,
            stream: true,
            stream_options: { include_usage: true },
            reasoning: mapReasoning(input)
          })
        }),
      { ...input, abortSignal: signal },
      "OpenRouter"
    ).catch((error) => { cleanup(); throw error; });

    return (async function* () {
      try {
        yield* streamChatCompletions(response, "openrouter");
      } finally {
        cleanup();
      }
    })();
  }
}

export const createOpenRouter = (
  options: OpenRouterProviderOptions = {}
): CallableProviderAdapter<LanguageModel<OpenRouterLanguageModelOptions>> & {
  rawFetch: typeof globalThis.fetch;
} => {
  const apiKey = options.apiKey ?? process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new ConfigurationError("Missing OpenRouter API key.");
  }

  const baseURL = assertTrustedEndpoint(options.baseURL ?? "https://openrouter.ai/api/v1", {
    label: "OpenRouter baseURL",
    protocols: ["https"],
    allowUnsafe: options.allowUnsafeEndpoints
  }).toString().replace(/\/+$/, "");
  const rawFetch = options.fetch ?? globalThis.fetch;
  const fetcher = withManualRedirect(rawFetch);

  return createProviderAdapter({
    name: "openrouter",
    ...routerMedia(baseURL, jsonHeaders(apiKey, options.appName, options.appURL), fetcher),
    languageModel: (modelId) => new OpenRouterLanguageModel(modelId, apiKey, baseURL, options.appName, options.appURL, fetcher, options),
    rawFetch
  });
};

export const openRouterWebSearchTool = (config: OpenRouterWebSearchToolConfig = {}) =>
  hostedTool({
    name: "web_search",
    provider: "openrouter",
    type: "openrouter:web_search",
    toolClass: "web-search",
    config: (Object.keys(config).length ? { parameters: config } : {}) as unknown as JsonValue
  });
