import { describe, expect, it } from "vitest";
import type { ModelGenerateInput, ModelMessage } from "@zhivex-ai/core";
import { createVertex } from "../src/index.js";

const provider = "vertex";
const messages: ModelMessage[] = [{ role: "user", parts: [{ type: "text", text: "hello" }] }];
const thought = { text: "private thought", thought: true, thoughtSignature: "c2ln" };
const draft = { inlineData: { mimeType: "image/png", data: "CQk=" }, thought: true };
const media = (mimeType: string) => ({ inlineData: { mimeType, data: "AQID" } });
const summary = (text = "private thought", type = "reasoning_summary") =>
  ({ type: "provider-data", provider, data: { type, reasoningContent: text } }) as const;

const collect = async <T>(source: AsyncIterable<T>) => {
  const values: T[] = [];
  for await (const value of source) values.push(value);
  return values;
};

const setup = (parts: unknown[], finishReason = "STOP") => {
  const bodies: any[] = [];
  const payload = { candidates: [{ content: { role: "model", parts }, finishReason }] };
  const fetch = (async (url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return String(url).includes("streamGenerateContent")
      ? new Response(`data: ${JSON.stringify(payload)}\n\n`, { headers: { "content-type": "text/event-stream" } })
      : Response.json(payload);
  }) as unknown as typeof globalThis.fetch;
  return { bodies, client: createVertex({ accessToken: "test", projectId: "p", location: "global", fetch }) };
};

describe.each(["gemini-3.7-flash", "gemini-4-neon"])("%s thoughts", (id) => {
  it("drops thoughts the caller did not request", async () => {
    const model = setup([thought, draft, { text: "answer" }]).client(id);
    for (const reasoning of [undefined, { effort: "low" as const }, { includeThoughts: false }]) {
      const result = await model.generate({ messages, reasoning });
      expect(result.text).toBe("answer");
      expect(result.messages![0]!.parts).toEqual([{ type: "text", text: "answer" }]);
      const events = await collect(await model.stream!({ messages, reasoning }));
      expect(events.map((event) => event.type)).toEqual(["text-delta", "finish"]);
    }
  });

  it("returns requested thoughts as separate reasoning", async () => {
    const { client, bodies } = setup([thought, draft, { text: "answer" }]);
    const input: ModelGenerateInput = { messages, reasoning: { effort: "low", includeThoughts: true } };
    const result = await client(id).generate(input);
    expect(bodies[0].generationConfig.thinkingConfig).toMatchObject({ includeThoughts: true });
    expect(result.text).toBe("answer");
    expect(result.messages![0]!.parts).toEqual([summary(), { type: "text", text: "answer" }]);
    const events = await collect(await client(id).stream!(input));
    expect(events.slice(0, 2)).toEqual([summary(), { type: "text-delta", textDelta: "answer" }]);
  });

  it("honors thoughts requested through provider options", async () => {
    const model = setup([thought, { text: "answer" }]).client(id);
    const providerOptions = { generation_config: { thinking_config: { include_thoughts: true } } } as any;
    expect((await model.generate({ messages, providerOptions })).messages![0]!.parts[0]).toEqual(summary());
    const off = await model.generate({ messages, providerOptions, reasoning: { includeThoughts: false } });
    expect(off.messages![0]!.parts).toEqual([{ type: "text", text: "answer" }]);
  });

  it("keeps tool calls and their signatures beside thoughts", async () => {
    const model = setup([thought, { functionCall: { name: "lookup", args: {} }, thoughtSignature: "c2ln" }]).client(id);
    const result = await model.generate({ messages, reasoning: { includeThoughts: true } });
    expect(result.finishReason).toBe("tool-calls");
    expect(result.messages![0]!.parts).toEqual([summary(), {
      type: "tool-call", toolCall: { id: "vertex-call-0", name: "lookup", input: {}, providerMetadata: { geminiThoughtSignature: "c2ln" } }
    }]);
  });

  it("never replays thoughts", async () => {
    const { client, bodies } = setup([{ text: "ok" }]);
    const history: ModelMessage[] = [
      ...messages,
      { role: "assistant", parts: [summary(), summary("masked", "reasoning_content"), { type: "text", text: "answer" }] },
      ...messages,
      { role: "assistant", parts: [summary()] },
      { role: "assistant", parts: [] },
      ...messages
    ];
    await client(id).generate({ messages: history });
    expect(bodies[0].contents).toEqual([
      { role: "user", parts: [{ text: "hello" }] },
      { role: "model", parts: [{ text: "answer" }] },
      { role: "user", parts: [{ text: "hello" }] },
      { role: "user", parts: [{ text: "hello" }] }
    ]);
  });
});

