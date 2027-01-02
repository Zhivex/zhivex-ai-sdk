import { usesGeminiLongDecode } from "./profiles.js";
import {
  extractGenerateContentSources,
  generateLongDecodeContent,
  mapGenerateContentMessages,
  mapGenerateContentSystemInstruction as systemInstruction,
  parseGenerateContentMessage
} from "./transport.js";
import { createGeminiLanguageModel } from "./language-model.js";
import { modelCapabilities, assertCurrentGeminiGenerateInput, generationConfig } from "./model-profiles.js";
import { groundedCapabilities } from "./capabilities.js";
import {
  normalizeFinishReason,
  withRetry,
  withResponseRetry,
  withTimeoutSignal,
  type GroundedGenerateResult,
  type GroundedLanguageModel,
  type ModelCapabilities,
  type ModelGenerateInput,
  type ModelMessage
} from "@zhivex-ai/core/provider";
import { encodeGeminiPathSegment, parseJson, generateContentStorage } from "./shared.js";

export interface GeminiLanguageModelOptions {
  /** Opt in to provider request logging. Defaults to false, regardless of project settings. */
  store?: boolean;
  /** Start from a GenerateContent checkpoint, using the original messages. */
  continuationToken?: string;
  topP?: number;
  topK?: number;
  stopSequences?: string[];
  candidateCount?: number;
  responseMimeType?: string;
  [key: string]: unknown;
}

export const geminiLanguageModel = (modelId: string, apiKey: string, baseURL: string, fetcher: typeof globalThis.fetch) =>
  createGeminiLanguageModel<GeminiLanguageModelOptions>(modelId, (request) => withResponseRetry(
    () => fetcher(`${baseURL}/models/${encodeGeminiPathSegment(modelId, "Gemini model ID")}:${request.action}${request.action.includes("?") ? "&" : "?"}key=${apiKey}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: request.signal,
      body: JSON.stringify(request.body)
    }),
    { ...request.input, abortSignal: request.signal },
    "Gemini"
  ), generateContentStorage);

export class GeminiGroundedLanguageModel implements GroundedLanguageModel {
  readonly provider = "gemini";
  readonly capabilities: ModelCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {
    this.capabilities = modelCapabilities(modelId, groundedCapabilities);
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
    assertCurrentGeminiGenerateInput("gemini", this.modelId, input as ModelGenerateInput);
    const { signal, cleanup } = withTimeoutSignal(input);

    try {
      const send = (continuationToken?: string) => withRetry(
        () =>
          this.fetcher(`${this.baseURL}/models/${encodeGeminiPathSegment(this.modelId, "Gemini model ID")}:generateContent?key=${this.apiKey}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              ...input.providerOptions,
              store: generateContentStorage(input.providerOptions),
              contents: mapGenerateContentMessages(input.messages, { longDecode: usesGeminiLongDecode(this.modelId) }),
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
      ).then(parseJson);

      const { json, segments } = usesGeminiLongDecode(this.modelId)
        ? await generateLongDecodeContent(send, signal) : { json: await send(), segments: [] };
      const candidate = json.candidates?.[0];
      const assistantMessage = parseGenerateContentMessage(candidate, { longDecode: usesGeminiLongDecode(this.modelId) });
      return {
        text: assistantMessage.parts
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join(""),
        sources: segments.length ? segments.flatMap((segment) => extractGenerateContentSources(segment.candidates?.[0])) : extractGenerateContentSources(candidate),
        finishReason: normalizeFinishReason(candidate?.finishReason),
        providerFinishReason: candidate?.finishReason,
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }
}
