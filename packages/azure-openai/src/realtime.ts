import { realtimeCapabilities } from "./capabilities.js";
import {
  CallbackRealtimeSession,
  assertTrustedEndpoint,
  decodeBase64WithLimit,
  openWebSocketConnection,
  UnsupportedFeatureError,
  encodeAudioFrame,
  encodeMediaFrame,
  toToolSet,
  toolResultPayload,
  withTimeoutSignal,
  type JsonValue,
  type RealtimeConnectOptions,
  type RealtimeConnectionFactory,
  type RealtimeModel,
  type RealtimeSessionConfig,
  type RealtimeTokenResult
} from "@zhivex-ai/core/provider";
import { mapTools, mapToolChoice } from "./chat.js";
import { type AzureAuth, sendAzure, parseJson } from "./http.js";
import { rejectObjectVoice } from "./media.js";

const AZURE_OPENAI_REALTIME_AUDIO_MAX_BYTES = 16 * 1024 * 1024;

const mapRealtimeProviderOptions = (providerOptions: Record<string, unknown> | undefined) => {
  if (!providerOptions) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(providerOptions).filter(([key]) => !["headers", "realtime_url", "realtime_query", "expires_after"].includes(key))
  );
};

const mapRealtimeAudioFormat = (mediaType: string | undefined, sampleRateHz: number | undefined) =>
  mediaType || sampleRateHz
    ? {
        ...(mediaType ? { type: mediaType } : {}),
        ...(sampleRateHz ? { rate: sampleRateHz } : {})
      }
    : undefined;

const mapRealtimeSessionConfig = (config: RealtimeSessionConfig, modelId?: string) => {
  rejectObjectVoice(config.voice);
  return {
  type: "realtime",
  model: modelId,
  instructions: config.instructions,
  output_modalities: config.outputAudioMediaType || config.voice ? ["audio"] : ["text"],
  tools: mapTools(toToolSet(config.tools)),
  tool_choice: config.toolChoice ? mapToolChoice(config.toolChoice) : undefined,
  audio: {
    input: {
      format: mapRealtimeAudioFormat(config.inputAudioMediaType, config.inputSampleRateHz),
      turn_detection: config.turnDetection ?? undefined
    },
    output: {
      format: mapRealtimeAudioFormat(config.outputAudioMediaType, config.outputSampleRateHz),
      voice: config.voice
    }
  },
  ...mapRealtimeProviderOptions(config.providerOptions)
  };
};

const azureOpenAIRealtimeURL = (endpoint: string, modelId: string, apiVersion: string | undefined, override?: string) => {
  if (override) {
    return override;
  }

  const url = new URL(endpoint);
  url.protocol = url.protocol === "https:" ? "wss:" : url.protocol === "http:" ? "ws:" : url.protocol;
  if (apiVersion) {
    url.pathname = "/openai/realtime";
    url.searchParams.set("api-version", apiVersion);
    url.searchParams.set("deployment", modelId);
  } else {
    url.pathname = "/openai/v1/realtime";
    url.searchParams.set("model", modelId);
  }
  return url.toString();
};