it.each([["gemini-2.5-flash", true], ["gemini-2.0-flash", false], ["gemini-2.5-flash-image", false]] as const)(
  "forwards the thought request on %s only when supported", async (id, forwarded) => {
    const { client, bodies } = setup([{ text: "answer" }]);
    await client(id).generate({ messages, reasoning: { includeThoughts: true } });
    expect(bodies[0].generationConfig.thinkingConfig).toEqual(forwarded ? { includeThoughts: true } : undefined);
  }
);

describe("thoughts outside text generation", () => {
  it("drops thoughts from grounded results", async () => {
    const { client, bodies } = setup([thought, { text: "answer" }]);
    const result = await client.groundedLanguageModel!("gemini-3.7-flash")
      .generate({ messages, reasoning: { effort: "low", includeThoughts: true } });
    expect(result.text).toBe("answer");
    expect(bodies[0].generationConfig.thinkingConfig).toEqual({ thinkingLevel: "low" });
  });

  it("drops thoughts and draft media from image, music, speech, and transcription results", async () => {
    const image = await setup([thought, draft, { text: "caption" }, media("image/png")]).client
      .imageGenerationModel!("gemini-3.1-flash-image").generateImage({ prompt: "draw" });
    expect(image.text).toBe("caption");
    expect(image.images.map((item) => Array.from(item.data))).toEqual([[1, 2, 3]]);

    const music = await setup([thought, draft, { text: "lyrics" }, media("audio/mpeg")]).client
      .musicGenerationModel!("lyria-custom").generateMusic({ prompt: "song" });
    expect(music.text).toBe("lyrics");
    expect(music.audio.map((item) => Array.from(item.data))).toEqual([[1, 2, 3]]);

    const speech = setup([draft, media("audio/pcm")]).client.speechModel!("gemini-3.1-flash-tts-preview");
    expect(Array.from((await speech.generateSpeech({ input: "hi" })).audio)).toEqual([1, 2, 3]);
    const chunks = await collect(await speech.streamSpeech!({ input: "hi" }));
    expect(chunks.map((chunk) => Array.from(chunk.audio))).toEqual([[1, 2, 3]]);

    const transcript = await setup([thought, { text: "spoken" }]).client.transcriptionModel!("gemini-2.5-flash")
      .transcribe({ audio: { data: "AQID", mediaType: "audio/wav" } });
    expect(transcript.text).toBe("spoken");
  });

  it("sends live thoughts as provider data and drops live thought media", async () => {
    let finish = () => {};
    const closed = new Promise<undefined>((resolve) => { finish = () => resolve(undefined); });
    const pending: Record<string, unknown>[] = [{ setupComplete: {} }, { serverContent: {
      modelTurn: { parts: [thought, draft, { text: "answer" }] }, turnComplete: true
    } }];
    const realtimeConnectionFactory = async () => ({
      async sendJson() {}, async recvJson() { return pending.shift() ?? closed; }, async close() { finish(); }
    });
    const session = await (createVertex({ accessToken: "test", projectId: "p", location: "global", realtimeConnectionFactory })).realtimeModel!("gemini-live-2.5-flash-native-audio").connect();
    const events = [];
    for await (const event of session.eventStream()) {
      events.push(event);
      if (event.type === "realtime-response-complete") break;
    }
    await session.close();
    expect(events).toContainEqual({ type: "realtime-provider-data", provider, data: { thought: "private thought" } });
    expect(events.filter((event) => event.type === "realtime-text-delta")).toMatchObject([{ textDelta: "answer" }]);
    expect(events.some((event) => event.type === "realtime-audio-output")).toBe(false);
  });

  it.each(["claude-sonnet-4-5", "deepseek-ai/deepseek-v3.2-maas", "responses"])("does not replay Gemini thoughts on %s", async (id) => {
    const { client, bodies } = setup([]);
    const model = id === "responses" ? client.responsesModel("xai/grok-4.3") : client(id);
    const history: ModelMessage[] = [...messages,
      { role: "assistant", parts: [summary(), { ...summary(), provider: "gemini" }, { type: "text", text: "answer" }] },
      { role: "assistant", parts: [summary()] }, ...messages];
    await model.generate({ messages: history, maxRetries: 0 }).catch(() => undefined);
    const body = JSON.stringify(bodies[0]);
    expect(body).toContain("answer");
    expect(body).not.toContain("private thought");
  });
});
