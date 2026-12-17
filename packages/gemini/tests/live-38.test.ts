import { describe, expect, it, vi } from "vitest";
import { tool } from "@zhivex-ai/core";
import { z } from "zod";
import { createGemini } from "../src/index.js";

const fixture = (events: unknown[] = []) => {
  const sent: Record<string, unknown>[] = [];
  let finish: (value: undefined) => void = () => {};
  const wait = new Promise<undefined>((resolve) => { finish = resolve; });
  const pending = [{ setupComplete: {} }, ...events];
  const factory = vi.fn(async () => ({
    async sendJson(value: Record<string, unknown>) { sent.push(value); },
    async recvJson() { return pending.length ? pending.shift() : wait; },
    async close() { finish(undefined); }
  }));
  return { sent, factory, provider: createGemini({ apiKey: "test", realtimeConnectionFactory: factory }) };
};

describe("Gemini 3.8 Live", () => {
  it.each(["gemini-3.8-live", "gemini-3.8-live-extended-thinking"])("maps non-blocking tools and text on %s", async (id) => {
    const { provider, sent } = fixture();
    const session = await provider.realtimeModel!(id).connect({
      tools: { weather: tool({ name: "weather", schema: z.object({ city: z.string() }), execute: () => "sunny" }) },
      ...(id.endsWith("thinking") ? { reasoning: { effort: "high" as const } } : {})
    });
    expect(sent[0]).toMatchObject({ setup: { model: `models/${id}`, tools: [{ functionDeclarations: [expect.objectContaining({ name: "weather", behavior: "NON_BLOCKING" })] }] } });
    await session.sendText("Hello");
    expect(sent[1]).toEqual({ clientContent: { turns: [{ role: "user", parts: [{ text: "Hello" }] }], turnComplete: true } });
    await session.sendToolResult({ toolCallId: "call-1", toolName: "weather", output: "sunny" });
    expect(sent[2]).toMatchObject({ toolResponse: { functionResponses: [{ id: "call-1", name: "weather" }] } });
    await session.close();
  });

  it("rejects unsupported reasoning and raw setup overrides before opening a socket", async () => {
    const { provider, factory } = fixture();
    await expect(provider.realtimeModel!("gemini-3.8-live").connect({ reasoning: { effort: "low" } })).rejects.toThrow("only Extended");
    await expect(provider.realtimeModel!("gemini-3.8-live-extended-thinking").connect({ reasoning: { effort: "minimal" } })).rejects.toThrow("only Extended");
    await expect(provider.realtimeModel!("gemini-3.8-live-extended-thinking").connect({ reasoning: { budgetTokens: 100 } })).rejects.toThrow("budgets");
    await expect(provider.realtimeModel!("gemini-3.8-live").connect({ providerOptions: { tools: [] } })).rejects.toThrow("shared session");
    expect(factory).not.toHaveBeenCalled();
  });

  it("does not complete background reasoning at intermediate spoken turn boundaries", async () => {
    const { provider } = fixture([
      { serverContent: { turnComplete: true, generationComplete: true, interactionStatus: "IN_PROGRESS", modelTurn: { parts: [{ text: "Checking" }, { inlineData: { data: "AQID", mimeType: "audio/pcm" } }] } } },
      { toolCall: { functionCalls: [{ id: "call-1", name: "weather", args: {} }] }, interactionStatus: "IN_PROGRESS" },
      { serverContent: { turnComplete: true, interactionStatus: "IDLE" } }
    ]);
    const session = await provider.realtimeModel!("gemini-3.8-live-extended-thinking").connect();
    const received = [];
    for await (const event of session.eventStream()) {
      received.push(event);
      if (event.type === "realtime-response-complete") break;
    }
    expect(received.filter((event) => event.type === "realtime-response-complete")).toHaveLength(1);
    expect(received).toContainEqual(expect.objectContaining({ type: "realtime-tool-call" }));
    expect(received).toContainEqual(expect.objectContaining({ type: "realtime-audio-output" }));
    expect(received).toContainEqual({ type: "realtime-provider-data", provider: "gemini", data: { interactionStatus: "IDLE" } });
    await session.close();
  });
});

