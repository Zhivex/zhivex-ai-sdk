import { geminiImageGenerationConfig as imageGenerationConfig } from "./profiles.js";
import { toBase64 } from "./encoding.js";
import {
  capabilities,
  imageGenerationCapabilities,
  musicGenerationCapabilities,
  speechCapabilities,
  transcriptionCapabilities,
  videoGenerationCapabilities
} from "./capabilities.js";
import {
  ConfigurationError,
  ProviderHTTPError,
  UnsupportedFeatureError,
  streamSSE,
  withRetry,
  withTimeoutSignal,
  type AudioInput,
  type EmbedInput,
  type EmbeddingModel,
  type EmbedResult,
  type ImageGenerationModel,
  type ImageGenerationResult,
  type MediaInput,
  type ModelCapabilities,
  type MusicGenerationModel,
  type MusicGenerationResult,
  type SpeechModel,
  type SpeechResult,
  type TranscriptionModel,
  type TranscriptionResult,
  type VideoGenerationModel,
  type VideoGenerationResult
} from "@zhivex-ai/core/provider";
import { GeminiInteractionsClient } from "./interactions.js";
import {
  mediaInputToPart,
  embeddingValueToPart,
  sanitizeMediaResponse,
  decodeMedia,
  collectInlineMedia,
  mediaInputToVeoImage,
  collectVideos,
  rejectObjectVoice
} from "./media-utils.js";
import { GeminiFilesClient } from "./resources.js";
import {
  encodeGeminiPathSegment,
  encodeGeminiResourceName,
  parseJson,
  sleep,
  generateContentStorage,
  splitGenerationConfig
} from "./shared.js";

export class GeminiEmbeddingModel implements EmbeddingModel {
  readonly provider = "gemini";
  readonly capabilities = capabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  async embed(input: EmbedInput & { abortSignal?: AbortSignal; timeoutMs?: number; maxRetries?: number; retryBackoffMs?: number }): Promise<EmbedResult> {
    const { signal, cleanup } = withTimeoutSignal(input);

    try {
      const embeddings = await Promise.all(
        input.values.map(async (value) => {
          const part = embeddingValueToPart(value, this.modelId);
          const response = await withRetry(
            () =>
              this.fetcher(`${this.baseURL}/models/${encodeGeminiPathSegment(this.modelId, "Gemini model ID")}:embedContent?key=${this.apiKey}`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                signal,
                body: JSON.stringify({
                  content: { parts: [part] }
                })
              }),
            input
          );
          const json = await parseJson(response);
          return json.embedding.values;
        })
      );

      return {
        embeddings
      };
    } finally {
      cleanup();
    }
  }
}

