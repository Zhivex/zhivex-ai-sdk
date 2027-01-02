import { capabilities, speechCapabilities, transcriptionCapabilities } from "./capabilities.js";
import {
  ProviderHTTPError,
  readBodyWithLimit,
  readErrorBodyWithLimit,
  resolveAudioResponseLimits,
  UnsupportedFeatureError,
  withTimeoutSignal,
  type AudioInput,
  type EmbedInput,
  type EmbeddingModel,
  type EmbedResult,
  type SpeechModel,
  type SpeechResult,
  type TranscriptionModel,
  type TranscriptionResult
} from "@zhivex-ai/core/provider";
import { type AzureAuth, classifyAzureError, sendAzure, parseJson, type AzurePath } from "./http.js";

const toUint8Array = (data: AudioInput["data"]) => {
  if (data instanceof Uint8Array) {
    return data;
  }

  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }

  return Uint8Array.from(Buffer.from(data, "base64"));
};

const setAudioFile = (form: FormData, audio: AudioInput) => {
  const bytes = toUint8Array(audio.data);
  // Node 18 has no global File constructor.
  const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
    type: audio.mediaType
  });
  form.set("file", blob, audio.filename ?? "audio");
};

export const rejectObjectVoice = (voice: unknown) => {
  if (voice !== undefined && typeof voice !== "string") {
    throw new UnsupportedFeatureError('Provider "azure-openai" accepts string voice names only.');
  }
};

export class AzureOpenAIEmbeddingModel implements EmbeddingModel {
  readonly provider = "azure-openai";
  readonly capabilities = capabilities;

  constructor(
    readonly modelId: string,
    private readonly auth: AzureAuth,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly resolveURL: (modelId: string, path: AzurePath) => string
  ) {}

  async embed(input: EmbedInput & { abortSignal?: AbortSignal; timeoutMs?: number; maxRetries?: number; retryBackoffMs?: number }): Promise<EmbedResult> {
    const values = input.values.map((value) => {
      if (typeof value !== "string") {
        throw new UnsupportedFeatureError('Provider "azure-openai" does not support multimodal embedding values.');
      }
      return value;
    });

    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await sendAzure(
        async () =>
          this.fetcher(this.resolveURL(this.modelId, "embeddings"), {
            method: "POST",
            headers: await this.auth.headers({ "content-type": "application/json" }),
            signal,
            body: JSON.stringify({
              model: this.baseURL.endsWith("/openai/v1") ? this.modelId : undefined,
              input: values
            })
          }),
        { ...input, abortSignal: signal },
        this.auth.maxRetries
      );

      const json = await parseJson(response);
      return {
        embeddings: json.data.map((entry: any) => entry.embedding),
        usage: {
          inputTokens: json.usage?.prompt_tokens,
          totalTokens: json.usage?.total_tokens
        },
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }
}

export class AzureOpenAITranscriptionModel implements TranscriptionModel {
  readonly provider = "azure-openai";
  readonly capabilities = transcriptionCapabilities;

  constructor(
    readonly modelId: string,
    private readonly auth: AzureAuth,
    private readonly urlResolver: (modelId: string, path: AzurePath) => string,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly responseLimits: ReturnType<typeof resolveAudioResponseLimits> = resolveAudioResponseLimits()
  ) {}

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
    const { signal, cleanup, abort } = withTimeoutSignal(input);
    const form = new FormData();
    for (const [key, value] of Object.entries(input.providerOptions ?? {})) {
      if (["model", "file", "prompt", "language"].includes(key)) {
        continue;
      }
      form.set(key, typeof value === "string" ? value : JSON.stringify(value));
    }
    setAudioFile(form, input.audio);
    form.set("model", this.modelId);
    if (input.prompt) {
      form.set("prompt", input.prompt);
    }
    if (input.language) {
      form.set("language", input.language);
    }

    try {
      const response = await sendAzure(
        async () =>
          this.fetcher(this.urlResolver(this.modelId, "audio/transcriptions"), {
            method: "POST",
            redirect: "error",
            headers: await this.auth.headers(),
            signal,
            body: form
          }),
        input,
        this.auth.maxRetries
      );

      const json = await parseJson(response, {
        maxBytes: this.responseLimits.transcriptionBytes,
        errorBodyBytes: this.responseLimits.errorBodyBytes,
        endpoint: "audio/transcriptions",
        abort
      });
      return {
        text: json.text ?? "",
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }
}

export class AzureOpenAISpeechModel implements SpeechModel {
  readonly provider = "azure-openai";
  readonly capabilities = speechCapabilities;

  constructor(
    readonly modelId: string,
    private readonly auth: AzureAuth,
    private readonly urlResolver: (modelId: string, path: AzurePath) => string,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly responseLimits: ReturnType<typeof resolveAudioResponseLimits> = resolveAudioResponseLimits()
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
    const { signal, cleanup, abort } = withTimeoutSignal(input);

    try {
      const response = await sendAzure(
        async () =>
          this.fetcher(this.urlResolver(this.modelId, "audio/speech"), {
            method: "POST",
            headers: await this.auth.headers({ "content-type": "application/json" }),
            signal,
            body: JSON.stringify({
              ...input.providerOptions,
              model: this.modelId,
              input: input.input,
              voice: input.voice ?? "alloy"
            })
          }),
        input,
        this.auth.maxRetries
      );

      if (!response.ok) {
        const body = await readErrorBodyWithLimit(response, this.responseLimits.errorBodyBytes);
        throw classifyAzureError(new ProviderHTTPError(`Azure OpenAI request failed with status ${response.status}.`, response.status, {
          responseBody: body
        }));
      }

      return {
        audio: await readBodyWithLimit(response, {
          maxBytes: this.responseLimits.speechBytes,
          provider: "azure-openai",
          endpoint: "audio/speech",
          abort
        }),
        mediaType: response.headers.get("content-type") ?? "audio/mpeg",
        rawResponse: undefined
      };
    } finally {
      cleanup();
    }
  }
}
