import { expect, it } from "vitest";
import { z } from "zod";
import { createMockLanguageModel, generateText, streamText, tool } from "../src/index.js";

it("stops generateText between steps after cancellation through the SDK facade", async () => {
  const controller = new AbortController();
  const reason = new Error("cancelled");
  const stop = tool({ name: "stop", schema: z.object({}), execute: () => { controller.abort(reason); return "stopped"; } });
  // A second model call would fail with the mock's exhausted-responses error.
  const model = createMockLanguageModel({ responses: [{
    messages: [{ role: "assistant", parts: [{ type: "tool-call", toolCall: { id: "call", name: "stop", input: {} } }] }],
    finishReason: "tool-calls"
  }] });
  await expect(generateText({ model, prompt: "go", maxSteps: 2, tools: { stop }, abortSignal: controller.signal })).rejects.toBe(reason);
});

it("keeps order and metadata in unchanged redacted streams through the SDK facade", async () => {
  const data = { type: "provider-data" as const, provider: "mock", data: { signature: "a" } };
  const providerMetadata = { signature: "b" };
  const model = createMockLanguageModel({ capabilities: { preserveStreamPartOrder: true }, streamEvents: [[
    data, { type: "text-delta", textDelta: "hello", providerMetadata }, { type: "finish", finishReason: "stop" }
  ]] });
  const result = await streamText({ model, prompt: "go", redaction: {} }).collect();
  expect(result.messages.at(-1)?.parts).toEqual([data, { type: "text", text: "hello", providerMetadata }]);
});