export class GeminiTranscriptionModel implements TranscriptionModel {
  readonly provider = "gemini";
  readonly capabilities = transcriptionCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly allowUnsafeEndpoints = false
  ) {}

  private isDedicatedTranscriptionModel() {
    return /^gemini-(?:3\.5-transcribe|transcribe-1)$/i.test(this.modelId.trim());
  }

  private async transcribeDedicated(input: {
    audio: AudioInput;
    prompt?: string;
    language?: string;
    abortSignal?: AbortSignal;
    timeoutMs?: number;
    maxRetries?: number;
    retryBackoffMs?: number;
    providerOptions?: Record<string, unknown>;
  }): Promise<TranscriptionResult> {
    if (input.prompt) {
      throw new UnsupportedFeatureError(
        `Model "gemini/${this.modelId}" does not support a free-form transcription prompt. Use providerOptions.custom_vocabulary for terminology hints.`
      );
    }

    const audioBytes =
      typeof input.audio.data === "string"
        ? Buffer.from(input.audio.data, "base64")
        : input.audio.data instanceof Uint8Array
          ? input.audio.data
          : new Uint8Array(input.audio.data);
    const requestOptions = {
      abortSignal: input.abortSignal,
      timeoutMs: input.timeoutMs,
      maxRetries: input.maxRetries,
      retryBackoffMs: input.retryBackoffMs
    };
    const files = new GeminiFilesClient(
      this.apiKey,
      this.baseURL,
      this.fetcher,
      this.allowUnsafeEndpoints
    );
    const uploaded = await files.upload({
      ...requestOptions,
      data: audioBytes,
      mediaType: input.audio.mediaType,
      displayName: input.audio.filename
    });
    if (!uploaded.name) {
      throw new ProviderHTTPError(
        'Gemini Files API did not return a name for the transcription upload.',
        500
      );
    }

    try {
      if (!uploaded.uri) {
        throw new ProviderHTTPError(
          'Gemini Files API did not return a URI for the transcription upload.',
          500
        );
      }

      const interaction = await new GeminiInteractionsClient(
        this.apiKey,
        this.baseURL,
        this.fetcher
      ).create({
        ...requestOptions,
        modelId: this.modelId,
        input: [
          {
            type: "audio",
            uri: uploaded.uri,
            mime_type: uploaded.mimeType ?? input.audio.mediaType
          }
        ],
        generationConfig: {
          transcription_config: {
            ...(input.providerOptions ?? {}),
            ...(input.language ? { language_codes: [input.language] } : {})
          }
        },
        store: false
      });

      return {
        text: interaction.outputText ?? "",
        rawResponse: interaction.rawResponse
      };
    } finally {
      await files.delete({
        name: uploaded.name,
        timeoutMs: input.timeoutMs,
        maxRetries: input.maxRetries,
        retryBackoffMs: input.retryBackoffMs
      });
    }
  }

  async transcribe(input: {
    audio: AudioInput;
    prompt?: string;
    language?: string;
    abortSignal?: AbortSignal;
    timeoutMs?: number;
    maxRetries?: number;
    retryBackoffMs?: number;
    providerOptions?: Record<string, unknown>;
  }): Promise<TranscriptionResult> {
    if (this.isDedicatedTranscriptionModel()) {
      return this.transcribeDedicated(input);
    }

    const { signal, cleanup } = withTimeoutSignal(input);

    try {
      const response = await withRetry(
        () =>
          this.fetcher(`${this.baseURL}/models/${encodeGeminiPathSegment(this.modelId, "Gemini model ID")}:generateContent?key=${this.apiKey}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              contents: [
                {
                  role: "user",
                  parts: [
                    {
                      inlineData: {
                        mimeType: input.audio.mediaType,
                        data: toBase64(input.audio.data)
                      }
                    },
                    {
                      text:
                        input.prompt ??
                        `Transcribe this audio${input.language ? ` in ${input.language}` : ""}. Return only the transcript.`
                    }
                  ]
                }
              ],
              ...input.providerOptions,
            store: generateContentStorage(input.providerOptions)
            })
          }),
        input
      );

      const json = await parseJson(response);
      const candidate = json.candidates?.[0];
      const text = candidate?.content?.parts?.find((part: any) => typeof part.text === "string" && !part.thought)?.text ?? "";
      return {
        text,
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }
}

export class GeminiSpeechModel implements SpeechModel {
  readonly provider = "gemini";
  readonly capabilities = speechCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  async generateSpeech(input: {
    input: string;
    voice?: string;
    abortSignal?: AbortSignal;
    timeoutMs?: number;
    maxRetries?: number;
    retryBackoffMs?: number;
    providerOptions?: Record<string, unknown>;
  }): Promise<SpeechResult> {
    rejectObjectVoice(input.voice);
    const { signal, cleanup } = withTimeoutSignal(input);

    try {
      const response = await withRetry(
        () =>
          this.fetcher(`${this.baseURL}/models/${encodeGeminiPathSegment(this.modelId, "Gemini model ID")}:generateContent?key=${this.apiKey}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: input.input }] }],
              generationConfig: {
                responseModalities: ["AUDIO"],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: {
                      voiceName: input.voice ?? "Kore"
                    }
                  }
                }
              },
              ...input.providerOptions,
            store: generateContentStorage(input.providerOptions)
            })
          }),
        input
      );

      const json = await parseJson(response);
      const audioPart = json.candidates?.[0]?.content?.parts?.find((part: any) => part.inlineData?.data && !part.thought);
      return {
        audio: decodeMedia(audioPart?.inlineData?.data ?? "", "models.generateContent"),
        mediaType: audioPart?.inlineData?.mimeType ?? "audio/wav",
        rawResponse: sanitizeMediaResponse(json)
      };
    } finally {
      cleanup();
    }
  }

  async streamSpeech(input: {
    input: string;
    voice?: string;
    abortSignal?: AbortSignal;
    timeoutMs?: number;
    maxRetries?: number;
    retryBackoffMs?: number;
    providerOptions?: Record<string, unknown>;
  }): Promise<AsyncIterable<SpeechResult>> {
    rejectObjectVoice(input.voice);
    const { signal, cleanup } = withTimeoutSignal(input);
    const response = await withRetry(
      () =>
        this.fetcher(`${this.baseURL}/models/${encodeGeminiPathSegment(this.modelId, "Gemini model ID")}:streamGenerateContent?alt=sse&key=${this.apiKey}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          signal,
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: input.input }] }],
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: input.voice ?? "Kore"
                  }
                }
              }
            },
            ...input.providerOptions,
            store: generateContentStorage(input.providerOptions)
          })
        }),
      input
    );

    return (async function* () {
      try {
        for await (const event of streamSSE(response)) {
          if (event.data === "[DONE]") {
            continue;
          }
          const json = JSON.parse(event.data);
          const parts = json.candidates?.[0]?.content?.parts ?? [];
          for (const part of parts) {
            if (typeof part.inlineData?.data !== "string" || part.thought) {
              continue;
            }
            yield {
              audio: decodeMedia(part.inlineData.data, "models.streamGenerateContent"),
              mediaType: part.inlineData.mimeType ?? "audio/pcm",
              rawResponse: sanitizeMediaResponse(json)
            } satisfies SpeechResult;
          }
        }
      } finally {
        cleanup();
      }
    })();
  }
}

export class GeminiImageGenerationModel implements ImageGenerationModel {
  readonly provider = "gemini";
  readonly capabilities = imageGenerationCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  async generateImage(input: {
    prompt: string;
    images?: MediaInput[];
    count?: number;
    aspectRatio?: string;
    size?: string;
    negativePrompt?: string;
    outputMimeType?: string;
    abortSignal?: AbortSignal;
    timeoutMs?: number;
    maxRetries?: number;
    retryBackoffMs?: number;
    providerOptions?: Record<string, unknown>;
  }): Promise<ImageGenerationResult> {
    const { signal, cleanup } = withTimeoutSignal(input);
    const { generationConfig, providerOptions } = splitGenerationConfig(input.providerOptions);

    try {
      const response = await withRetry(
        () =>
          this.fetcher(`${this.baseURL}/models/${encodeGeminiPathSegment(this.modelId, "Gemini model ID")}:generateContent?key=${this.apiKey}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              contents: [
                {
                  role: "user",
                  parts: [
                    { text: input.negativePrompt ? `${input.prompt}\n\nNegative prompt: ${input.negativePrompt}` : input.prompt },
                    ...(input.images ?? []).map(mediaInputToPart)
                  ]
                }
              ],
              ...providerOptions,
              generationConfig: imageGenerationConfig(this.modelId, input, generationConfig)
            })
          }),
        input
      );

      const json = await parseJson(response);
      const { media, text } = collectInlineMedia(json, input.outputMimeType ?? "image/png", "models.generateContent");
      return {
        images: media,
        text,
        rawResponse: sanitizeMediaResponse(json)
      };
    } finally {
      cleanup();
    }
  }
}