describe("Gemini 4 Live", () => {
  const weather = tool({ name: "weather", schema: z.object({}), execute: () => "sunny" });

  it.each(["gemini-4-live", "gemini-live-1"])("%s uses the fast default and leaves function behavior unset", async (id) => {
    const { provider, sent } = fixture([{ serverContent: { turnComplete: true } }]);
    const model = provider.realtimeModel!(id);
    expect(model.capabilities.reasoningEfforts).toEqual(["minimal", "low", "medium", "high"]);
    const session = await model.connect({ tools: { weather } });
    expect(sent[0]).toMatchObject({ setup: { model: "models/" + id, generationConfig: { responseModalities: ["AUDIO"] } } });
    expect(sent[0]).not.toHaveProperty("setup.generationConfig.thinkingConfig");
    expect(sent[0]).not.toHaveProperty("setup.tools.0.functionDeclarations.0.behavior");
    await session.close();
  });

  it("reports the PCM rate from Live 1 audio frames", async () => {
    const { provider } = fixture([{ serverContent: { modelTurn: { parts: [
      { inlineData: { mimeType: "audio/pcm;rate=24000", data: "AQI=" } }
    ] } } }]);
    const session = await provider.realtimeModel!("gemini-live-1").connect();
    for await (const event of session.eventStream()) {
      if (event.type !== "realtime-audio-output") continue;
      expect(event.sampleRateHz).toBe(24000);
      break;
    }
    await session.close();
  });

  it("sends background thinking and waits for IDLE instead of the spoken turn boundary", async () => {
    const { provider, sent } = fixture([
      { serverContent: { turnComplete: true, interactionStatus: "IN_PROGRESS" } },
      { toolCall: { functionCalls: [{ id: "call-1", name: "weather", args: {} }] } },
      { serverContent: { interactionStatus: "IDLE" } }
    ]);
    const session = await provider.realtimeModel!("gemini-4-live").connect({
      tools: { weather }, reasoning: { effort: "high", includeThoughts: true }
    });
    expect(sent[0]).toMatchObject({ setup: {
      generationConfig: { thinkingConfig: { thinkingLevel: "HIGH", includeThoughts: true } },
      tools: [{ functionDeclarations: [expect.objectContaining({ name: "weather", behavior: "NON_BLOCKING" })] }]
    } });
    const received = [];
    for await (const event of session.eventStream()) {
      received.push(event);
      if (event.type === "realtime-response-complete") break;
    }
    expect(received).toContainEqual(expect.objectContaining({ type: "realtime-tool-call" }));
    expect(received.at(-1)).toMatchObject({ reason: "interaction-idle" });
    await session.close();
  });

  it("configures Live Translate as audio-only with provider-specific setup", async () => {
    const { provider, sent, factory } = fixture([
      { serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm", data: "AQID" } }] } } }
    ]);
    const model = provider.realtimeModel!("gemini-4-live-translate");
    expect(model.capabilities).toMatchObject({ vision: false, tools: false, reasoning: false,
      realtime: { audioInput: true, audioOutput: true, imageInput: false, tools: false } });
    await expect(model.connect({ translation: { targetLanguage: "es" }, tools: { weather } })).rejects.toThrow("does not support realtime tools");
    expect(factory).not.toHaveBeenCalled();
    const session = await model.connect({
      voice: "Kore",
      translation: { targetLanguage: "es", instructions: "Use formal Spanish." },
      providerOptions: { translationConfig: { echoTargetLanguage: false } }
    });
    expect(sent[0]).toMatchObject({ setup: {
      model: "models/gemini-4-live-translate",
      systemInstruction: { parts: [{ text: "Use formal Spanish." }] },
      generationConfig: {
        responseModalities: ["AUDIO"],
        translationConfig: { targetLanguageCode: "es", echoTargetLanguage: false },
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } } }
      }
    } });
    expect(sent[0]).not.toHaveProperty("setup.translationConfig");
    await expect(session.sendText("Hola")).rejects.toThrow("only supports audio input");
    await expect(session.sendToolResult({ toolCallId: "call-1", toolName: "weather", output: "sunny" }))
      .rejects.toThrow("does not support realtime tools");
    await session.sendAudio({ data: "AQID", mediaType: "audio/pcm;rate=16000" });
    expect(sent[1]).toEqual({ realtimeInput: { audio: { data: "AQID", mimeType: "audio/pcm;rate=16000" } } });
    for await (const event of session.eventStream()) {
      if (event.type !== "realtime-audio-output") continue;
      expect(event.audio).toEqual(new Uint8Array([1, 2, 3]));
      break;
    }
    await session.close();
  });
});