const parseAzureRealtimeEvent = (payload: Record<string, unknown>) => {
  const type = String(payload.type ?? "");
  if (type === "session.created" || type === "session.updated") {
    return [];
  }
  if (type === "response.text.delta" || type === "response.output_text.delta") {
    return [
      {
        type: "realtime-text-delta" as const,
        textDelta: String(payload.delta ?? ""),
        itemId: typeof payload.item_id === "string" ? payload.item_id : undefined,
        responseId: typeof payload.response_id === "string" ? payload.response_id : undefined,
        role: "assistant" as const,
        providerMetadata: payload as Record<string, JsonValue>
      }
    ];
  }
  if (type === "response.audio.delta" || type === "response.output_audio.delta") {
    return [
      {
        type: "realtime-audio-output" as const,
        audio: decodeBase64WithLimit(String(payload.delta ?? ""), {
          maxBytes: AZURE_OPENAI_REALTIME_AUDIO_MAX_BYTES,
          provider: "azure-openai",
          endpoint: "realtime"
        }),
        mediaType: typeof payload.media_type === "string" ? payload.media_type : "audio/pcm",
        sampleRateHz: typeof payload.sample_rate_hz === "number" ? payload.sample_rate_hz : undefined,
        channels: typeof payload.channels === "number" ? payload.channels : undefined,
        itemId: typeof payload.item_id === "string" ? payload.item_id : undefined,
        responseId: typeof payload.response_id === "string" ? payload.response_id : undefined,
        providerMetadata: payload as Record<string, JsonValue>
      }
    ];
  }
  if (type === "conversation.item.input_audio_transcription.completed" || type === "input_audio_buffer.transcription.completed") {
    return [
      {
        type: "realtime-transcript" as const,
        text: String(payload.transcript ?? ""),
        role: "user" as const,
        isFinal: true,
        itemId: typeof payload.item_id === "string" ? payload.item_id : undefined,
        providerMetadata: payload as Record<string, JsonValue>
      }
    ];
  }
  if (type === "response.audio_transcript.delta" || type === "response.audio_transcription.delta" || type === "response.output_audio_transcript.delta") {
    return [
      {
        type: "realtime-transcript" as const,
        text: String(payload.delta ?? ""),
        role: "assistant" as const,
        isFinal: false,
        itemId: typeof payload.item_id === "string" ? payload.item_id : undefined,
        responseId: typeof payload.response_id === "string" ? payload.response_id : undefined,
        providerMetadata: payload as Record<string, JsonValue>
      }
    ];
  }
  if (type === "response.audio_transcript.done" || type === "response.audio_transcription.done" || type === "response.output_audio_transcript.done") {
    return [
      {
        type: "realtime-transcript" as const,
        text: String(payload.transcript ?? ""),
        role: "assistant" as const,
        isFinal: true,
        itemId: typeof payload.item_id === "string" ? payload.item_id : undefined,
        responseId: typeof payload.response_id === "string" ? payload.response_id : undefined,
        providerMetadata: payload as Record<string, JsonValue>
      }
    ];
  }
  if (type === "response.function_call_arguments.done" || type === "response.output_item.done") {
    const item = payload.item && typeof payload.item === "object" ? (payload.item as Record<string, unknown>) : undefined;
    const name = typeof payload.name === "string" ? payload.name : typeof item?.name === "string" ? item.name : undefined;
    const callId = typeof payload.call_id === "string" ? payload.call_id : typeof item?.call_id === "string" ? item.call_id : undefined;
    const rawArgs = typeof payload.arguments === "string" ? payload.arguments : typeof item?.arguments === "string" ? item.arguments : "{}";
    if (!name || !callId) {
      return [];
    }
    return [
      {
        type: "realtime-tool-call" as const,
        toolCall: {
          id: callId,
          name,
          input: JSON.parse(rawArgs || "{}") as JsonValue
        }
      }
    ];
  }
  if (type === "response.done") {
    return [
      {
        type: "realtime-response-complete" as const,
        reason: typeof payload.status === "string" ? payload.status : undefined,
        providerMetadata: payload as Record<string, JsonValue>
      }
    ];
  }
  if (type === "error") {
    return [
      {
        type: "realtime-error" as const,
        message: typeof payload.message === "string" ? payload.message : "Realtime API error.",
        providerMetadata: payload as Record<string, JsonValue>
      }
    ];
  }
  return [];
};

export class AzureOpenAIRealtimeModel implements RealtimeModel {
  readonly provider = "azure-openai";
  readonly capabilities = realtimeCapabilities;

  constructor(
    readonly modelId: string,
    private readonly auth: AzureAuth,
    private readonly endpoint: string,
    private readonly apiVersion: string | undefined,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly connectionFactory?: RealtimeConnectionFactory,
    private readonly realtimeURL?: string,
    private readonly browserTokenURL?: string,
    private readonly allowUnsafeEndpoints = false
  ) {}

