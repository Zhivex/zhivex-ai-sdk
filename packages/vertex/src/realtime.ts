import { mapTools } from "./generate-content.js";
import { normalizeVertexTranscriptionConfig } from "./transcription.js";
import {
  isGeminiLiveTranslateModel,
  isVertexLiveTranscribeModel,
  realtimeCapabilities
} from "./capabilities.js";
import {
  CallbackRealtimeSession,
  ConfigurationError,
  UnsupportedFeatureError,
  assertTrustedEndpoint,
  encodeAudioFrame,
  encodeMediaFrame,
  openWebSocketConnection,
  toToolSet,
  toolResultPayload,
  unsupportedBrowserToken,
  withTimeoutSignal,
  type JsonValue,
  type ModelCapabilities,
  type RealtimeConnectOptions,
  type RealtimeConnectionFactory,
  type RealtimeEvent,
  type RealtimeModel,
  type RealtimeSessionConfig
} from "@zhivex-ai/core/provider";
import { type VertexAuth, awaitVertexToken } from "./auth.js";
import { vertexApiHost } from "./http.js";
import { sanitizeMediaResponse, decodeMedia, rejectObjectVoice } from "./media-utils.js";

const mapRealtimeProviderOptions = (providerOptions: Record<string, unknown> | undefined) =>
  providerOptions
    ? Object.fromEntries(
        Object.entries(providerOptions).filter(([key]) => !["headers", "realtime_url", "translationConfig"].includes(key))
      )
    : {};

const vertexRealtimeURL = (
  location: string,
  apiVersion: string,
  providerOptions?: Record<string, unknown>,
  override?: string
) => {
  const candidate = override ?? (typeof providerOptions?.realtime_url === "string" ? providerOptions.realtime_url : undefined);
  const host = vertexApiHost(location);
  return candidate || `wss://${host}/ws/google.cloud.aiplatform.${apiVersion}.LlmBidiService/BidiGenerateContent`;
};

const vertexRealtimeHeaders = (accessToken: string, providerOptions?: Record<string, unknown>) => ({
  ...(typeof providerOptions?.headers === "object" && providerOptions.headers && !Array.isArray(providerOptions.headers)
    ? Object.fromEntries(
        Object.entries(providerOptions.headers as Record<string, unknown>)
          .filter(([key]) => !["authorization", "content-length", "host", "connection", "transfer-encoding"].includes(key.toLowerCase()))
          .map(([key, value]) => [key, String(value)])
      )
    : {}),
  authorization: `Bearer ${accessToken}`
});

const mapRealtimeTranscriptionConfig = (value: boolean | Record<string, unknown> | undefined) => {
  if (value === true) {
    return {};
  }
  return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
};

const mapRealtimeThinkingConfig = (config: RealtimeSessionConfig) => {
  if (!config.reasoning) {
    return undefined;
  }

  const thinkingConfig = {
    ...(config.reasoning.effort ? { thinkingLevel: config.reasoning.effort } : {}),
    ...(config.reasoning.budgetTokens !== undefined ? { thinkingBudget: config.reasoning.budgetTokens } : {}),
    ...(config.reasoning.includeThoughts !== undefined ? { includeThoughts: config.reasoning.includeThoughts } : {})
  };
  return Object.keys(thinkingConfig).length ? thinkingConfig : undefined;
};

const mapRealtimeTranslationConfig = (config: RealtimeSessionConfig) => {
  const providerTranslationConfig =
    config.providerOptions &&
    typeof config.providerOptions.translationConfig === "object" &&
    config.providerOptions.translationConfig &&
    !Array.isArray(config.providerOptions.translationConfig)
      ? (config.providerOptions.translationConfig as Record<string, unknown>)
      : {};

  const translationConfig = {
    ...providerTranslationConfig,
    ...(config.translation?.targetLanguage ? { targetLanguageCode: config.translation.targetLanguage } : {})
  };

  return Object.keys(translationConfig).length ? translationConfig : undefined;
};

