import { expect, it, vi } from "vitest";
import { duplexCallbacks } from "../src/duplex.js";
import { createGemini } from "../src/index.js";
import { generateMusic } from "@zhivex-ai/core";

it("generates and edits Lyria 4 via Interactions with instrumental audio", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ id: "i2", status: "completed", steps: [
    { type: "model_output", content: [{ type: "audio", data: "AQI=", mime_type: "audio/wav" }] }
  ] }));
  const model = createGemini({ apiKey: "test", fetch }).musicGenerationModel!("lyria-4");
  const result = await generateMusic({ model, prompt: "piano", outputMimeType: "audio/wav",
    providerOptions: { previousInteractionId: "i1", referenceAudio: { data: "AA==", mediaType: "audio/wav" } } });
  expect(model.capabilities).toMatchObject({ vision: false, audioInput: true, audioOutput: true });
  expect(new Headers(fetch.mock.calls[0][1].headers).get("api-revision")).toBe("2026-05-20");
  expect(result.audio[0]).toMatchObject({ mediaType: "audio/wav", data: new Uint8Array([1, 2]), providerMetadata: { interactionId: "i2" } });
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
    model: "lyria-4", input: [{ type: "text" }, { type: "audio", data: "AA==" }],
    response_format: { type: "audio", mime_type: "audio/wav" }, previous_interaction_id: "i1"
  });
  await expect(generateMusic({ model, prompt: "song", images: [{ uri: "file", mediaType: "image/png" }] })).rejects.toThrow("instrumental");
});

it("maps Lyria MP3 output to the Interactions MIME type and back", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ id: "i", status: "completed", steps: [
    { type: "model_output", content: [{ type: "audio", data: "AQI=", mime_type: "audio/mp3" }] }
  ] }));
  const model = createGemini({ apiKey: "test", fetch }).musicGenerationModel!("lyria-4");
  const result = await generateMusic({ model, prompt: "piano", outputMimeType: "audio/mpeg" });
  expect(JSON.parse(fetch.mock.calls[0][1].body).response_format.mime_type).toBe("audio/mp3");
  expect(result.audio[0].mediaType).toBe("audio/mpeg");
});

it("uses Live Interactions for Duplex and translates frames, transcripts and function events", async () => {
  const pending = [
    { event_type: "interaction.created", interaction_id: "i" },
    { event_type: "output.transcript.start", source: "user", transcript_id: "t" },
    { event_type: "output.transcript.delta", text: "hello", transcript_id: "t" },
    { event_type: "output.transcript.stop", transcript_id: "t" },
    { event_type: "output.audio.append", data: "AQI=" },
    { event_type: "function_call", call_id: "id1", name: "weather", arguments: { city: "BA" } }
  ];
  const sent: object[] = [];
  let close!: () => void;
  const wait = new Promise<void>(resolve => { close = resolve; });
  const factory = vi.fn().mockResolvedValue({
    async recvJson() { return pending.shift() ?? wait; },
    async sendJson(p: object) { sent.push(p); },
    async close() { close(); }
  });
  const model = createGemini({ apiKey: "test", realtimeConnectionFactory: factory }).realtimeModel!("gemini-live-duplex-1");
  await expect(model.connect({ reasoning: { effort: "minimal" } })).rejects.toThrow("Duplex");
  expect(factory).not.toHaveBeenCalled();
  const session = await model.connect({ voice: "Fola", reasoning: { effort: "low" } });
  expect(factory.mock.calls[0][0]).toContain("/v1beta/interactions/live?");
  expect(sent[0]).toMatchObject({ event_type: "interaction.create", model: "gemini-live-duplex-1", store: false });
  await session.sendAudio({ mediaType: "audio/pcm", data: new Uint8Array([0, 0]) });
  await session.sendMedia({ mediaType: "image/jpeg", data: new Uint8Array([1]) });
  await expect(session.sendText("test")).rejects.toThrow("discrete");
  const received = [];
  for await (const event of session.eventStream()) {
    received.push(event);
    if (event.type === "realtime-tool-call") break;
  }
  expect(received).toContainEqual(expect.objectContaining({ type: "realtime-transcript", role: "user", text: "hello", isFinal: true }));
  expect(received).toContainEqual(expect.objectContaining({ type: "realtime-audio-output", sampleRateHz: 24000 }));
  await session.sendToolResult({ toolCallId: "id1", toolName: "weather", output: "sunny" });
  expect(sent.slice(1)).toMatchObject([{ event_type: "input.audio.append", data: "AAA=" }, { event_type: "input.video.append" }, { event_type: "function_result", call_id: "id1" }]);
  expect(received).toContainEqual({ type: "realtime-session-resumption", handle: "i", resumable: true });
  await session.close();
  await expect(model.connect({ providerOptions: { interactionId: "" } })).rejects.toThrow("interactionId");
});

it("resumes a warm Duplex session without creating another interaction", () => {
  const callbacks = duplexCallbacks({ providerOptions: { interactionId: "i" } });
  expect(callbacks.buildInitialPayloads!({}, {})).toEqual([{ event_type: "interaction.connect", id: "i" }]);
  const attached = { event_type: "interaction.connected" };
  expect(callbacks.isReadyPayload!(attached)).toBe(true);
  expect(callbacks.parseEvent(attached)).toEqual([{ type: "realtime-session-resumption", handle: "i", resumable: true }]);
  expect(callbacks.parseEvent({ event_type: "interaction.requires_reconnection" })).toEqual([{ type: "realtime-go-away" }]);
});
