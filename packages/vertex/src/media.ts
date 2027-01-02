import { geminiImageGenerationConfig } from "@zhivex-ai/gemini/profiles";
import {
  transcriptionRequest,
  transcriptionResponse,
  type VertexTranscriptionResult,
  type VertexTranscriptionModel as VertexTranscriptionModelContract
} from "./transcription.js";
import type { VertexInteractionsClient } from "./interactions.js";
import {
  imageGenerationCapabilities,
  musicGenerationCapabilities,
  speechCapabilities,
  transcriptionCapabilities,
  videoGenerationCapabilities
} from "./capabilities.js";
import {
  ConfigurationError,
  UnsupportedFeatureError,
  streamSSE,
  withTimeoutSignal,
  type AudioInput,
  type GeneratedMedia,
  type ImageGenerationModel,
  type ImageGenerationResult,
  type MediaInput,
  type MusicGenerationModel,
  type MusicGenerationResult,
  type SpeechModel,
  type SpeechResult,
  type VideoGenerationModel,
  type VideoGenerationResult
} from "@zhivex-ai/core/provider";
import { encodeVertexPathSegment, fetchWithRetry, fetchJsonWithRetry, sleep } from "./http.js";
import {
  toBase64,
  splitGenerationConfig,
  mediaInputToPart,
  sanitizeMediaResponse,
  decodeMedia,
  collectInlineMedia,
  mediaInputToVeoImage,
  collectVideos,
  isImagenModel,
  rejectObjectVoice
} from "./media-utils.js";

export class VertexTranscriptionModel implements VertexTranscriptionModelContract {
  readonly provider = "vertex";
  readonly capabilities = transcriptionCapabilities;

  constructor(
    readonly modelId: string,
    private readonly baseURL: string,
    private readonly accessToken: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  private url() {
    return `${this.baseURL}/publishers/google/models/${encodeVertexPathSegment(this.modelId, "Vertex model ID")}:generateContent`;
  }

  private headers() {
    return {
      "content-type": "application/json"
    };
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
  }): Promise<VertexTranscriptionResult> {
    const body = transcriptionRequest(this.modelId, input, toBase64(input.audio.data));
    const { signal, cleanup } = withTimeoutSignal(input);

    try {
      const json = await fetchJsonWithRetry(
        () =>
          this.fetcher(this.url(), {
            method: "POST",
            headers: this.headers(),
            signal,
            body: JSON.stringify(body)
          }),
        { ...input, abortSignal: signal }
      );
      return transcriptionResponse(json);
    } finally {
      cleanup();
    }
  }
}

export class VertexSpeechModel implements SpeechModel {
  readonly provider = "vertex";
  readonly capabilities = speechCapabilities;

  constructor(
    readonly modelId: string,
    private readonly baseURL: string,
    private readonly accessToken: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  private url(method = "generateContent") {
    return `${this.baseURL}/publishers/google/models/${encodeVertexPathSegment(this.modelId, "Vertex model ID")}:${method}`;
  }

  private headers() {
    return {
      "content-type": "application/json"
    };
  }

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
      const json = await fetchJsonWithRetry(
        () =>
          this.fetcher(this.url(), {
            method: "POST",
            headers: this.headers(),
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
              ...input.providerOptions
            })
          }),
        { ...input, abortSignal: signal }
      );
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
    const response = await fetchWithRetry(
      () =>
        this.fetcher(`${this.url("streamGenerateContent")}?alt=sse`, {
          method: "POST",
          headers: this.headers(),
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
            ...input.providerOptions
          })
        }),
      { ...input, abortSignal: signal }
    ).catch(error => { cleanup(); throw error; });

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

export class VertexImageGenerationModel implements ImageGenerationModel {
  readonly provider = "vertex";
  readonly capabilities = imageGenerationCapabilities;

