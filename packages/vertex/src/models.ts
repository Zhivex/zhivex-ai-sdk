import { requiresImplicitCaching, usesGeminiLongDecode } from "@zhivex-ai/gemini/profiles";
import {
  LONG_DECODE_SEGMENT_TOKENS,
  extractGenerateContentSources,
  generateLongDecodeContent,
  mapGenerateContentSystemInstruction as systemInstruction,
  normalizeGenerateContentUsage,
  parseGenerateContentMessage,
  validateLongDecodeOutputLimit
} from "@zhivex-ai/gemini/transport";
import { createVertexGenerateContentModel, mapMessages, vertexGenerationConfig } from "./generate-content.js";
import { capabilities, groundedCapabilities, vertexGeminiProfile } from "./capabilities.js";
import {
  ConfigurationError,
  UnsupportedFeatureError,
  normalizeFinishReason,
  withTimeoutSignal,
  type GroundedGenerateResult,
  type GroundedLanguageModel,
  type ModelCapabilities,
  type ModelGenerateInput,
  type ModelMessage
} from "@zhivex-ai/core/provider";
import { encodeVertexPathSegment, fetchWithRetry, fetchJsonWithRetry } from "./http.js";

export interface VertexLanguageModelOptions {
  /** Start from a GenerateContent checkpoint, using the original messages. */
  continuationToken?: string;
  topP?: number;
  topK?: number;
  stopSequences?: string[];
  candidateCount?: number;
  responseMimeType?: string;
  [key: string]: unknown;
}

const usesCurrentGeminiRequestRules = (modelId: string) =>
  vertexGeminiProfile(modelId) !== undefined ||
  modelId === "gemini-4-carbon" || modelId === "gemini-4-argon" ||
  modelId === "gemini-3.8-flash" ||
  modelId === "gemini-3.7-flash" ||
  modelId === "gemini-3.6-flash" ||
  modelId === "gemini-3.5-flash-lite";

const currentGeminiReasoningEfforts: NonNullable<ModelCapabilities["reasoningEfforts"]> = [
  "minimal",
  "low",
  "medium",
  "high"
];

const reasoningEffortsForModel = (modelId: string): Readonly<NonNullable<ModelCapabilities["reasoningEfforts"]>> =>
  vertexGeminiProfile(modelId)?.levels ??
    (["gemini-4-carbon", "gemini-4-argon", "gemini-3.8-flash", "gemini-3.7-flash"].includes(modelId)
      ? ["low", "medium", "high"] : currentGeminiReasoningEfforts);

const supportsComputerUse = (modelId: string) =>
  !!vertexGeminiProfile(modelId) || ["gemini-4-carbon", "gemini-4-argon", "gemini-3.8-flash"].includes(modelId);

const modelCapabilities = (
  modelId: string,
  baseCapabilities: ModelCapabilities = capabilities
): ModelCapabilities =>
  usesCurrentGeminiRequestRules(modelId)
    ? {
        ...baseCapabilities,
        computerUse: supportsComputerUse(modelId),
        reasoningEfforts: [...reasoningEffortsForModel(modelId)],
        ...(modelId === "gemini-4-carbon" ? { contextCaching: false, explicitPromptCaching: false } : {}),
        ...(usesGeminiLongDecode(modelId) ? { contextCaching: false, explicitPromptCaching: false, embeddings: false, interactions: true, parallelToolCalls: true } : {}),
        agentCapabilities: baseCapabilities.agentCapabilities
          ? {
              ...baseCapabilities.agentCapabilities,
              computerUse: supportsComputerUse(modelId)
            }
          : undefined
      }
    : baseCapabilities;

const currentGeminiGenerationControlKeys = [
  "temperature",
  "topP",
  "top_p",
  "topK",
  "top_k",
  "candidateCount",
  "candidate_count",
  "frequencyPenalty",
  "frequency_penalty",
  "presencePenalty",
  "presence_penalty"
] as const;

