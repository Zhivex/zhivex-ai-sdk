import { setTimeout as sleep } from "node:timers/promises";
import { expect, it } from "vitest";
import { createQwen } from "../src/index.js";

// Four paid requests, one synthetic Spanish question, no account mutations.
it.skipIf(process.env.QWEN_AUDIO4_INTEGRATION !== "1")("transcribes and answers Audio 4 speech in Spanish", async () => {
  const qwen = createQwen({
    baseURL: process.env.QWEN_BASE_URL ?? "https://ap-southeast-1.maas.qwencloudapi.com/compatible-mode/v1"
  });
  const budget = { timeoutMs: 20000, maxRetries: 0 };
  const speech = await qwen.speechModel!("qwen-audio-4-tts").generateSpeech({
    input: "Hola, ¿cuánto es dos más tres?",
    providerOptions: { format: "wav", sample_rate: 16000, language_hints: ["es"] },
    ...budget
  });
  const wav = Buffer.from(speech.audio);
  expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
  expect(wav.readUInt32LE(4)).toBe(wav.length - 8);
  expect(wav.readUInt32LE(24)).toBe(16000);
  const offset = wav.indexOf("data");
  expect(offset).toBeGreaterThan(0);
  const pcm = wav.subarray(offset + 8);
  expect(wav.readUInt32LE(offset + 4)).toBe(pcm.length);
  expect(pcm.length).toBeGreaterThan(3200);
  expect(pcm.length).toBeLessThan(320000);

  const recorded = await qwen.transcriptionModel!("qwen-audio-4-asr").transcribe({
    audio: { data: wav, mediaType: "audio/wav" }, language: "es",
    providerOptions: { diarization_enabled: true }, ...budget
  });
  expect(recorded.text).toMatch(/dos|2/i);
  expect(recorded.rawResponse).toMatchObject({ sentences: expect.arrayContaining([expect.objectContaining({ speaker_id: expect.anything() })]) });
  const streamed = await qwen.streamingASRModel("qwen-audio-4-asr-streaming").transcribe({
    audio: { data: pcm, mediaType: "audio/pcm" }, language: "es", ...budget
  });
  expect(streamed.text).toMatch(/tres|3/i);

  const session = await qwen.realtimeModel("qwen-audio-4-live").connect({
    instructions: "Responde en español, solo con el resultado de la suma."
  }, { timeoutMs: 20000 });
  let bytes = 0;
  let question = "";
  let answer = "";
  let closed = false;
  const read = (async () => {
    for await (const event of session.eventStream()) {
      if (event.type === "realtime-error") throw new Error(event.message);
      if (event.type === "realtime-audio-output") bytes += event.audio.length;
      if (event.type === "realtime-transcript") {
        if (event.role === "user") question += event.text;
        else answer += event.text;
      }
      if (event.type === "realtime-end") closed = event.reason === "close_requested" && !!event.providerMetadata?.usage;
    }
  })();
  const audio = Buffer.concat([pcm, Buffer.alloc(32000 * 5)]);
  const send = async () => {
    try {
      for (let i = 0; i < audio.length; i += 640) {
        await session.sendAudio({ data: audio.subarray(i, i + 640), mediaType: "audio/pcm", sampleRateHz: 16000, channels: 1 });
        await sleep(20);
      }
    } finally { await session.close(); }
  };
  await Promise.all([read, send()]);
  expect(question.trim()).not.toBe("");
  expect(answer).toMatch(/cinco|5/i);
  expect(bytes).toBeGreaterThan(0);
  expect(closed).toBe(true);
}, 115000);