  constructor(
    readonly modelId: string,
    private readonly baseURL: string,
    private readonly accessToken: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  private headers() {
    return {
      "content-type": "application/json"
    };
  }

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

    try {
      if (isImagenModel(this.modelId)) {
        if (input.images?.length) throw new UnsupportedFeatureError("Imagen text-to-image generation does not accept images; use the native editing referenceImages contract through predictionModel().");
        const outputOptions = input.providerOptions?.outputOptions;
        if (input.outputMimeType !== undefined && outputOptions !== undefined &&
          (!outputOptions || typeof outputOptions !== "object" || Array.isArray(outputOptions))) {
          throw new ConfigurationError("Imagen providerOptions.outputOptions must be an object.");
        }
        const nativeOutputOptions = outputOptions as Record<string, unknown> | undefined;
        if (input.outputMimeType !== undefined && nativeOutputOptions?.mimeType !== undefined &&
          nativeOutputOptions.mimeType !== input.outputMimeType) throw new ConfigurationError("Conflicting Imagen output MIME types.");
        const json = await fetchJsonWithRetry(
          () =>
            this.fetcher(`${this.baseURL}/publishers/google/models/${encodeVertexPathSegment(this.modelId, "Vertex model ID")}:predict`, {
              method: "POST",
              headers: this.headers(),
              signal,
              body: JSON.stringify({
                instances: [
                  {
                    prompt: input.prompt
                  }
                ],
                parameters: {
                  ...input.providerOptions,
                  ...(input.negativePrompt ? { negativePrompt: input.negativePrompt } : {}),
                  ...(input.count ? { sampleCount: input.count } : {}),
                  ...(input.aspectRatio ? { aspectRatio: input.aspectRatio } : {}),
                  ...(input.size ? { sampleImageSize: input.size } : {}),
                  ...(input.outputMimeType ? { outputOptions: { ...nativeOutputOptions, mimeType: input.outputMimeType } } : {})
                }
              })
            }),
          { ...input, abortSignal: signal }
        );

        const images = (Array.isArray(json.predictions) ? json.predictions : [])
          .map((prediction: any) => ({
            data:
              prediction.bytesBase64Encoded || prediction.imageBytes
                ? decodeMedia(prediction.bytesBase64Encoded ?? prediction.imageBytes, "models.predict")
                : undefined,
            uri: prediction.gcsUri ?? prediction.uri,
            mediaType: prediction.mimeType ?? input.outputMimeType ?? "image/png",
            text: prediction.prompt ?? prediction.text,
            providerMetadata: sanitizeMediaResponse(prediction)
          }))
          .filter((image: GeneratedMedia) => image.data || image.uri);

        return {
          images,
          rawResponse: sanitizeMediaResponse(json)
        };
      }

      const { generationConfig, providerOptions } = splitGenerationConfig(input.providerOptions);
      const json = await fetchJsonWithRetry(
        () =>
          this.fetcher(`${this.baseURL}/publishers/google/models/${encodeVertexPathSegment(this.modelId, "Vertex model ID")}:generateContent`, {
            method: "POST",
            headers: this.headers(),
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
              generationConfig: geminiImageGenerationConfig(this.modelId, input, generationConfig, "vertex")
            })
          }),
        { ...input, abortSignal: signal }
      );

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

export class VertexMusicGenerationModel implements MusicGenerationModel {
  readonly provider = "vertex";
  readonly capabilities = musicGenerationCapabilities;

  constructor(
    readonly modelId: string,
    private readonly baseURL: string,
    private readonly accessToken: string,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly interactions?: VertexInteractionsClient
  ) {}