const firstUnsupportedGenerationControl = (...sources: unknown[]) => {
  for (const source of sources) {
    if (!source || typeof source !== "object" || Array.isArray(source)) {
      continue;
    }
    for (const key of currentGeminiGenerationControlKeys) {
      if ((source as Record<string, unknown>)[key] !== undefined) {
        return key;
      }
    }
  }
  return undefined;
};

const hasAssistantPrefill = (messages: ModelMessage[]) =>
  messages
    .slice()
    .reverse()
    .find((message) => message.role !== "system" && message.parts.length > 0)?.role === "assistant";

const assertCurrentGeminiGenerateInput = (
  provider: "gemini" | "vertex",
  modelId: string,
  input: ModelGenerateInput
) => {
  if (usesGeminiLongDecode(modelId)) validateLongDecodeOutputLimit(input.maxTokens);
  if (requiresImplicitCaching(modelId) &&
      (input.providerOptions?.cachedContent !== undefined || input.providerOptions?.cached_content !== undefined)) {
    throw new UnsupportedFeatureError(`Model "${modelId}" supports implicit caching only.`);
  }
  if (!usesCurrentGeminiRequestRules(modelId)) {
    return;
  }

  if (input.reasoning?.effort !== undefined && !reasoningEffortsForModel(modelId).includes(input.reasoning.effort)) {
    throw new UnsupportedFeatureError(`Provider "${provider}" does not support reasoning effort "${input.reasoning.effort}" for model "${modelId}".`);
  }
  const providerOptions = input.providerOptions as Record<string, unknown> | undefined;
  const rawConfig = providerOptions?.generationConfig ?? providerOptions?.generation_config;
  const config = rawConfig && typeof rawConfig === "object" ? rawConfig as Record<string, unknown> : {};
  const rawThinking = config.thinkingConfig ?? config.thinking_config ?? providerOptions?.thinkingConfig ?? providerOptions?.thinking_config;
  if (rawThinking && typeof rawThinking === "object") {
    const thinking = rawThinking as Record<string, unknown>;
    const effort = thinking.thinkingLevel ?? thinking.thinking_level;
    if (effort !== undefined && !reasoningEffortsForModel(modelId).some((supported) => supported === String(effort).toLowerCase())) {
      throw new UnsupportedFeatureError(`Provider "${provider}" does not support thinking level "${effort}" for model "${modelId}".`);
    }
    if (thinking.thinkingBudget !== undefined || thinking.thinking_budget !== undefined) {
      throw new UnsupportedFeatureError(`Provider "${provider}" requires thinking levels instead of budgets for model "${modelId}".`);
    }
  }
  const unsupportedControl = firstUnsupportedGenerationControl(
    input.temperature === undefined ? undefined : { temperature: input.temperature },
    providerOptions,
    providerOptions?.generationConfig,
    providerOptions?.generation_config
  );
  if (unsupportedControl) {
    throw new UnsupportedFeatureError(
      `Provider "${provider}" does not support generation control "${unsupportedControl}" for model "${modelId}". ` +
        "Remove temperature, topP/top_p, topK/top_k, candidateCount/candidate_count, and frequency/presence penalties; " +
        "these models use provider-managed sampling."
    );
  }

  if (hasAssistantPrefill(input.messages)) {
    throw new UnsupportedFeatureError(
      `Provider "${provider}" does not support assistant prefill for model "${modelId}".`
    );
  }
};

const generationConfig = (modelId: string, input: ModelGenerateInput) =>
  vertexGenerationConfig(modelId, input, input.reasoning?.effort === "xhigh" && reasoningEffortsForModel(modelId).includes("xhigh"));

const assertLongDecodeEndpoint = (modelId: string, baseURL: string, maxTokens?: number, continuationToken?: unknown) => {
  if (usesGeminiLongDecode(modelId) && /^\/v1(?:\/|$)/.test(new URL(baseURL).pathname) &&
      ((maxTokens ?? 0) > LONG_DECODE_SEGMENT_TOKENS || continuationToken !== undefined)) {
    throw new ConfigurationError("Vertex Gemini long decodes require API version v1beta1.");
  }
};

