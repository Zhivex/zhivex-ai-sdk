import { randomUUID } from "node:crypto"; // Node 18 has no global Web Crypto.
import {
  ConfigurationError, UnsupportedFeatureError, ValidationError, decodeBase64WithLimit,
  type JsonValue, type RealtimeEvent, type RealtimeSessionCallbacks, type RealtimeSessionConfig
} from "@zhivex-ai/core/provider";
import { validateQwenCloudAudioFrame } from "./cloud-realtime.js";

export const AUDIO4_LIVE = "qwen-audio-4-live";

const liveEvent = (type: string, fields: Record<string, unknown> = {}) => ({
  type, event_id: randomUUID(), ...fields
});

const sessionFields = new Set([
  "instructions", "voice", "tools", "toolChoice", "delegation", "mode", "providerOptions",
  "inputAudioMediaType", "outputAudioMediaType", "inputSampleRateHz", "outputSampleRateHz", "channels"
]);

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const id = (value: unknown) => {
  if (typeof value !== "string" || !value.trim()) throw new ValidationError("Missing Audio 4 Live operation ID.");
  return value;
};

function parseArguments(value: unknown): Record<string, JsonValue> {
  if (typeof value === "string") {
    try {
      const args: unknown = JSON.parse(value);
      if (record(args)) return args as Record<string, JsonValue>;
    } catch { /* Do not expose the argument payload in an error. */ }
  }
  throw new ValidationError("Invalid Audio 4 Live function arguments.");
}