const assertVertexRealtimeTranslateConfig = (config: RealtimeSessionConfig, modelId: string) => {
  if (!isGeminiLiveTranslateModel(modelId)) {
    return;
  }

  if (config.mode && config.mode !== "translation") {
    throw new UnsupportedFeatureError(
      'Model "vertex/gemini-3.5-live-translate-preview" only supports realtime translation mode.'
    );
  }

  if (!config.translation?.targetLanguage) {
    throw new UnsupportedFeatureError(
      'Model "vertex/gemini-3.5-live-translate-preview" requires "translation.targetLanguage".'
    );
  }

  if (config.translation.sourceLanguage !== undefined) {
    throw new UnsupportedFeatureError("Vertex Live Translate detects the source language automatically; translation.sourceLanguage is not supported.");
  }

  const tools = toToolSet(config.tools);
  if (tools && Object.keys(tools).length > 0) {
    throw new UnsupportedFeatureError(
      'Model "vertex/gemini-3.5-live-translate-preview" does not support realtime tools.'
    );
  }

  if (config.reasoning) {
    throw new UnsupportedFeatureError(
      'Model "vertex/gemini-3.5-live-translate-preview" does not support realtime reasoning.'
    );
  }

  if (config.instructions || config.translation?.instructions) {
    throw new UnsupportedFeatureError(
      'Model "vertex/gemini-3.5-live-translate-preview" does not support realtime system instructions.'
    );
  }
};

const liveTranscriptionConfig = (config: RealtimeSessionConfig) => {
  if (config.inputAudioTranscription === false) throw new UnsupportedFeatureError("Live Transcribe cannot disable input transcription.");
  const value = normalizeVertexTranscriptionConfig(config.inputAudioTranscription === true ? {} : config.inputAudioTranscription, config.inputTranscription?.language);
  if (value.wordTimestamp || value.diarization) throw new UnsupportedFeatureError("Live Transcribe does not support word timestamps or diarization.");
  return value;
};

const assertVertexRealtimeConfig = (config: RealtimeSessionConfig, modelId: string) => {
  rejectObjectVoice(config.voice);
  assertVertexRealtimeTranslateConfig(config, modelId);
  if (isVertexLiveTranscribeModel(modelId)) {
    if (config.mode !== undefined && config.mode !== "transcription") throw new UnsupportedFeatureError("Live Transcribe requires transcription mode.");
    for (const key of ["instructions", "voice", "reasoning", "translation", "mediaResolution", "affectiveDialog", "proactiveAudio", "outputAudioMediaType", "outputSampleRateHz", "turnDetection", "noiseReduction", "autoResponse"] as const) {
      if (config[key] !== undefined) throw new UnsupportedFeatureError(`Live Transcribe does not support ${key}.`);
    }
    if (config.outputAudioTranscription) throw new UnsupportedFeatureError("Live Transcribe does not produce output audio transcription.");
    if (Object.keys(toToolSet(config.tools) ?? {}).length) throw new UnsupportedFeatureError("Live Transcribe does not support tools.");
    if (config.toolChoice !== undefined && config.toolChoice !== "none") throw new UnsupportedFeatureError("Live Transcribe does not support tool selection.");
    if (config.inputTranscription && Object.keys(config.inputTranscription).some(key => key !== "language")) throw new UnsupportedFeatureError("Live Transcribe inputTranscription accepts only language; use inputAudioTranscription for native options.");
    for (const key of ["model", "generationConfig", "generation_config", "inputAudioTranscription", "input_audio_transcription", "systemInstruction", "system_instruction", "tools", "translationConfig", "outputAudioTranscription"]) {
      if (config.providerOptions?.[key] !== undefined) throw new ConfigurationError(`Live Transcribe does not accept providerOptions.${key}.`);
    }
    liveTranscriptionConfig(config);
  }
  if (config.toolChoice !== undefined && !["auto", "none"].includes(String(config.toolChoice))) {
    throw new UnsupportedFeatureError(
      "Vertex Live supports automatic tool selection or tool disabling, but not required or named tool choice."
    );
  }
};

