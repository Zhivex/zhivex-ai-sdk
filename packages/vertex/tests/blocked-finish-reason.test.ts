import { describe, expect, it } from "vitest";
import { streamText, type ModelMessage, type StreamEvent } from "@zhivex-ai/core";
import { createVertex } from "../src/index.js";

const messages: ModelMessage[] = [{ role: "user", parts: [{ type: "text", text: "hello" }] }];
const usageMetadata = { promptTokenCount: 3, totalTokenCount: 3 };
const blocked = (blockReason: string) => ({ promptFeedback: { blockReason }, usageMetadata });
const candidate = (finishReason: string) => ({ candidates: [{ index: 0, content: { parts: [] }, finishReason }], usageMetadata });
const provider = (reply: unknown) => createVertex({
  projectId: "project", accessToken: "test", location: "global",
  fetch: (async (url: unknown) => String(url).includes("streamGenerateContent")
    ? new Response(`data: ${JSON.stringify(reply)}\n\n`) : Response.json(reply)) as unknown as typeof fetch
});

describe.each(["gemini-3.7-flash", "gemini-4-neon"])("%s blocked responses", (modelId) => {
  it.each([
    [blocked("SAFETY"), "SAFETY", "SAFETY"],
    [blocked("MODEL_ARMOR"), "MODEL_ARMOR", "MODEL_ARMOR"],
    [blocked("JAILBREAK"), "SAFETY", "JAILBREAK"],
    [candidate("SAFETY"), "SAFETY", "SAFETY"],
    [candidate("MODEL_ARMOR"), "MODEL_ARMOR", "MODEL_ARMOR"]
  ])("reports %j as content-filter", async (reply, reason, groundedReason) => {
    const model = provider(reply)(modelId);
    const expected = { finishReason: "content-filter", providerFinishReason: reason };
    expect(await model.generate({ messages })).toMatchObject(expected);
    const events: StreamEvent[] = [];
    for await (const event of await model.stream!({ messages })) events.push(event);
    expect(events.filter((event) => event.type === "finish")).toEqual([expect.objectContaining(expected)]);
    expect(await streamText({ model, prompt: "hello" }).collect()).toMatchObject(expected);
    expect(await provider(reply).groundedLanguageModel!(modelId).generate({ messages }))
      .toMatchObject({ finishReason: "content-filter", providerFinishReason: groundedReason });
  });

  it("ignores an unspecified block reason", async () => {
    const host = provider({ ...candidate("STOP"), promptFeedback: { blockReason: "BLOCKED_REASON_UNSPECIFIED" } });
    expect(await host(modelId).generate({ messages })).toMatchObject({ finishReason: "stop" });
    expect(await streamText({ model: host(modelId), prompt: "hello" }).collect()).toMatchObject({ finishReason: "stop" });
    expect(await host.groundedLanguageModel!(modelId).generate({ messages })).toMatchObject({ finishReason: "stop" });
  });
});
