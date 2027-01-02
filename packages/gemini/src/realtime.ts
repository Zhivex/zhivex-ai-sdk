import { duplexCallbacks, duplexId } from "./duplex.js";
import {
  isGeminiLiveTranslateModel,
  isGeminiLiveTranscribeModel,
  realtimeCapabilities
} from "./capabilities.js";
import {
  CallbackRealtimeSession,
  ProviderHTTPError,
  UnsupportedFeatureError,
  assertTrustedEndpoint,
  encodeAudioFrame,
  encodeMediaFrame,
  openWebSocketConnection,
  toolResultPayload,
  unsupportedBrowserToken,
  withRetry,
  withTimeoutSignal,
  type JsonValue,
  type ModelCapabilities,
  type RealtimeConnectOptions,
  type RealtimeConnectionFactory,
  type RealtimeEvent,
  type RealtimeModel,
  type RealtimeSessionConfig,
  type RealtimeTokenResult
} from "@zhivex-ai/core/provider";
import { sanitizeMediaResponse, decodeMedia } from "./media-utils.js";
import {
  isGemini38ThinkingModel,
  geminiRealtimeURL,
  geminiRealtimeHeaders,
  isGemini4LiveBackgroundReasoning,
  isGemini4LiveTranslateModel,
  assertGeminiRealtimeConfig,
  geminiRealtimeSetup
} from "./realtime-config.js";
import { parseJson } from "./shared.js";