const vertexRealtimeSetup = (config: RealtimeSessionConfig, modelResource: string) => isVertexLiveTranscribeModel(modelResource.split("/").at(-1)!) ? {
  setup: {
    ...mapRealtimeProviderOptions(config.providerOptions),
    model: modelResource,
    generationConfig: { responseModalities: ["TEXT"] },
    inputAudioTranscription: liveTranscriptionConfig(config)
  }
} : ({
  setup: {
    model: modelResource,
    generationConfig: {
      ...(config.voice
        ? {
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: config.voice
                }
              }
            }
          }
        : {}),
      responseModalities: isGeminiLiveTranslateModel(modelResource.split("/").at(-1)!) && config.outputAudioTranscription
        ? ["AUDIO", "TEXT"] : ["AUDIO"],
      ...(mapRealtimeTranslationConfig(config) ? { translationConfig: mapRealtimeTranslationConfig(config) } : {}),
      ...(mapRealtimeThinkingConfig(config) ? { thinkingConfig: mapRealtimeThinkingConfig(config) } : {})
    },
    ...(mapRealtimeTranscriptionConfig(config.inputAudioTranscription ?? (config.inputTranscription ? true : undefined))
      ? {
          inputAudioTranscription: mapRealtimeTranscriptionConfig(
            config.inputAudioTranscription ?? (config.inputTranscription ? true : undefined)
          )
        }
      : {}),
    ...(mapRealtimeTranscriptionConfig(config.outputAudioTranscription)
      ? { outputAudioTranscription: mapRealtimeTranscriptionConfig(config.outputAudioTranscription) }
      : {}),
    ...(config.mediaResolution ? { mediaResolution: config.mediaResolution } : {}),
    ...(config.affectiveDialog !== undefined ? { enableAffectiveDialog: config.affectiveDialog } : {}),
    ...(config.proactiveAudio !== undefined ? { proactivity: { proactiveAudio: config.proactiveAudio } } : {}),
    ...(config.instructions
      ? {
          systemInstruction: {
            parts: [{ text: config.instructions }]
          }
        }
      : {}),
    ...(config.toolChoice !== "none" && mapTools(toToolSet(config.tools))
      ? { tools: mapTools(toToolSet(config.tools)) }
      : {}),
    ...mapRealtimeProviderOptions(config.providerOptions as Record<string, unknown> | undefined)
  }
});

const vertexRealtimeTimeLeftMs = (goAway: Record<string, unknown>): number | undefined => {
  const milliseconds = goAway.timeLeftMs ?? goAway.time_left_ms;
  if (typeof milliseconds === "number" && Number.isFinite(milliseconds) && milliseconds >= 0) return milliseconds;
  const duration = goAway.timeLeft ?? goAway.time_left;
  if (typeof duration !== "string" || !/^\d+(?:\.\d{1,9})?s$/.test(duration)) return undefined;
  const value = Number(duration.slice(0, -1)) * 1000;
  return Number.isFinite(value) && value <= Number.MAX_SAFE_INTEGER ? value : undefined;
};