export class GeminiMusicGenerationModel implements MusicGenerationModel {
  readonly provider = "gemini";
  readonly capabilities: ModelCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {
    this.capabilities = modelId === "lyria-4"
      ? { ...musicGenerationCapabilities, vision: false, audioInput: true, audioOutput: true }
      : musicGenerationCapabilities;
  }

  async generateMusic(input: {
    prompt: string;
    images?: MediaInput[];
    negativePrompt?: string;
    outputMimeType?: string;
    abortSignal?: AbortSignal;
    timeoutMs?: number;
    maxRetries?: number;
    retryBackoffMs?: number;
    providerOptions?: Record<string, unknown>;
  }): Promise<MusicGenerationResult> {
    if (this.modelId === "lyria-4") {
      if (input.images?.length || input.negativePrompt || (input.outputMimeType && !["audio/wav", "audio/mpeg"].includes(input.outputMimeType))) {
        throw new UnsupportedFeatureError("Lyria 4 accepts text and an instrumental audio reference, with MP3 or WAV output.");
      }
      const reference = input.providerOptions?.referenceAudio as MediaInput | undefined;
      if (reference && (!["audio/wav", "audio/mpeg"].includes(reference.mediaType) || !reference.data && !reference.uri)) {
        throw new ConfigurationError("Lyria 4 requires an instrumental WAV or MP3 reference.");
      }
      const previous = input.providerOptions?.previousInteractionId;
      if (previous !== undefined && (typeof previous !== "string" || !previous)) throw new ConfigurationError("Invalid Lyria interaction ID.");
      const result = await new GeminiInteractionsClient(this.apiKey, this.baseURL, this.fetcher).create({
        modelId: this.modelId, input: reference ? [
          { type: "text", text: input.prompt },
          { type: "audio", mime_type: reference.mediaType, ...(reference.uri ? { uri: reference.uri } : { data: toBase64(reference.data!) }) }
        ] : input.prompt,
        previousInteractionId: previous, store: input.providerOptions?.store === true,
        responseFormat: input.outputMimeType ? { type: "audio", mime_type: input.outputMimeType === "audio/mpeg" ? "audio/mp3" : input.outputMimeType } : undefined,
        abortSignal: input.abortSignal, timeoutMs: input.timeoutMs, maxRetries: input.maxRetries, retryBackoffMs: input.retryBackoffMs
      });
      const audio = result.outputAudio;
      if (!audio || typeof audio.data !== "string" || !audio.data) throw new ProviderHTTPError("Lyria 4 returned no audio.", 502);
      const mimeType = typeof audio.mime_type === "string" ? audio.mime_type : input.outputMimeType ?? "audio/mpeg";
      return { audio: [{ data: decodeMedia(audio.data, "interactions"), mediaType: mimeType === "audio/mp3" ? "audio/mpeg" : mimeType,
        providerMetadata: { interactionId: result.id } }], text: result.outputText, rawResponse: sanitizeMediaResponse(result.rawResponse) };
    }
    const { signal, cleanup } = withTimeoutSignal(input);
    const { generationConfig, providerOptions } = splitGenerationConfig(input.providerOptions);

    try {
      const response = await withRetry(
        () =>
          this.fetcher(`${this.baseURL}/models/${encodeGeminiPathSegment(this.modelId, "Gemini model ID")}:generateContent?key=${this.apiKey}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              contents: [
                {
                  role: "user",
                  parts: [
                    { text: input.negativePrompt ? `${input.prompt}\n\nNegative prompt: ${input.negativePrompt}` : input.prompt },
                    ...(input.images ?? []).map(mediaInputToPart)
                  ]
                }
              ],
              ...providerOptions,
              generationConfig: {
                responseModalities: ["AUDIO", "TEXT"],
                ...(input.outputMimeType ? { responseMimeType: input.outputMimeType } : {}),
                ...generationConfig
              }
            })
          }),
        input
      );

      const json = await parseJson(response);
      const { media, text } = collectInlineMedia(json, input.outputMimeType ?? "audio/mpeg", "models.generateContent");
      return {
        audio: media,
        text,
        rawResponse: sanitizeMediaResponse(json)
      };
    } finally {
      cleanup();
    }
  }
}

export class GeminiVideoGenerationModel implements VideoGenerationModel {
  readonly provider = "gemini";
  readonly capabilities = videoGenerationCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  async generateVideo(input: {
    prompt: string;
    image?: MediaInput;
    count?: number;
    aspectRatio?: string;
    negativePrompt?: string;
    durationSeconds?: number;
    outputStorageUri?: string;
    pollIntervalMs?: number;
    abortSignal?: AbortSignal;
    timeoutMs?: number;
    maxRetries?: number;
    retryBackoffMs?: number;
    providerOptions?: Record<string, unknown>;
  }): Promise<VideoGenerationResult> {
    const timeoutMs = input.timeoutMs ?? 600_000;
    const { signal, cleanup } = withTimeoutSignal({ ...input, timeoutMs });
    const startedAt = Date.now();

    try {
      const response = await withRetry(
        () =>
          this.fetcher(`${this.baseURL}/models/${encodeGeminiPathSegment(this.modelId, "Gemini model ID")}:predictLongRunning?key=${this.apiKey}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              instances: [
                {
                  prompt: input.prompt,
                  ...(input.image ? { image: mediaInputToVeoImage(input.image) } : {})
                }
              ],
              parameters: {
                ...(input.count ? { sampleCount: input.count } : {}),
                ...(input.aspectRatio ? { aspectRatio: input.aspectRatio } : {}),
                ...(input.negativePrompt ? { negativePrompt: input.negativePrompt } : {}),
                ...(input.durationSeconds ? { durationSeconds: input.durationSeconds } : {}),
                ...(input.outputStorageUri ? { storageUri: input.outputStorageUri } : {}),
                ...input.providerOptions
              }
            })
          }),
        input
      );

      let operation = await parseJson(response);
      const operationName = operation.name;
      const pollIntervalMs = input.pollIntervalMs ?? 10_000;

      while (!operation.done) {
        if (Date.now() - startedAt >= timeoutMs) {
          throw new Error(`Gemini video generation timed out after ${timeoutMs}ms.`);
        }
        await sleep(pollIntervalMs, signal);
        const pollResponse = await withRetry(
          () =>
            this.fetcher(`${this.baseURL}/${encodeGeminiResourceName(operationName, "Gemini operation name")}?key=${this.apiKey}`, {
              method: "GET",
              signal
            }),
          input
        );
        operation = await parseJson(pollResponse);
      }

      return {
        videos: collectVideos(operation, "models.predictLongRunning"),
        operationName,
        rawResponse: sanitizeMediaResponse(operation)
      };
    } finally {
      cleanup();
    }
  }
}