const parseGeminiRealtimeEvent = (payload: Record<string, unknown>): RealtimeEvent[] => {
  if ("setupComplete" in payload) {
    return [];
  }
  const providerMetadata = sanitizeMediaResponse(payload) as Record<string, JsonValue>;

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
        events.push({ type: "realtime-provider-data" as const, provider: "gemini", data: { thought: typedPart.text } });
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
        const mediaType = typeof inline.mimeType === "string" ? inline.mimeType : typeof inline.mime_type === "string" ? inline.mime_type : "audio/pcm";
        const rate = /;\s*rate=(\d+)(?:;|$)/i.exec(mediaType)?.[1];
        events.push({
          type: "realtime-audio-output" as const,
          audio: decodeMedia(inline.data, "realtime"),
          mediaType,
          ...(rate ? { sampleRateHz: Number(rate) } : {}),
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
        isFinal: Boolean(inputTranscription.finished ?? serverContent.turnComplete ?? serverContent.turn_complete),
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

  const toolCall =
    typeof payload.toolCall === "object" && payload.toolCall
      ? (payload.toolCall as Record<string, unknown>)
      : typeof payload.tool_call === "object" && payload.tool_call
        ? (payload.tool_call as Record<string, unknown>)
        : undefined;
  if (toolCall) {
    const calls = Array.isArray(toolCall.functionCalls)
      ? toolCall.functionCalls
      : Array.isArray(toolCall.function_calls)
        ? toolCall.function_calls
        : [toolCall];
    return calls
      .filter((call): call is Record<string, unknown> => Boolean(call && typeof call === "object"))
      .map((call) => ({
        type: "realtime-tool-call" as const,
        toolCall: {
          id: typeof call.id === "string" ? call.id : `${String(call.name ?? "")}-0`,
          name: String(call.name ?? ""),
          input: (call.args ?? {}) as JsonValue
        }
      }));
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
        timeLeftMs:
          typeof goAway.timeLeftMs === "number"
            ? goAway.timeLeftMs
            : typeof goAway.time_left_ms === "number"
              ? goAway.time_left_ms
              : undefined,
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

const createGeminiRealtimeEventParser = (backgroundReasoning: () => boolean) => {
  let interactionStatus: unknown;
  let outputTranscript = "";

  return (payload: Record<string, unknown>): RealtimeEvent[] => {
    const events: RealtimeEvent[] = [];
    const content = (payload.serverContent ?? payload.server_content) as Record<string, unknown> | undefined;
    const status = content?.interactionStatus ?? content?.interaction_status ?? payload.interactionStatus ?? payload.interaction_status;
    if (status !== undefined) {
      interactionStatus = status;
      events.push({ type: "realtime-provider-data", provider: "gemini", data: { interactionStatus: status as JsonValue } });
    }
    const parsed = parseGeminiRealtimeEvent(payload);
    // A server frame may contain both content and a sibling tool call.
    if (content && (payload.toolCall || payload.tool_call)) {
      parsed.push(...parseGeminiRealtimeEvent({ toolCall: payload.toolCall ?? payload.tool_call }));
    }
    if (backgroundReasoning() && status === "IDLE" &&
      !parsed.some((event) => event.type === "realtime-response-complete")) {
      parsed.push({ type: "realtime-response-complete", reason: "interaction-idle" });
    }
    for (const event of parsed) {
      // Extended Thinking may finish a spoken fragment while work continues.
      if (backgroundReasoning() && event.type === "realtime-response-complete" && interactionStatus !== "IDLE") continue;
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

export class GeminiRealtimeModel implements RealtimeModel {
  readonly provider = "gemini";
  readonly capabilities: ModelCapabilities;

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly connectionFactory?: RealtimeConnectionFactory,
    private readonly realtimeURL?: string,
    private readonly browserTokenURL?: string,
    private readonly allowUnsafeEndpoints = false
  ) {
    this.capabilities = realtimeCapabilities(modelId);
  }

  async connect(config: RealtimeSessionConfig = {}, options?: RealtimeConnectOptions) {
    if (this.modelId === duplexId) {
      const callbacks = duplexCallbacks(config);
      const url = new URL(this.baseURL + "/interactions/live");
      url.protocol = "wss:";
      url.searchParams.set("key", this.apiKey);
      const connection = await (this.connectionFactory ?? openWebSocketConnection)(this.realtimeURL ?? url.toString(), {}, options);
      const session = new CallbackRealtimeSession({
        provider: this.provider, modelId: this.modelId, capabilities: this.capabilities,
        config, connection, initializationTimeoutMs: options?.timeoutMs, callbacks
      });
      await session.initialize();
      return session;
    }
    assertGeminiRealtimeConfig(config, this.modelId);

    const providerOptions = (config.providerOptions ?? {}) as Record<string, unknown>;
    const expectedRealtimeURL = this.realtimeURL ?? geminiRealtimeURL(this.baseURL, this.apiKey);
    const realtimeEndpoint = assertTrustedEndpoint(
      this.realtimeURL ?? geminiRealtimeURL(this.baseURL, this.apiKey, providerOptions),
      {
        label: "Gemini realtime endpoint",
        protocols: ["wss"],
        allowedHosts: [new URL(expectedRealtimeURL).hostname],
        allowUnsafe: this.allowUnsafeEndpoints
      }
    ).toString();
    const connection = await (this.connectionFactory ?? openWebSocketConnection)(
      realtimeEndpoint,
      geminiRealtimeHeaders(providerOptions),
      options
    );
    let sessionConfig = config;
    const session = new CallbackRealtimeSession({
      provider: this.provider,
      modelId: this.modelId,
      capabilities: this.capabilities,
      config,
      connection,
      initializationTimeoutMs: options?.timeoutMs,
      callbacks: {
        parseEvent: createGeminiRealtimeEventParser(() =>
          isGemini38ThinkingModel(this.modelId) || isGemini4LiveBackgroundReasoning(this.modelId, sessionConfig)
        ),
        isReadyPayload: (payload) => "setupComplete" in payload || "setup_complete" in payload,
        buildAudioPayloads: (frame) => [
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
          if (isGeminiLiveTranslateModel(this.modelId) || isGeminiLiveTranscribeModel(this.modelId)) {
            throw new UnsupportedFeatureError(
              `Model "gemini/${this.modelId}" only supports audio input.`
            );
          }

          return [
            {
              realtimeInput: {
                media: {
                  mimeType: frame.mediaType,
                  data: encodeMediaFrame(frame)
                }
              }
            }
          ];
        },
        buildTextPayloads: (text) => {
          if (isGeminiLiveTranslateModel(this.modelId) || isGeminiLiveTranscribeModel(this.modelId)) {
            throw new UnsupportedFeatureError(
              `Model "gemini/${this.modelId}" only supports audio input.`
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
        buildToolResultPayloads: (result) => {
          if (isGeminiLiveTranslateModel(this.modelId) || isGeminiLiveTranscribeModel(this.modelId)) {
            throw new UnsupportedFeatureError(`Model "gemini/${this.modelId}" does not support realtime tools.`);
          }
          return [{ toolResponse: { functionResponses: [{
            id: result.toolCallId,
            name: result.toolName,
            response: toolResultPayload(result)
          }] } }];
        },
        buildUpdatePayloads: (nextConfig) => {
          if (isGemini4LiveTranslateModel(this.modelId)) {
            throw new UnsupportedFeatureError("Gemini 4 Live Translate session settings can only be configured on connect.");
          }
          assertGeminiRealtimeConfig(nextConfig, this.modelId);
          sessionConfig = nextConfig;
          return [geminiRealtimeSetup(nextConfig, this.modelId)];
        },
        buildInitialPayloads: (sessionConfig) => {
          assertGeminiRealtimeConfig(sessionConfig, this.modelId);
          return [geminiRealtimeSetup(sessionConfig, this.modelId)];
        }
      }
    });
    await session.initialize();
    return session;
  }

  async createBrowserToken(config: RealtimeSessionConfig = {}, options?: RealtimeConnectOptions): Promise<RealtimeTokenResult> {
    const providerOptions = (config.providerOptions ?? {}) as Record<string, unknown>;
    if (this.modelId === duplexId) return unsupportedBrowserToken();
    const url =
      this.browserTokenURL ??
      `${this.baseURL.replace(/\/v1beta\/?$/, "")}/v1alpha/authTokens?key=${encodeURIComponent(this.apiKey)}`;
    const { signal, cleanup } = withTimeoutSignal({
      abortSignal: options?.signal,
      timeoutMs: options?.timeoutMs
    });
    try {
      const response = await withRetry(
        () =>
          this.fetcher(url, {
            method: "POST",
            redirect: "error",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              authToken: {
                ...(providerOptions.expireTime || providerOptions.expire_time
                  ? { expireTime: providerOptions.expireTime ?? providerOptions.expire_time }
                  : {}),
                ...(providerOptions.newSessionExpireTime || providerOptions.new_session_expire_time
                  ? { newSessionExpireTime: providerOptions.newSessionExpireTime ?? providerOptions.new_session_expire_time }
                  : {}),
                ...(providerOptions.uses ? { uses: providerOptions.uses } : {})
              }
            })
          })
      );
      const body = await parseJson(response);
    const authToken =
      typeof body.authToken === "object" && body.authToken ? (body.authToken as Record<string, unknown>) : (body as Record<string, unknown>);
    const value =
      typeof authToken.name === "string"
        ? authToken.name
        : typeof authToken.token === "string"
          ? authToken.token
          : typeof authToken.accessToken === "string"
            ? authToken.accessToken
            : "";
    if (!value) {
      throw new ProviderHTTPError('Provider "gemini" did not return a valid ephemeral token.', 500);
    }
      return {
        value,
        expiresAtMs:
          typeof authToken.expireTime === "string" ? Date.parse(authToken.expireTime) : typeof authToken.expire_time === "string" ? Date.parse(authToken.expire_time) : undefined,
        rawResponse: body
      };
    } finally {
      cleanup();
    }
  }
}