  async connect(config: RealtimeSessionConfig = {}, options?: RealtimeConnectOptions) {
    rejectObjectVoice(config.voice);
    const providerOptions = (config.providerOptions ?? {}) as Record<string, unknown>;
    const url = assertTrustedEndpoint(
      azureOpenAIRealtimeURL(
        this.endpoint,
        this.modelId,
        this.apiVersion,
        this.realtimeURL ?? (typeof providerOptions.realtime_url === "string" ? providerOptions.realtime_url : undefined)
      ),
      {
        label: "Azure OpenAI realtime endpoint",
        protocols: ["wss"],
        allowedHosts: [new URL(this.realtimeURL ?? this.endpoint).hostname],
        allowUnsafe: this.allowUnsafeEndpoints
      }
    );
    const connection = await (this.connectionFactory ?? openWebSocketConnection)(
      url.toString(),
      await this.auth.headers(),
      options
    );

    const session = new CallbackRealtimeSession({
      provider: this.provider,
      modelId: this.modelId,
      capabilities: this.capabilities,
      config: {
        autoResponse: true,
        ...config
      },
      connection,
      callbacks: {
        parseEvent: parseAzureRealtimeEvent,
        buildAudioPayloads: (frame, sessionConfig) => {
          const payloads: Array<Record<string, unknown>> = [{ type: "input_audio_buffer.append", audio: encodeAudioFrame(frame) }];
          if (frame.isFinal) {
            payloads.push({ type: "input_audio_buffer.commit" });
            if (sessionConfig.autoResponse ?? true) {
              payloads.push({ type: "response.create" });
            }
          }
          return payloads;
        },
        buildMediaPayloads: (frame) => {
          if (!frame.mediaType.startsWith("image/")) {
            throw new UnsupportedFeatureError(
              `Provider "azure-openai" only supports realtime image media input, but received "${frame.mediaType}".`
            );
          }
          return [
            {
              type: "conversation.item.create",
              item: {
                type: "message",
                role: "user",
                content: [
                  {
                    type: "input_image",
                    image_url: `data:${frame.mediaType};base64,${encodeMediaFrame(frame)}`
                  }
                ]
              }
            }
          ];
        },
        buildTextPayloads: (text, sessionConfig) => {
          const payloads: Array<Record<string, unknown>> = [
            {
              type: "conversation.item.create",
              item: {
                type: "message",
                role: "user",
                content: [{ type: "input_text", text }]
              }
            }
          ];
          if (sessionConfig.autoResponse ?? true) {
            payloads.push({ type: "response.create" });
          }
          return payloads;
        },
        buildToolResultPayloads: (result, sessionConfig) => {
          const payloads: Array<Record<string, unknown>> = [
            {
              type: "conversation.item.create",
              item: {
                type: "function_call_output",
                call_id: result.toolCallId,
                output: JSON.stringify(toolResultPayload(result))
              }
            }
          ];
          if (sessionConfig.autoResponse ?? true) {
            payloads.push({ type: "response.create" });
          }
          return payloads;
        },
        buildUpdatePayloads: (sessionConfig) => [{ type: "session.update", session: mapRealtimeSessionConfig(sessionConfig, this.modelId) }],
        buildInitialPayloads: (sessionConfig) => [{ type: "session.update", session: mapRealtimeSessionConfig(sessionConfig, this.modelId) }]
      }
    });
    await session.initialize();
    return session;
  }

  async createBrowserToken(config: RealtimeSessionConfig = {}, options?: RealtimeConnectOptions): Promise<RealtimeTokenResult> {
    const providerOptions = { ...((config.providerOptions ?? {}) as Record<string, unknown>) };
    const expiresAfter = providerOptions.expires_after;
    delete providerOptions.expires_after;

    const url = this.browserTokenURL ?? `${this.endpoint}/openai/v1/realtime/client_secrets`;
    const { signal, cleanup } = withTimeoutSignal({
      abortSignal: options?.signal,
      timeoutMs: options?.timeoutMs
    });
    try {
      const response = await sendAzure(
        async () =>
          this.fetcher(url, {
            method: "POST",
            redirect: "error",
            headers: await this.auth.headers({ "content-type": "application/json" }),
            body: JSON.stringify({
              ...(expiresAfter ? { expires_after: expiresAfter } : {}),
              session: mapRealtimeSessionConfig(
                {
                  ...config,
                  providerOptions
                },
                this.modelId
              )
            }),
            signal
          }),
        { abortSignal: signal, timeoutMs: options?.timeoutMs },
        this.auth.maxRetries
      );
      const payload = await parseJson(response);
    const secret = payload.client_secret;
    const value =
      secret && typeof secret === "object" && typeof secret.value === "string"
        ? secret.value
        : typeof payload.token === "string"
          ? payload.token
          : typeof payload.value === "string"
            ? payload.value
            : "";
    const expiresAtMs =
      secret && typeof secret === "object" && typeof secret.expires_at_ms === "number"
        ? secret.expires_at_ms
        : typeof payload.expires_at_ms === "number"
          ? payload.expires_at_ms
          : typeof payload.expires_at === "number"
            ? payload.expires_at * 1000
            : undefined;
      return {
        value,
        expiresAtMs,
        rawResponse: payload
      };
    } finally {
      cleanup();
    }
  }
}
