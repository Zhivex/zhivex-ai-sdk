import { z } from "zod";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import {
  generateObject, tool, generateText, streamText, generateImage, generateVideo, generateMusic, transcribeAudio,
  type LanguageModel, type RealtimeSession
} from "../../packages/core/src/index.js";
import { createGemini } from "../../packages/gemini/src/index.js";
import { createMeta } from "../../packages/meta/src/index.js";
import { createVertex } from "../../packages/vertex/src/index.js";
import { createDeepSeek } from "../../packages/deepseek/src/index.js";
import { createOpenAI } from "../../packages/openai/src/index.js";
import { createQwen } from "../../packages/qwen/src/index.js";
import { createOllama } from "../../packages/ollama/src/index.js";

// Select cases explicitly. Each case may incur charges. Never print bodies or headers.
const selected = new Set(process.argv.slice(2));
const bounds = { timeoutMs: 45_000, maxRetries: 0 };
const projectId = process.env.GOOGLE_CLOUD_PROJECT ?? process.env.GCLOUD_PROJECT;
const hasVertex = projectId && process.env.VERTEX_INTEGRATION_USE_ADC === "1";
const cloud = () => createVertex({ projectId, location: "global" });
const qwen = () => createQwen({ workspaceId: process.env.QWEN_WORKSPACE_ID });
const prompt = "What is 6 times 7? Return only the decimal number.";
const env = process.env;
type Check = () => Promise<void>;
const checks = new Map<string, { enabled: boolean; check: Check }>();
function register(name: string, enabled: unknown, check: Check) {
  checks.set(name, { enabled: Boolean(enabled), check });
}
function text(name: string, enabled: unknown, model: () => LanguageModel, apiMode?: "responses" | "chat") {
  const request = () => ({
    model: model(), prompt, maxTokens: 512, ...bounds,
    reasoning: { effort: "low" as const }, ...(apiMode && { providerOptions: { apiMode } })
  });
  register(name, enabled, async () => {
    const result = await generateText(request());
    assert.match(result.text, /\b42\b/, "Expected 42 from generation");
    assert.equal(result.finishReason, "stop");
  });
  register(name + "-tools", enabled, async () => {
    const result = await generateText({ ...request(), maxSteps: 2,
      prompt: "Call lookup for the code of item blue. After the tool returns, reply only with the code.",
      tools: { lookup: tool({ name: "lookup", description: "Return an item code.",
        schema: z.object({ item: z.string() }).strict(),
        execute: ({ item }) => ({ code: item.toLowerCase() === "blue" ? 9287 : 0 })
      }) }
    });
    assert.equal(result.toolResults[0]?.toolName, "lookup");
    assert.match(result.text, /9287/, "Tool result was not used");
  });
  register(name + "-json", enabled, async () => {
    const mode = name === "qwen4-responses" ? "prompted" : "native";
    const result = await generateObject({ ...request(), prompt: "Return the product of 6 and 7 as JSON in the field value.",
      schema: z.object({ value: z.number() }).strict(), mode });
    assert.equal(result.objectMode, mode);
    assert.equal(result.object.value, 42);
  });
  register(name + "-stream", enabled, async () => {
    const result = streamText(request());
    let output = "";
    for await (const chunk of result.textStream) output += chunk;
    const final = await result.collect();
    assert.match(output, /\b42\b/, "Expected 42 in stream");
    assert.equal(final.finishReason, "stop");
  });
}
for (const mode of ["chat", "responses"] as const) {
  for (const id of ["muse-ember-1.0", "muse-ember-1.1"]) {
    text(id + "-" + mode, env.MODEL_API_KEY, () => createMeta()(id), mode);
  }
  text("qwen4-" + mode, env.QWEN_API_KEY, () => qwen()("qwen4-35b-a3b"), mode);
}
text("carbon", hasVertex, () => cloud()("gemini-4-carbon"));
text("astra", env.OPENAI_API_KEY, () => createOpenAI()("gpt-6.3-astra"));
text("deepseek", env.DEEPSEEK_API_KEY, () => createDeepSeek()("deepseek-flash"));
for (const tag of ["qwen4", "deepseek-v4.1-flash:cloud"]) {
  text("ollama-" + tag, true, () => createOllama({ baseURL: env.OLLAMA_HOST })(tag));
}
register("decision", env.GEMINI_API_KEY, async () => {
  const result = await createGemini().decisionModel("gemini-decision-2").decide({
    input: "The parcel is damaged.", questions: { damaged: { type: "predicate", instructions: "Is it damaged?",
      trueDescription: "Broken", falseDescription: "Intact" } }, timeoutMs: bounds.timeoutMs
  });
  const answer = result.answers.damaged;
  assert(answer?.type === "predicate" && answer.probability > 0.5, "Decision did not identify damage");
});

