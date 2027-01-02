import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hostedTool, type ModelMessage, type StreamEvent } from "@zhivex-ai/core";
import * as root from "../src/index.js";
import * as neon from "../src/neon.js";
import * as profiles from "../src/profiles.js";
import * as transport from "../src/transport.js";
import { capabilities } from "../src/capabilities.js";
import type { GenerateContentPolicy, GenerateContentRequest } from "../src/transport.js";

const messages: ModelMessage[] = [{ role: "user", parts: [{ type: "text", text: "Hi" }] }];
const wire = (parts: unknown[], extra: Record<string, unknown> = { finishReason: "STOP" }) => ({
  candidates: [{ index: 0, content: { role: "model", parts }, ...extra }],
  usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 }
});
const call = { functionCall: { name: "lookup", args: {} } };
const segment = wire([{ text: "a" }], { finishReason: "CONTINUATION", continuationToken: "next" });
const sse = (...frames: unknown[]) => new Response(frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(""), {
  headers: { "content-type": "text/event-stream" }
});

const host = (replies: unknown[], policy?: GenerateContentPolicy, modelId = "gemini-3.8-flash") => {
  const sent: Array<{ action: string; body: any; continuationToken?: string }> = [];
  const model = transport.createGenerateContentModel({
    provider: "my-host", modelId, capabilities, policy,
    send: async (request: GenerateContentRequest) => {
      sent.push({ action: request.action, body: JSON.parse(JSON.stringify(request.body)), continuationToken: request.continuationToken });
      const reply = replies.shift();
      if (reply instanceof Response) return reply;
      return request.action === "generateContent" ? Response.json(reply) : sse(reply);
    }
  });
  return { model, sent };
};
const collect = async (stream: Promise<AsyncIterable<StreamEvent>>) => {
  const events: StreamEvent[] = [];
  for await (const event of await stream) events.push(event);
  return events;
};
const mark = (text: string): StreamEvent => ({ type: "text-delta", textDelta: text });