const parseVertexRealtimeEvent = (payload: Record<string, unknown>, transcriptionOnly = false) => {
  if ("setupComplete" in payload) {
    return [];
  }
  const providerMetadata = sanitizeMediaResponse(payload) as Record<string, JsonValue>;

  const cancellation = payload.toolCallCancellation ?? payload.tool_call_cancellation;
  if (cancellation !== undefined) {
    const ids = cancellation && typeof cancellation === "object" ? (cancellation as Record<string, unknown>).ids : undefined;
    if (!Array.isArray(ids) || ids.some(id => typeof id !== "string" || !id)) {
      throw new ConfigurationError("Vertex Live returned invalid tool cancellation IDs.");
    }
    return [{ type: "realtime-tool-call-cancellation" as const, toolCallIds: [...new Set(ids as string[])] }];
  }

  const liveToolCall = payload.toolCall ?? payload.tool_call;
  if (liveToolCall && typeof liveToolCall === "object") {
    const calls = (liveToolCall as Record<string, unknown>).functionCalls ?? (liveToolCall as Record<string, unknown>).function_calls;
    if (!Array.isArray(calls)) throw new ConfigurationError("Vertex Live returned an invalid function calls array.");
    const ids = new Set<string>();
    return calls.map((call): RealtimeEvent => {
      if (!call || typeof call.id !== "string" || !call.id || typeof call.name !== "string" || !call.name
        || ids.has(call.id) || (call.args !== undefined && (!call.args || typeof call.args !== "object" || Array.isArray(call.args)))) {
        throw new ConfigurationError("Vertex Live returned an invalid or duplicate function call.");
      }
      ids.add(call.id);
      return { type: "realtime-tool-call", toolCall: { id: call.id, name: call.name, input: (call.args ?? {}) as JsonValue } };
    });
  }

  const serverContent =
    typeof payload.serverContent === "object" && payload.serverContent
      ? (payload.serverContent as Record<string, unknown>)
      : typeof payload.server_content === "object" && payload.server_content
        ? (payload.server_content as Record<string, unknown>)
        : undefined;
  if (serverContent) {
    const modelTurn =
      typeof serverContent.modelTurn === "object" && serverContent.modelTurn
        ? (serverContent.modelTurn as Record<string, unknown>)
        : typeof serverContent.model_turn === "object" && serverContent.model_turn
          ? (serverContent.model_turn as Record<string, unknown>)
          : {};
    const parts = Array.isArray(modelTurn.parts) ? modelTurn.parts : [];
    const events = [];

    for (const part of parts) {
      if (!part || typeof part !== "object") {
        continue;
      }
      const typedPart = part as Record<string, unknown>;
      if (typedPart.thought === true && typeof typedPart.text === "string") {
        events.push({ type: "realtime-provider-data" as const, provider: "vertex", data: { thought: typedPart.text } as JsonValue });
      } else if (typeof typedPart.text === "string" && typedPart.text) {
        events.push({
          type: "realtime-text-delta" as const,
          textDelta: typedPart.text,
          providerMetadata
        });
      }
      const inline =
        typeof typedPart.inlineData === "object" && typedPart.inlineData
          ? (typedPart.inlineData as Record<string, unknown>)
          : typeof typedPart.inline_data === "object" && typedPart.inline_data
            ? (typedPart.inline_data as Record<string, unknown>)
            : undefined;
      if (inline && typeof inline.data === "string" && inline.data && typedPart.thought !== true) {
        events.push({
          type: "realtime-audio-output" as const,
          audio: decodeMedia(inline.data, "realtime"),
          mediaType: typeof inline.mimeType === "string" ? inline.mimeType : typeof inline.mime_type === "string" ? inline.mime_type : "audio/pcm",
          providerMetadata
        });
      }
      if (typedPart.functionCall && typeof typedPart.functionCall === "object") {
        const call = typedPart.functionCall as Record<string, unknown>;
        events.push({
          type: "realtime-tool-call" as const,
          toolCall: {
            id: typeof call.id === "string" ? call.id : `${String(call.name ?? "")}-0`,
            name: String(call.name ?? ""),
            input: (call.args ?? {}) as JsonValue
          }
        });
      }
    }

    const interim = serverContent.interimInputTranscription ?? serverContent.interim_input_transcription;
    if (transcriptionOnly && interim && typeof interim === "object") {
      // Interim hypotheses can replace earlier words; they are not text deltas.
      events.push({ type: "realtime-provider-data" as const, provider: "vertex", data: { type: "vertex_transcription_interim", transcription: sanitizeMediaResponse(interim) as JsonValue } });
    }
    const inputTranscription =
      typeof serverContent.inputTranscription === "object" && serverContent.inputTranscription
        ? (serverContent.inputTranscription as Record<string, unknown>)
        : typeof serverContent.input_transcription === "object" && serverContent.input_transcription
          ? (serverContent.input_transcription as Record<string, unknown>)
          : undefined;
    if (inputTranscription && typeof inputTranscription.text === "string" && inputTranscription.text) {
      events.push({
        type: "realtime-transcript" as const,
        text: inputTranscription.text,
        role: "user" as const,
        isFinal: transcriptionOnly || Boolean(inputTranscription.finished ?? serverContent.turnComplete ?? serverContent.turn_complete),
        providerMetadata
      });
    }

    const outputTranscription =
      typeof serverContent.outputTranscription === "object" && serverContent.outputTranscription
        ? (serverContent.outputTranscription as Record<string, unknown>)
        : typeof serverContent.output_transcription === "object" && serverContent.output_transcription
          ? (serverContent.output_transcription as Record<string, unknown>)
          : undefined;
    if (outputTranscription && typeof outputTranscription.text === "string") {
      events.push({
        type: "realtime-transcript" as const,
        text: outputTranscription.text,
        role: "assistant" as const,
        isFinal: Boolean(outputTranscription.finished ?? serverContent.turnComplete ?? serverContent.turn_complete),
        providerMetadata
      });
    }

    if (serverContent.interrupted === true) {
      events.push({
        type: "realtime-response-complete" as const,
        reason: "interrupted",
        providerMetadata
      });
    }
    if (serverContent.generationComplete || serverContent.generation_complete) {
      events.push({
        type: "realtime-response-complete" as const,
        reason: "generation-complete",
        providerMetadata
      });
    }
    if (serverContent.turnComplete || serverContent.turn_complete) {
      events.push({
        type: "realtime-response-complete" as const,
        reason: "turn-complete",
        providerMetadata
      });
    }

    return events;
  }

  const sessionResumption =
    typeof payload.sessionResumptionUpdate === "object" && payload.sessionResumptionUpdate
      ? (payload.sessionResumptionUpdate as Record<string, unknown>)
      : typeof payload.session_resumption_update === "object" && payload.session_resumption_update
        ? (payload.session_resumption_update as Record<string, unknown>)
        : undefined;
  if (sessionResumption) {
    return [
      {
        type: "realtime-session-resumption" as const,
        handle:
          typeof sessionResumption.newHandle === "string"
            ? sessionResumption.newHandle
            : typeof sessionResumption.new_handle === "string"
              ? sessionResumption.new_handle
              : undefined,
        resumable: typeof sessionResumption.resumable === "boolean" ? sessionResumption.resumable : undefined,
        providerMetadata
      }
    ];
  }

  const goAway =
    typeof payload.goAway === "object" && payload.goAway
      ? (payload.goAway as Record<string, unknown>)
      : typeof payload.go_away === "object" && payload.go_away
        ? (payload.go_away as Record<string, unknown>)
        : undefined;
  if (goAway) {
    return [
      {
        type: "realtime-go-away" as const,
        timeLeftMs: vertexRealtimeTimeLeftMs(goAway),
        providerMetadata
      }
    ];
  }

  if (payload.error && typeof payload.error === "object") {
    return [
      {
        type: "realtime-end" as const,
        reason: "error",
        providerMetadata
      }
    ];
  }

  return [];
};