const pcm = readFileSync(new URL("../../packages/vertex/tests/fixtures/live-hello-world.pcm", import.meta.url));
function speech() {
  const wav = Buffer.alloc(44 + pcm.length);
  wav.write("RIFF", 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write("data", 36); wav.writeUInt32LE(pcm.length, 40); pcm.copy(wav, 44);
  return wav;
}
register("transcribe", env.GEMINI_API_KEY, async () => {
  const r = await transcribeAudio({ model: createGemini().transcriptionModel!("gemini-transcribe-1"),
    audio: { data: speech(), mediaType: "audio/wav", filename: "hello.wav" }, ...bounds });
  assert.match(r.text, /hello\W+world/i, "Expected hello world");
});
for (const streaming of [false, true]) {
  register(streaming ? "qwen-audio-stream" : "qwen-audio", env.QWEN_API_KEY, async () => {
    const request = { model: qwen()("qwen-audio-3.1-understanding"),
      messages: [{ role: "user" as const, parts: [{ type: "text" as const, text: "Transcribe in English." },
        { type: "audio" as const, data: speech(), mediaType: "audio/wav" }] }], ...bounds };
    const r = streaming ? await streamText(request).collect() : await generateText(request);
    assert.match(r.text, /hello\W+world/i, "Expected hello world");
    assert.equal(r.finishReason, "stop");
  });
}
const imagePrompt = "Minimal flat icon of a blue circle on white, no text.";
for (const host of ["gemini", "vertex", "meta"]) {
  register(host + "-image", host === "vertex" ? hasVertex : host === "meta" ? env.MODEL_API_KEY : env.GEMINI_API_KEY, async () => {
    const model = host === "meta" ? createMeta().imageGenerationModel!("muse-image-2.0")
      : (host === "vertex" ? cloud() : createGemini()).imageGenerationModel!("gemini-nano-banana-3");
    const result = await generateImage({ model, prompt: imagePrompt, outputMimeType: "image/png",
      ...(host === "gemini" && { providerOptions: { generationConfig: { imageConfig: { background: "TRANSPARENT" } } } }),
      ...(host !== "meta" && { size: "1K", aspectRatio: "1:1" }), timeoutMs: 120000, maxRetries: 0 });
    assert.equal(result.images[0]?.mediaType, "image/png");
    assert.equal(Buffer.from(result.images[0]!.data!).subarray(1, 4).toString(), "PNG");
  });
}
register("lyria", env.GEMINI_API_KEY, async () => {
  const result = await generateMusic({ model: createGemini().musicGenerationModel!("lyria-4"),
    prompt: "A short five-second instrumental acoustic piano jingle. No vocals.", outputMimeType: "audio/mpeg",
    timeoutMs: 180000, maxRetries: 0 });
  assert.equal(result.audio[0]?.mediaType, "audio/mpeg");
  assert((result.audio[0]?.data?.byteLength ?? 0) > 1024);
});
register("meta-video", env.MODEL_API_KEY, async () => {
  const result = await generateVideo({ model: createMeta().videoGenerationModel!("muse-video-2.0"),
    prompt: "A small blue circle rolling slowly across a plain white background.", durationSeconds: 4,
    aspectRatio: "16:9", timeoutMs: 300000, maxRetries: 0 });
  assert.equal(Buffer.from(result.videos[0]!.data!).subarray(4, 8).toString(), "ftyp");
});

for (const id of ["gemini-live-1", "gemini-live-duplex-1", "gemini-transcribe-live-1"]) {
  register(id, env.GEMINI_API_KEY, async () => {
    const captions = id === "gemini-transcribe-live-1";
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 25000);
    const signal = controller.signal;
    let session: RealtimeSession | undefined;
    try {
      session = await createGemini().realtimeModel!(id).connect(captions ? { mode: "transcription" } :
        { instructions: "Reply to the greeting by saying hello once, in English." }, { timeoutMs: 12000, signal });
      const active = session;
      const receive = async () => {
        let transcript = "";
        for await (const event of active.eventStream()) {
          if (event.type === "realtime-error") throw new Error(event.message);
          if (event.type === "realtime-audio-output" && event.audio.byteLength) {
            assert(!captions);
            assert.equal(event.sampleRateHz, 24000);
            if (!event.audio.some(byte => byte !== 0)) continue;
            return;
          }
          if (captions && event.type === "realtime-transcript") {
            transcript += event.text;
            if (/hello\W+world/i.test(transcript)) return;
          }
        }
        throw new Error("Realtime connection ended before expected output");
      };
      const send = async () => {
        for (let offset = -16000; !signal.aborted; offset += 3200) {
          const data = Buffer.alloc(3200);
          if (offset >= 0 && offset < pcm.length) pcm.copy(data, 0, offset, offset + 3200);
          await active.sendAudio({ data, mediaType: "audio/pcm;rate=16000", sampleRateHz: 16000, channels: 1 });
          await delay(100, undefined, { signal });
        }
        throw new Error("Realtime deadline exceeded");
      };
      await Promise.race([receive(), send()]);
    } finally {
      clearTimeout(deadline);
      try { await session?.close(); } finally { controller.abort(); }
    }
  });
}

register("gemini-jpeg", env.GEMINI_API_KEY, async () => {
  const result = await generateImage({
    model: createGemini().imageGenerationModel!("gemini-nano-banana-3"),
    prompt: imagePrompt, size: "1K", outputMimeType: "image/jpeg",
    providerOptions: { generationConfig: { imageConfig: { background: "OPAQUE" } } },
    timeoutMs: 120000, maxRetries: 0
  });
  assert.equal(result.images[0]?.mediaType, "image/jpeg");
  assert.equal(Buffer.from(result.images[0]!.data!).readUInt16BE(), 0xffd8);
});

async function run() {
  if (!selected.size || [...selected].some(key => !checks.has(key))) {
    console.error("Choose one or more cases", [...checks.keys()]);
    process.exitCode = 2;
    return;
  }
  for (const name of selected) {
    const { enabled, check } = checks.get(name)!;
    const start = Date.now();
    try {
      if (!enabled) throw new Error("Missing configuration");
      await check();
      console.log(JSON.stringify({ name, ok: true, ms: Date.now() - start }));
    } catch (error) {
      const e = error as Error & { status?: number };
      console.log(JSON.stringify({ name, ok: false, status: e.status, error: enabled ? e.name : "MissingConfiguration" }));
      process.exitCode = 1;
    }
  }
}
await run();