  private headers() {
    return {
      "content-type": "application/json"
    };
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
    if (this.modelId.startsWith("lyria-3-")) {
      if (!this.interactions) throw new ConfigurationError("Lyria 3 requires Vertex Interactions.");
      if (input.negativePrompt || input.outputMimeType) throw new UnsupportedFeatureError("Vertex Lyria 3 does not expose negativePrompt or outputMimeType; describe the desired music in prompt.");
      const content: Array<Record<string, unknown>> = [{ type: "text", text: input.prompt }];
      for (const image of input.images ?? []) {
        if (!image.mediaType.startsWith("image/") || (image.data === undefined) === (image.uri === undefined)) throw new ConfigurationError("Lyria 3 image input requires exactly one data or uri and an image media type.");
        const part = mediaInputToPart(image);
        content.push({ type: "image", mime_type: image.mediaType,
          ...(part.inlineData ? { data: part.inlineData.data } : { uri: image.uri }) });
      }
      const result = await this.interactions.create({ ...input, modelId: this.modelId, input: content, background: false });
      const audio = (result.outputs ?? []).filter((output): output is Record<string, unknown> => !!output && typeof output === "object" && "type" in output && output.type === "audio").map((output) => {
        if (typeof output.data !== "string") throw new ConfigurationError("Lyria 3 returned audio without inline data; use interactions for asynchronous output.");
        return { data: decodeMedia(output.data, "interactions"), mediaType: typeof output.mime_type === "string" ? output.mime_type : "audio/mpeg" };
      });
      if (result.status !== "completed" || !audio.length) throw new ConfigurationError("Lyria 3 did not return completed audio; use interactions to inspect the operation.");
      return { audio, text: result.outputText, rawResponse: sanitizeMediaResponse(result.rawResponse) };
    }
    const { signal, cleanup } = withTimeoutSignal(input);

    try {
      if (this.modelId === "lyria-002") {
        const json = await fetchJsonWithRetry(
          () =>
            this.fetcher(`${this.baseURL}/publishers/google/models/${encodeVertexPathSegment(this.modelId, "Vertex model ID")}:predict`, {
              method: "POST",
              headers: this.headers(),
              signal,
              body: JSON.stringify({
                instances: [
                  {
                    prompt: input.prompt,
                    ...(input.negativePrompt ? { negative_prompt: input.negativePrompt } : {})
                  }
                ],
                parameters: {
                  ...input.providerOptions
                }
              })
            }),
          { ...input, abortSignal: signal }
        );

        return {
          audio: (Array.isArray(json.predictions) ? json.predictions : []).map((prediction: any) => ({
            data: decodeMedia(prediction.audioContent ?? "", "models.predict"),
            mediaType: prediction.mimeType ?? "audio/wav",
            providerMetadata: sanitizeMediaResponse(prediction)
          })),
          rawResponse: sanitizeMediaResponse(json)
        };
      }

      const { generationConfig, providerOptions } = splitGenerationConfig(input.providerOptions);
      const json = await fetchJsonWithRetry(
        () =>
          this.fetcher(`${this.baseURL}/publishers/google/models/${encodeVertexPathSegment(this.modelId, "Vertex model ID")}:generateContent`, {
            method: "POST",
            headers: this.headers(),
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
        { ...input, abortSignal: signal }
      );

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

export class VertexVideoGenerationModel implements VideoGenerationModel {
  readonly provider = "vertex";
  readonly capabilities = videoGenerationCapabilities;

  constructor(
    readonly modelId: string,
    private readonly baseURL: string,
    private readonly accessToken: string,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly interactions?: VertexInteractionsClient
  ) {}

  private headers() {
    return {
      "content-type": "application/json"
    };
  }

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
    if (this.modelId.startsWith("gemini-omni-")) {
      if (!this.interactions) throw new ConfigurationError("Gemini Omni video requires Vertex Interactions.");
      if (input.count !== undefined && input.count !== 1) throw new UnsupportedFeatureError("Gemini Omni generates one video per interaction.");
      if (input.pollIntervalMs !== undefined) throw new UnsupportedFeatureError("Gemini Omni synchronous generation does not poll; use interactions for asynchronous workflows.");
      if (input.negativePrompt !== undefined) throw new UnsupportedFeatureError("Gemini Omni does not expose negativePrompt; describe the desired video in prompt.");
      if (input.durationSeconds !== undefined && (!Number.isInteger(input.durationSeconds) || input.durationSeconds < 3 || input.durationSeconds > 10)) throw new ConfigurationError("Gemini Omni durationSeconds must be an integer from 3 to 10.");
      if (input.aspectRatio !== undefined && !["16:9", "9:16"].includes(input.aspectRatio)) throw new ConfigurationError("Gemini Omni aspectRatio must be 16:9 or 9:16.");
      if (input.outputStorageUri !== undefined && !/^gs:\/\/[^/\s]+\/[^\s]*$/.test(input.outputStorageUri)) throw new ConfigurationError("Gemini Omni outputStorageUri must be a gs:// bucket path.");
      const options = input.providerOptions ?? {};
      for (const key of Object.keys(options)) if (key !== "resolution") throw new UnsupportedFeatureError(`Gemini Omni video does not expose providerOptions.${key}; use interactions for advanced video workflows.`);
      const resolutions = this.modelId.startsWith("gemini-omni-1.1-") ? ["360p", "720p", "1080p", "4k"] : ["720p"];
      if (options.resolution !== undefined && !resolutions.includes(String(options.resolution))) throw new ConfigurationError("Unsupported Gemini Omni video resolution for this model.");
      const content: Array<Record<string, unknown>> = [{ type: "text", text: input.prompt }];
      if (input.image) {
        if (!input.image.mediaType.startsWith("image/") || (input.image.data === undefined) === (input.image.uri === undefined)) throw new ConfigurationError("Gemini Omni image requires an image MIME type and exactly one data or uri.");
        const part = mediaInputToPart(input.image);
        content.push({ type: "image", mime_type: input.image.mediaType,
          ...(part.inlineData ? { data: part.inlineData.data } : { uri: input.image.uri }) });
      }
      const result = await this.interactions.create({ modelId: this.modelId, input: content,
        responseFormat: [{ type: "video", ...(input.outputStorageUri ? { delivery: "uri", gcs_uri: input.outputStorageUri } : {}),
          ...(input.aspectRatio ? { aspect_ratio: input.aspectRatio } : {}),
          ...(input.durationSeconds !== undefined ? { duration: `${input.durationSeconds}s` } : {}),
          ...(options.resolution ? { resolution: String(options.resolution) } : {}) }],
        generationConfig: { video_config: { task: input.image ? "image_to_video" : "text_to_video" } },
        background: false, store: false, abortSignal: input.abortSignal, timeoutMs: input.timeoutMs ?? 600_000,
        maxRetries: input.maxRetries, retryBackoffMs: input.retryBackoffMs });
      const videos: GeneratedMedia[] = (result.outputs ?? []).filter((output): output is Record<string, unknown> => !!output && typeof output === "object" && "type" in output && output.type === "video").map((output) => ({
        ...(typeof output.data === "string" ? { data: decodeMedia(output.data, "interactions") } : {}),
        ...(typeof output.uri === "string" ? { uri: output.uri } : {}),
        mediaType: typeof output.mime_type === "string" ? output.mime_type : "video/mp4"
      }));
      if (result.status !== "completed" || !videos.length || videos.some((video) => !video.data?.length && !video.uri)) throw new ConfigurationError("Gemini Omni did not return completed video; use interactions for asynchronous workflows.");
      return { videos, rawResponse: sanitizeMediaResponse(result.rawResponse) };
    }
    const timeoutMs = input.timeoutMs ?? 600_000;
    const { signal, cleanup } = withTimeoutSignal({ ...input, timeoutMs });
    const startedAt = Date.now();

    try {
      const json = await fetchJsonWithRetry(
        () =>
          this.fetcher(`${this.baseURL}/publishers/google/models/${encodeVertexPathSegment(this.modelId, "Vertex model ID")}:predictLongRunning`, {
            method: "POST",
            headers: this.headers(),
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
        { ...input, abortSignal: signal }
      );

      let operation = json;
      const operationName = operation.name;
      const pollIntervalMs = input.pollIntervalMs ?? 10_000;

      while (!operation.done) {
        if (Date.now() - startedAt >= timeoutMs) {
          throw new Error(`Vertex video generation timed out after ${timeoutMs}ms.`);
        }
        await sleep(pollIntervalMs, signal);
        const pollResult = await fetchJsonWithRetry(
          () =>
            this.fetcher(`${this.baseURL}/publishers/google/models/${encodeVertexPathSegment(this.modelId, "Vertex model ID")}:fetchPredictOperation`, {
              method: "POST",
              headers: this.headers(),
              signal,
              body: JSON.stringify({
                operationName
              })
            }),
          { ...input, abortSignal: signal }
        );
        operation = pollResult;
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