const createVertexRealtimeEventParser = (transcriptionOnly = false) => {
  let outputTranscript = "";

  return (payload: Record<string, unknown>): RealtimeEvent[] => {
    const events: RealtimeEvent[] = [];
    for (const event of parseVertexRealtimeEvent(payload, transcriptionOnly)) {
      if (event.type === "realtime-response-complete" && event.reason === "interrupted") {
        outputTranscript = "";
      }
      if (event.type === "realtime-transcript" && event.role === "assistant") {
        if (event.isFinal) {
          const completeText = event.text.startsWith(outputTranscript)
            ? event.text
            : `${outputTranscript}${event.text}`;
          outputTranscript = "";
          events.push({ ...event, text: completeText });
        } else {
          outputTranscript += event.text;
          events.push(event);
        }
        continue;
      }
      if (
        event.type === "realtime-response-complete" &&
        event.reason === "turn-complete" &&
        outputTranscript
      ) {
        events.push({
          type: "realtime-transcript",
          text: outputTranscript,
          role: "assistant",
          isFinal: true,
          providerMetadata: event.providerMetadata
        });
        outputTranscript = "";
      }
      events.push(event);
    }
    return events;
  };
};

export class VertexRealtimeModel implements RealtimeModel {
  readonly provider = "vertex";
  readonly capabilities: ModelCapabilities;

