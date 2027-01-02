import { describe, expect, it } from "vitest";
import { generateText, streamText, type LanguageModel, type ModelMessage, type StreamEvent } from "@zhivex-ai/core";
import { createGemini } from "../src/index.js";
import { normalizeGenerateContentFinish } from "../src/transport.js";

const messages: ModelMessage[] = [{ role: "user", parts: [{ type: "text", text: "hello" }] }];
const usageMetadata = { promptTokenCount: 3, totalTokenCount: 3 };
const blocked = (blockReason: string) => ({ promptFeedback: { blockReason }, usageMetadata });
const candidate = (finishReason?: string, extra: object = {}) =>
  ({ candidates: [{ index: 0, content: { parts: [] }, ...(finishReason ? { finishReason } : {}), ...extra }], usageMetadata });

/** Each reply is one response; an array is a multi-chunk stream. */
const provider = (...replies: unknown[]) => createGemini({ apiKey: "test", fetch: (async (url: unknown) => {
  const reply = replies.length > 1 ? replies.shift() : replies[0];
  if (!String(url).includes("streamGenerateContent")) return Response.json(reply);
  const chunks = Array.isArray(reply) ? reply : [reply];
  return new Response(chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join(""));
}) as unknown as typeof fetch });

const finishes = async (model: LanguageModel<any>) => {
  const events: StreamEvent[] = [];
  for await (const event of await model.stream!({ messages })) events.push(event);
  return events.filter((event) => event.type === "finish");
};

describe.each(["gemini-3.7-flash", "gemini-4-neon"])("%s blocked responses", (modelId) => {
  it.each(["SAFETY", "OTHER", "BLOCKLIST", "PROHIBITED_CONTENT", "IMAGE_SAFETY"])("reports a prompt blocked with %s", async (reason) => {
    const model = provider(blocked(reason))(modelId);
    const expected = { finishReason: "content-filter", providerFinishReason: reason, usage: { inputTokens: 3, totalTokens: 3 } };
    expect(await model.generate({ messages })).toMatchObject({ text: "", ...expected });
    expect(await finishes(model)).toEqual([expect.objectContaining(expected)]);
    expect(await generateText({ model, prompt: "hello" })).toMatchObject(expected);
    expect(await streamText({ model, prompt: "hello" }).collect()).toMatchObject(expected);
  });

  it.each(["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT", "IMAGE_RECITATION", "ESCALATION"])(
    "maps a %s candidate to content-filter", async (reason) => {
      const model = provider(candidate(reason))(modelId);
      const expected = { finishReason: "content-filter", providerFinishReason: reason };
      expect(await model.generate({ messages })).toMatchObject(expected);
      expect(await finishes(model)).toEqual([expect.objectContaining(expected)]);
    });

  it("ignores an unspecified block reason", async () => {
    const model = provider({ ...candidate("STOP"), promptFeedback: { blockReason: "BLOCK_REASON_UNSPECIFIED" } })(modelId);
    expect(await model.generate({ messages })).toMatchObject({ finishReason: "stop", providerFinishReason: "STOP" });
    expect(await finishes(model)).toEqual([expect.objectContaining({ finishReason: "stop" })]);
  });

  it("emits one finish with trailing usage for repeated prompt feedback", async () => {
    const feedback = { promptFeedback: { blockReason: "SAFETY" } };
    const model = provider([feedback, feedback, { usageMetadata }])(modelId);
    expect(await finishes(model)).toEqual([expect.objectContaining({ finishReason: "content-filter", usage: expect.objectContaining({ totalTokens: 3 }) })]);
  });

  it.each([
    [blocked("OTHER"), "content-filter", "OTHER"],
    [candidate("SAFETY"), "content-filter", "SAFETY"],
    [candidate("OTHER"), "unknown", "OTHER"],
    [candidate("STOP"), "stop", "STOP"]
  ])("reports %j in grounded generation", async (reply, finishReason, providerFinishReason) => {
    expect(await provider(reply).groundedLanguageModel!(modelId).generate({ messages })).toMatchObject({ finishReason, providerFinishReason });
  });
});

it("keeps cumulative usage when a later long decode segment is blocked", async () => {
  const segment = candidate("CONTINUATION", { continuationToken: "next" });
  const expected = { finishReason: "content-filter", providerFinishReason: "SAFETY", providerRequestCount: 2, usage: { totalTokens: 6 } };
  expect(await provider(segment, blocked("SAFETY"))("gemini-4-neon").generate({ messages })).toMatchObject(expected);
  expect(await finishes(provider(segment, blocked("SAFETY"))("gemini-4-neon"))).toMatchObject([expected]);
});

it("leaves a cut stream without a finish", async () => {
  expect(await finishes(provider(candidate())("gemini-3.7-flash"))).toEqual([]);
  expect(await finishes(provider(blocked("BLOCK_REASON_UNSPECIFIED"))("gemini-3.7-flash"))).toEqual([]);
});

it("normalizes other outcomes like the shared mapper", () => {
  expect(normalizeGenerateContentFinish(candidate("STOP"), { hasToolCalls: true })).toEqual({ finishReason: "tool-calls", providerFinishReason: "STOP" });
  expect(normalizeGenerateContentFinish(candidate("MAX_TOKENS"))).toEqual({ finishReason: "length", providerFinishReason: "MAX_TOKENS" });
  expect(normalizeGenerateContentFinish({})).toEqual({ finishReason: undefined, providerFinishReason: undefined });
});
