import {
  decodeBase64WithLimit, encodeAudioFrame, encodeMediaFrame, isCallableToolDefinition,
  toToolSet, toolInputJsonSchema, UnsupportedFeatureError,
  type JsonValue, type RealtimeSessionCallbacks, type RealtimeSessionConfig
} from "@zhivex-ai/core/provider";

export const duplexId = "gemini-live-duplex-1";

// Duplex runs on the Live Interactions protocol. The client supplies continuous
// 16 kHz PCM, including silence, to preserve the microphone's clock.
export function duplexCallbacks(config: RealtimeSessionConfig): RealtimeSessionCallbacks {
  const effort = config.reasoning?.effort;
  if ((config.mode && config.mode !== "conversation") || config.translation || config.turnDetection !== undefined ||
      config.toolChoice || config.reasoning?.budgetTokens !== undefined || (effort && !["low", "medium", "high"].includes(effort)) ||
      (config.channels ?? 1) !== 1 || (config.inputSampleRateHz ?? 16000) !== 16000 ||
      (config.outputSampleRateHz ?? 24000) !== 24000) {
    throw new UnsupportedFeatureError("Gemini Duplex requires automatic turn detection, mono 16/24 kHz audio and low, medium or high thinking.");
  }
  const tools = Object.values(toToolSet(config.tools) ?? {}).map(tool => {
    if (!isCallableToolDefinition(tool)) throw new UnsupportedFeatureError("Duplex supports callable tools only in this adapter.");
    return { type: "function", name: tool.name, description: tool.description, parameters: toolInputJsonSchema(tool.schema) };
  });
  const interactionId = config.providerOptions?.interactionId;
  if (interactionId !== undefined && (typeof interactionId !== "string" || !interactionId.trim())) {
    throw new UnsupportedFeatureError("Duplex requires a non-empty interactionId for reconnection.");
  }
  const transcripts = new Map<string, { role: "user" | "assistant"; text: string }>();
  return {
    buildInitialPayloads: () => interactionId ? [{ event_type: "interaction.connect", id: interactionId }] : [{
      event_type: "interaction.create", model: duplexId, store: false,
      system_instruction: config.instructions, tools: tools.length ? tools : undefined,
      generation_config: {
        thinking_level: effort, speech_config: config.voice ? [{ voice: config.voice }] : undefined,
        audio_config: { input_stream: "audio/pcm;rate=16000" }
      }
    }],
    isReadyPayload: payload => payload.event_type === (interactionId ? "interaction.connected" : "interaction.created"),
    buildAudioPayloads(frame) {
      if (!/^audio\/pcm(?:;rate=16000)?$/i.test(frame.mediaType) || (frame.sampleRateHz ?? 16000) !== 16000 || (frame.channels ?? 1) !== 1) {
        throw new UnsupportedFeatureError("Duplex requires mono 16 kHz PCM.");
      }
      return [{ event_type: "input.audio.append", data: encodeAudioFrame(frame) }];
    },
    buildMediaPayloads(frame) {
      if (frame.mediaType !== "image/jpeg") throw new UnsupportedFeatureError("Duplex video frames must be JPEG.");
      return [{ event_type: "input.video.append", mime_type: frame.mediaType, data: encodeMediaFrame(frame) }];
    },
    buildTextPayloads() { throw new UnsupportedFeatureError("Duplex cannot accept discrete text turns."); },
    buildUpdatePayloads() { throw new UnsupportedFeatureError("Configure Duplex at connection time."); },
    buildToolResultPayloads: result => [{
      event_type: "function_result", call_id: result.toolCallId, name: result.toolName,
      is_error: Boolean(result.isError), result: (result.isError ? result.error : result.output) ?? null
    }],
    buildClosePayloads: () => [{ event_type: "interaction.complete" }],
    parseEvent(p) {
      const id = String(p.transcript_id ?? "");
      if (p.event_type === "output.transcript.start" || p.event_type === "output.transcript.delta") {
        if (!transcripts.has(id) && transcripts.size >= 64) throw new Error("Too many open Duplex transcripts.");
      }
      switch (p.event_type) {
        case "interaction.created":
        case "interaction.connected": {
          const handle = interactionId ?? p.interaction_id;
          return typeof handle === "string" && handle ? [{ type: "realtime-session-resumption", handle, resumable: true }] : [];
        }
        case "output.audio.append":
          if (typeof p.data !== "string") throw new Error("Missing Duplex audio.");
          return [{ type: "realtime-audio-output", audio: decodeBase64WithLimit(p.data, {
            provider: "gemini", endpoint: "interactions/live", maxBytes: 1024 * 1024
          }), mediaType: "audio/pcm;rate=24000", channels: 1, sampleRateHz: 24000 }];
        case "output.transcript.start":
          transcripts.set(id, { role: p.source === "user" ? "user" : "assistant", text: "" });
          return [];
        case "output.transcript.delta":
        case "output.transcript.stop": {
          const item = transcripts.get(id) ?? { role: p.source === "user" ? "user" as const : "assistant" as const, text: "" };
          const isFinal = p.event_type === "output.transcript.stop";
          const delta = typeof p.text === "string" ? p.text : "";
          if (item.text.length + delta.length > 1_048_576) throw new Error("Duplex transcript exceeds the length limit.");
          if (isFinal) transcripts.delete(id);
          else { item.text += delta; transcripts.set(id, item); }
          return [{ type: "realtime-transcript", itemId: id, role: item.role, isFinal, text: isFinal ? delta || item.text : delta }];
        }
        case "function_call":
          if (typeof p.name !== "string" || typeof p.call_id !== "string") throw new Error("Invalid Duplex function call.");
          return [{ type: "realtime-tool-call", toolCall: { id: p.call_id, name: p.name, input: (p.arguments ?? {}) as JsonValue } }];
        case "interaction.requires_reconnection": return [{ type: "realtime-go-away" }];
        case "interaction.status_update":
          if (p.status === "idle") return [{ type: "realtime-response-complete" }];
          return [{ type: "realtime-provider-data", provider: "gemini", data: p as JsonValue }];
        case "interaction.completed":
        case "interaction.cancelled": return [{ type: "realtime-end", reason: p.event_type }];
        case "error": return [{ type: "realtime-error", message: (p.error as { message?: string })?.message ?? "Gemini Duplex error" }];
        default: return [];
      }
    }
  };
}