/** Live uses continuous PCM, session-scoped events and automatic turn boundaries. */
export function audio4LiveCallbacks(
  config: RealtimeSessionConfig,
  tools: Array<{ name: string; description?: string; parameters: Record<string, unknown> }>,
  encode: (data: string | Uint8Array | ArrayBuffer) => string
): RealtimeSessionCallbacks {
  for (const [key, value] of Object.entries(config)) {
    if (value !== undefined && !sessionFields.has(key)) throw new UnsupportedFeatureError(`Audio 4 Live does not support ${key}.`);
  }
  if ((config.mode !== undefined && config.mode !== "conversation") ||
      (config.delegation !== undefined && config.delegation?.type !== "client") ||
      Object.keys(config.providerOptions ?? {}).length) {
    throw new UnsupportedFeatureError("Audio 4 Live supports conversation mode with optional client delegation.");
  }
  if ((config.inputAudioMediaType ?? "audio/pcm") !== "audio/pcm" ||
      (config.outputAudioMediaType ?? "audio/pcm") !== "audio/pcm" ||
      (config.inputSampleRateHz ?? 16000) !== 16000 || (config.outputSampleRateHz ?? 24000) !== 24000 ||
      (config.channels ?? 1) !== 1) {
    throw new ConfigurationError("Audio 4 Live requires mono PCM16 at 16000 Hz input and 24000 Hz output.");
  }
  if (config.voice !== undefined && (typeof config.voice !== "string" || !config.voice.trim())) {
    throw new ConfigurationError("Audio 4 Live requires a voice ID.");
  }
  const delegation = config.delegation?.type ?? "none";
  const operations = new Map<string, string>();
  const pendingCalls = new Set<string>();
  const seenCalls = new Set<string>();

  function parseEvent(payload: Record<string, unknown>): RealtimeEvent[] {
    const { type, delta, event } = payload;
    // Core emits realtime-start after the acknowledgement. Do not replay the session configuration.
    if (type === "session.created" || type === "session.updated") return [];
    if (type === "error") {
      const code = record(payload.error) && typeof payload.error.code === "string" ? payload.error.code : "";
      const suffix = /^[a-zA-Z0-9_.-]{1,64}$/.test(code) ? ` (${code})` : "";
      const error = new ValidationError(`Qwen Audio 4 Live request failed${suffix}.`);
      return [{ type: "realtime-error", error, message: error.message }];
    }
    if (type === "session.closed") {
      return [{
        type: "realtime-end", reason: typeof payload.reason === "string" ? payload.reason : undefined,
        providerMetadata: { usage: (payload.usage ?? null) as JsonValue }
      }];
    }
    if (type === "session.output_audio.delta") {
      if (typeof delta !== "string") throw new ValidationError("Missing Live audio delta.");
      const audio = decodeBase64WithLimit(delta, { maxBytes: 16 * 1024 * 1024, provider: "qwen", endpoint: "live" });
      if (!audio.length || audio.length % 2) throw new ValidationError("Invalid PCM16 output.");
      return [{ type: "realtime-audio-output", audio, mediaType: "audio/pcm", sampleRateHz: 24000, channels: 1 }];
    }
    if (type === "session.input_transcript.delta" || type === "session.output_transcript.delta") {
      if (typeof delta !== "string") throw new ValidationError("Missing Live transcript delta.");
      return [{
        type: "realtime-transcript", role: type === "session.input_transcript.delta" ? "user" : "assistant",
        text: delta, isFinal: false,
        startMs: typeof payload.start_ms === "number" ? payload.start_ms : undefined,
        endMs: typeof payload.end_ms === "number" ? payload.end_ms : undefined
      }];
    }
    if (type === "session.event" && record(event) && event.type === "response.output_item.done" &&
        record(event.item) && event.item.type === "function_call") {
      const callId = id(event.item.call_id);
      const name = event.item.name;
      if (typeof name !== "string" || !tools.some(tool => tool.name === name)) {
        throw new ValidationError("Audio 4 Live requested an undeclared function.");
      }
      const input = parseArguments(event.item.arguments);
      // Core deduplicates calls and rejects conflicting reuse of the same ID.
      if (!seenCalls.has(callId)) pendingCalls.add(callId);
      seenCalls.add(callId);
      return [{ type: "realtime-tool-call", toolCall: { id: callId, name, input } }];
    }
    if (typeof type === "string" && /^session\.delegation\.(created|update|get|cancel)$/.test(type)) {
      if (delegation !== "client") throw new ValidationError("Unexpected Live delegation.");
      const delegationId = id(payload.delegation_id);
      if (operations.has(delegationId)) return [];
      operations.set(delegationId, type);
      return [{
        type: "realtime-delegation", delegationId, providerMetadata: payload as Record<string, JsonValue>,
        offsetMs: typeof payload.offset_ms === "number" ? payload.offset_ms : undefined
      }];
    }
    return [{ type: "realtime-provider-data", provider: "qwen", data: payload as JsonValue }];
  }

  return {
    parseEvent,
    shouldReplayEvent: event => event.type !== "realtime-audio-output",
    isReadyPayload: payload => payload.type === "session.updated",
    isCloseAcknowledgementPayload: payload => payload.type === "session.closed",
    buildInitialPayloads: () => [liveEvent("session.update", { session: {
      model: "beta", modalities: ["text", "audio"], voice: config.voice ?? "zhixia",
      instructions: config.instructions, delegation: { type: delegation },
      tools: tools.map(tool => ({ type: "function", ...tool }))
    } })],
    buildAudioPayloads(frame) {
      validateQwenCloudAudioFrame(frame, config);
      return [liveEvent("session.input_audio.append", { audio: encode(frame.data) })];
    },
    buildTextPayloads: text => [liveEvent("session.item.create", {
      item: { type: "message", role: "user", content: [{ type: "input_text", text }] }
    })],
    buildInputMutePayloads: muted => [liveEvent(muted ? "session.input_audio.mute" : "session.input_audio.unmute")],
    buildToolResultPayloads(result) {
      const output = JSON.stringify((result.isError ? result.error : result.output) ?? null);
      if (!pendingCalls.delete(result.toolCallId)) throw new ConfigurationError("Unknown or completed Live function call.");
      return [liveEvent("session.item.create", { item: { type: "function_call_output", call_id: result.toolCallId, output } })];
    },
    buildContextPayloads(update) {
      const operation = update.delegationId && operations.get(update.delegationId);
      if (!operation || !update.content.trim()) throw new ConfigurationError("Live requires a known delegation ID and content.");
      if (update.eventId !== undefined && (!update.eventId.trim() || update.eventId.length > 128)) {
        throw new ConfigurationError("Live event IDs require 1–128 characters.");
      }
      if (update.kind !== "commentary" && (operation === "session.delegation.cancel" || operation === "session.delegation.get")) {
        throw new ConfigurationError("Live cancel and query operations require commentary.");
      }
      const type = { commentary: "session.commentary.append", context: "session.thinking.append", instructions: "session.instruction.append" }[update.kind];
      return [liveEvent(type, { delegation_id: update.delegationId, content: update.content,
        ...(update.eventId ? { event_id: update.eventId } : {}) })];
    },
    buildUpdatePayloads() { throw new UnsupportedFeatureError("Open a new Audio 4 Live session to change configuration."); },
    buildClosePayloads: () => [liveEvent("session.close")]
  };
}