describe("createGenerateContentModel", () => {
  it("builds the request with host extensions", async () => {
    const { model, sent } = host([wire([{ text: "ok" }])], {
      bodyFields: () => ({ store: false }),
      mapHostedTool: (tool) => tool.type === "custom" ? { mapped: {} } : undefined,
      retrievalConfig: () => ({ languageCode: "es" })
    });
    const tools = { custom: hostedTool({ name: "custom", type: "custom", provider: "my-host" }) };
    const result = await model.generate({ messages, tools, toolChoice: "required", maxTokens: 10, reasoning: { effort: "low" }, providerOptions: { store: true } });
    expect(model.provider).toBe("my-host");
    expect(sent[0]).toEqual({ action: "generateContent", continuationToken: undefined, body: {
      store: false, contents: [{ role: "user", parts: [{ text: "Hi" }] }], tools: [{ mapped: {} }],
      toolConfig: { retrievalConfig: { languageCode: "es" }, functionCallingConfig: { mode: "ANY" } },
      generationConfig: { maxOutputTokens: 10, thinkingConfig: { thinkingLevel: "low" } }
    } });
    expect(result).toMatchObject({ text: "ok", finishReason: "stop", usage: { inputTokens: 3, totalTokens: 5 } });
  });

  it("runs host validation before sending and rejects failed responses", async () => {
    const blocked = host([], { validate: () => { throw new Error("blocked"); } });
    await expect(blocked.model.generate({ messages })).rejects.toThrow("blocked");
    await expect(blocked.model.stream({ messages })).rejects.toThrow("blocked");
    expect(blocked.sent).toHaveLength(0);
    const failed = host([new Response("no", { status: 400 })]);
    await expect(failed.model.generate({ messages })).rejects.toMatchObject({ status: 400 });
  });

  it("rejects hosted tools of another provider", async () => {
    const tools = { other: hostedTool({ name: "other", type: "other", provider: "gemini" }) };
    await expect(host([]).model.generate({ messages, tools })).rejects.toThrow('Provider "my-host"');
  });

  it("keeps both response policies", async () => {
    const immediate = await host([wire([call])]).model.generate({ messages });
    expect(immediate.messages[0]!.parts[0]).toMatchObject({ toolCall: { id: "lookup-0" } });
    const policy = { responsePolicy: "validated" } as const;
    const validated = await host([wire([call])], policy).model.generate({ messages });
    expect(validated.messages[0]!.parts[0]).toMatchObject({ toolCall: { id: "my-host-call-0" } });
    const truncated = wire([call], { finishReason: "MAX_TOKENS" });
    await expect(host([truncated], policy).model.generate({ messages })).rejects.toMatchObject({
      provider: "my-host", diagnosticCode: "MY_HOST_STREAM_TOOL_RESPONSE_INCOMPLETE"
    });
    await expect(collect(host([wire([call], {})], policy).model.stream({ messages }))).rejects.toMatchObject({
      diagnosticCode: "MY_HOST_STREAM_TOOL_TRUNCATED"
    });
  });

  describe.each(["immediate", "validated"] as const)("%s policy", (responsePolicy) => {
    it("tags thoughts with the host and never replays them", async () => {
      const { model, sent } = host([wire([{ text: "hmm", thought: true }, { text: "ok" }]), wire([{ text: "ok" }])], { responsePolicy });
      const first = await model.generate({ messages, reasoning: { includeThoughts: true } });
      expect(first.messages[0]!.parts[0]).toMatchObject({ type: "provider-data", provider: "my-host" });
      await model.generate({ messages: [...messages, ...first.messages, ...messages] });
      expect(sent[1]!.body.contents[1]).toEqual({ role: "model", parts: [{ text: "ok" }] });
    });

    it("interleaves host events across long decode segments", async () => {
      const { model, sent } = host([segment, wire([{ text: "b" }]), segment, wire([{ text: "b" }])], {
        responsePolicy, longDecode: true,
        resultParts: (_, segments) => [{ type: "text", text: String(segments.length) }],
        observeStream: () => ({ start: () => [mark("<")], chunk: () => [mark(".")], segmentEnd: () => [mark("|")] })
      });
      expect(await model.generate({ messages })).toMatchObject({ text: "ab2", providerRequestCount: 2 });
      expect(sent[1]).toMatchObject({ continuationToken: "next", body: { continuationToken: "next" } });
      const events = await collect(model.stream({ messages }));
      const text = events.map((event) => event.type === "text-delta" ? event.textDelta : "").join("");
      expect(text).toBe("<a.|b..");
      expect(events).toContainEqual({ type: "provider-data", provider: "my-host", data: { type: "generate-content-continuation", continuationToken: "next" } });
      expect(events.at(-1)).toMatchObject({ type: "finish", providerRequestCount: 2 });
    });
  });
});

describe("transport entrypoints", () => {
  it("keeps deprecated aliases", async () => {
    expect(root.usesGeminiThinkingLevel).toBe(profiles.usesGeminiThinkingLevel);
    expect(root.geminiImageGenerationConfig).toBe(profiles.geminiImageGenerationConfig);
    expect(neon.neonThinkingLevels).toBe(profiles.gemini4NeonThinkingLevels);
    expect(neon.generateNeonContent).toBe(transport.generateLongDecodeContent);
    expect(Object.keys(neon)).toHaveLength(16);
    const keys: string[] = [];
    for await (const chunk of neon.streamNeonContent(sse(segment), async () => sse(wire([{ text: "b" }])), new AbortController().signal)) {
      keys.push(...Object.keys(chunk));
    }
    expect(keys).toEqual(expect.arrayContaining(["neonContinuationToken", "neonSegmentEnd"]));
    expect(keys).not.toContain("longDecodeSegmentEnd");
  });

  it("preserves helper identity without root re-exports", () => {
    expect(transport.googleSearchTool).toBe(root.googleSearchTool);
    expect(root).not.toHaveProperty("createGenerateContentModel");
    expect(root).not.toHaveProperty("usesGeminiLongDecode");
  });

  it("does not load the direct Gemini adapter", () => {
    const dir = new URL("../src/", import.meta.url);
    const files = ["transport.ts", "profiles.ts", ...readdirSync(new URL("transport/", dir)).map((file) => `transport/${file}`)];
    for (const file of files) {
      const source = readFileSync(new URL(file, dir), "utf8");
      for (const [, target] of source.matchAll(/from "(\.[^"]+)"/g)) {
        const path = new URL(target!, new URL(file, dir)).pathname.slice(dir.pathname.length);
        expect(path).toMatch(/^(transport\/|profiles\.js|encoding\.js)/);
      }
    }
  });
});