export const vertexLanguageModel = (modelId: string, baseURL: string, fetcher: typeof globalThis.fetch) =>
  createVertexGenerateContentModel<VertexLanguageModelOptions>({
    modelId,
    capabilities: modelCapabilities(modelId),
    validate: (input) => assertCurrentGeminiGenerateInput("vertex", modelId, input),
    generationConfig: (input) => generationConfig(modelId, input),
    send: (request) => fetchWithRetry(
      () => {
        const { input, continuationToken, signal } = request;
        assertLongDecodeEndpoint(modelId, baseURL, input.maxTokens, continuationToken ?? input.providerOptions?.continuationToken);
        return fetcher(`${baseURL}/publishers/google/models/${encodeVertexPathSegment(modelId, "Vertex model ID")}:${request.action}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          signal,
          body: JSON.stringify(request.body)
        });
      },
      { ...request.input, abortSignal: request.signal }
    )
  });

export class VertexGroundedLanguageModel implements GroundedLanguageModel {
  readonly provider = "vertex";
  readonly capabilities: ModelCapabilities;

  constructor(
    readonly modelId: string,
    private readonly baseURL: string,
    private readonly accessToken: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {
    this.capabilities = modelCapabilities(modelId, groundedCapabilities);
  }

  private url() {
    return `${this.baseURL}/publishers/google/models/${encodeVertexPathSegment(this.modelId, "Vertex model ID")}:generateContent`;
  }

  private headers() {
    return {
      "content-type": "application/json"
    };
  }

  async generate(input: {
    messages: ModelMessage[];
    temperature?: number;
    maxTokens?: number;
    reasoning?: ModelGenerateInput["reasoning"];
    abortSignal?: AbortSignal;
    timeoutMs?: number;
    maxRetries?: number;
    retryBackoffMs?: number;
    providerOptions?: Record<string, unknown>;
  }): Promise<GroundedGenerateResult> {
    assertCurrentGeminiGenerateInput("vertex", this.modelId, input as ModelGenerateInput);
    assertLongDecodeEndpoint(this.modelId, this.baseURL, input.maxTokens, input.providerOptions?.continuationToken);
    const { signal, cleanup } = withTimeoutSignal(input);

    try {
      const send = (continuationToken?: string) => fetchJsonWithRetry(
        () =>
          this.fetcher(this.url(), {
            method: "POST",
            headers: this.headers(),
            signal,
            body: JSON.stringify({
              ...input.providerOptions,
              contents: mapMessages(input.messages, usesGeminiLongDecode(this.modelId)),
              systemInstruction: systemInstruction(input.messages),
              tools: [{ googleSearch: {} }],
              ...(continuationToken !== undefined ? { continuationToken } : {}),
              generationConfig: generationConfig(this.modelId, {
                messages: input.messages,
                temperature: input.temperature,
                maxTokens: input.maxTokens,
                // Grounded results have no place for separate reasoning.
                reasoning: input.reasoning?.includeThoughts ? { ...input.reasoning, includeThoughts: undefined } : input.reasoning
              } as ModelGenerateInput)
            })
          }),
        { ...input, abortSignal: signal }
      );

      const { json, segments } = usesGeminiLongDecode(this.modelId)
        ? await generateLongDecodeContent(send, signal) : { json: await send(), segments: [] };
      const candidate = json.candidates?.[0];
      const assistantMessage = parseGenerateContentMessage(candidate, { provider: "vertex", longDecode: usesGeminiLongDecode(this.modelId) });
      return {
        text: assistantMessage.parts
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join(""),
        sources: segments.length ? segments.flatMap((segment) => extractGenerateContentSources(segment.candidates?.[0])) : extractGenerateContentSources(candidate),
        finishReason: normalizeFinishReason(candidate?.finishReason),
        providerFinishReason: candidate?.finishReason,
        usage: normalizeGenerateContentUsage(json.usageMetadata ?? json.usage_metadata),
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }
}