  constructor(
    readonly modelId: string,
    private readonly auth: VertexAuth,
    private readonly location: string,
    private readonly apiVersion: string,
    private readonly connectionFactory?: RealtimeConnectionFactory,
    private readonly realtimeURL?: string,
    private readonly allowUnsafeEndpoints = false,
    private readonly projectResource?: string
  ) {
    this.capabilities = realtimeCapabilities(modelId);
  }

  async connect(config: RealtimeSessionConfig = {}, options?: RealtimeConnectOptions) {
    assertVertexRealtimeConfig(config, this.modelId);

    if (this.auth.type === "api-key") {
      throw new UnsupportedFeatureError('Provider "vertex" realtime sessions require accessToken or getAccessToken auth.');
    }

    if (!this.projectResource) throw new ConfigurationError("Vertex Live requires a project ID or project-scoped baseURL.");
    const modelResource = `${this.projectResource}/publishers/google/models/${this.modelId}`;
    const started = performance.now();
    const authDeadline = withTimeoutSignal({ timeoutMs: options?.timeoutMs, abortSignal: options?.signal });
    let accessToken: string;
    try { accessToken = await awaitVertexToken(this.auth.getAccessToken, authDeadline.signal); }
    finally { authDeadline.cleanup(); }
    const remainingTimeout = options?.timeoutMs === undefined ? undefined : Math.floor(options.timeoutMs - (performance.now() - started));
    if (remainingTimeout !== undefined && remainingTimeout <= 0) throw new DOMException("The operation timed out.", "TimeoutError");
    options?.signal?.throwIfAborted();

    const providerOptions = (config.providerOptions ?? {}) as Record<string, unknown>;
    const expectedRealtimeURL = vertexRealtimeURL(this.location, this.apiVersion, undefined, this.realtimeURL);
    const realtimeEndpoint = assertTrustedEndpoint(
      vertexRealtimeURL(this.location, this.apiVersion, providerOptions, this.realtimeURL),
      {
        label: "Vertex realtime endpoint",
        protocols: ["wss"],
        allowedHosts: [new URL(expectedRealtimeURL).hostname],
        allowUnsafe: this.allowUnsafeEndpoints
      }
    ).toString();
    const connection = await (this.connectionFactory ?? openWebSocketConnection)(
      realtimeEndpoint,
      vertexRealtimeHeaders(accessToken, providerOptions),
      { ...options, timeoutMs: remainingTimeout }
    );
    let inputMuted = false;
    const session = new CallbackRealtimeSession({
      provider: this.provider,
      modelId: this.modelId,
      capabilities: this.capabilities,
      config,
      connection,
      initializationTimeoutMs: options?.timeoutMs,
      callbacks: {
        parseEvent: createVertexRealtimeEventParser(isVertexLiveTranscribeModel(this.modelId)),
        isReadyPayload: (payload) => "setupComplete" in payload || "setup_complete" in payload,
        buildAudioPayloads: (frame) => inputMuted ? [] : [
          {
            realtimeInput: {
              audio: {
                mimeType: frame.mediaType,
                data: encodeAudioFrame(frame)
              }
            }
          }
        ],
        buildMediaPayloads: (frame) => {
          if (isGeminiLiveTranslateModel(this.modelId) || isVertexLiveTranscribeModel(this.modelId)) {
            throw new UnsupportedFeatureError(
              `Model "vertex/${this.modelId}" only supports audio input.`
            );
          }

          return [
            {
              realtimeInput: {
                mediaChunks: [{
                  mimeType: frame.mediaType,
                  data: encodeMediaFrame(frame)
                }]
              }
            }
          ];
        },
        buildTextPayloads: (text) => {
          if (isGeminiLiveTranslateModel(this.modelId) || isVertexLiveTranscribeModel(this.modelId)) {
            throw new UnsupportedFeatureError(
              `Model "vertex/${this.modelId}" only supports audio input.`
            );
          }

          return [
            {
              clientContent: {
                turns: [
                  {
                    role: "user",
                    parts: [{ text }]
                  }
                ],
                turnComplete: true
              }
            }
          ];
        },
        buildInputMutePayloads: (muted) => {
          if (!isVertexLiveTranscribeModel(this.modelId) && !isGeminiLiveTranslateModel(this.modelId)) throw new UnsupportedFeatureError("Vertex input muting is only exposed for Live Transcribe and Live Translate.");
          if (inputMuted === muted) return [];
          inputMuted = muted;
          return muted ? [{ realtimeInput: { audioStreamEnd: true } }] : [];
        },
        buildToolResultPayloads: (result) => {
          if (isVertexLiveTranscribeModel(this.modelId)) throw new UnsupportedFeatureError("Live Transcribe does not support tool results.");
          return [
          {
            toolResponse: {
              functionResponses: [
                {
                  id: result.toolCallId,
                  name: result.toolName,
                  response: toolResultPayload(result)
                }
              ]
            }
          }
          ];
        },
        buildInterruptPayloads: (sessionConfig) => {
          if (isGeminiLiveTranslateModel(this.modelId) || isVertexLiveTranscribeModel(this.modelId)) {
            throw new UnsupportedFeatureError("This Vertex Live model does not support client-content interruption.");
          }
          const inputConfig = sessionConfig.providerOptions?.realtimeInputConfig as { automaticActivityDetection?: { disabled?: boolean } } | undefined;
          if (inputConfig?.automaticActivityDetection?.disabled !== true) {
            throw new UnsupportedFeatureError("Vertex explicit interruption requires providerOptions.realtimeInputConfig.automaticActivityDetection.disabled=true; automatic VAD interrupts on user speech.");
          }
          return [{ realtimeInput: { activityStart: {} } }, { realtimeInput: { activityEnd: {} } }];
        },
        buildUpdatePayloads: (sessionConfig, previousConfig) => {
          assertVertexRealtimeConfig(sessionConfig, this.modelId);
          for (const key of new Set([...Object.keys(previousConfig), ...Object.keys(sessionConfig)])) {
            if (key !== "instructions" && !Object.is(previousConfig[key as keyof RealtimeSessionConfig], sessionConfig[key as keyof RealtimeSessionConfig])) {
              throw new UnsupportedFeatureError(`Vertex Live cannot update "${key}" after connection; reconnect with the new configuration.`);
            }
          }
          if (sessionConfig.instructions === previousConfig.instructions) return [];
          if (typeof sessionConfig.instructions !== "string" || !sessionConfig.instructions.trim()) {
            throw new UnsupportedFeatureError("Vertex Live requires non-empty replacement instructions; reconnect to remove instructions.");
          }
          return [{ clientContent: { turns: [{ role: "system", parts: [{ text: sessionConfig.instructions }] }], turnComplete: false } }];
        },
        buildInitialPayloads: (sessionConfig) => {
          assertVertexRealtimeConfig(sessionConfig, this.modelId);
          return [vertexRealtimeSetup(sessionConfig, modelResource)];
        }
      }
    });
    await session.initialize();
    return session;
  }

  async createBrowserToken() {
    return unsupportedBrowserToken();
  }
}
