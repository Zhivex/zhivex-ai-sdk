import { expect, it, vi } from "vitest";
import { createMiniMax } from "../src/index.js";
import { createTextMessage, tool } from "@zhivex-ai/core";
import { z } from "zod";

const messages = [createTextMessage("user", "hello")];

it.each(["MiniMax-M4", "MiniMax-M4-Highspeed"])("preserves reasoning across %s tool calls", async id => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({
    choices: [{ finish_reason: "tool_calls", message: { reasoning_content: "plan",
      tool_calls: [{ id: "c", type: "function", function: { name: "lookup", arguments: "{}" } }] } }]
  })).mockResolvedValueOnce(Response.json({ choices: [{ finish_reason: "stop", message: { content: "ok" } }] }));
  const model = createMiniMax({ apiKey: "test", fetch })(id);
  const first = await model.generate({ messages, reasoning: { effort: "max" }, maxTokens: 100,
    tools: { lookup: tool({ name: "lookup", schema: z.object({}), execute: () => "done" }) } });
  expect(fetch.mock.calls[0][0]).toBe("https://api.minimax.io/v1/chat/completions");
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ model: id, reasoning_effort: "max", max_completion_tokens: 100, tools: [{ type: "function" }] });
  expect(first.finishReason).toBe("tool-calls");
  const result = await model.generate({ messages: [...messages, ...first.messages, { role: "tool", parts: [
    { type: "tool-result", toolResult: { toolCallId: "c", toolName: "lookup", output: "done" } }
  ] }] });
  expect(result.text).toBe("ok");
  expect(JSON.parse(fetch.mock.calls[1][1].body).messages[1]).toMatchObject({ reasoning_content: "plan", tool_calls: [{ id: "c" }] });
});

it("declares tier-c agent capabilities without a durable agent contract", () => {
  const model = createMiniMax({ apiKey: "test", fetch: vi.fn() })("MiniMax-M4");
  expect(model.capabilities.agentCapabilities).toMatchObject({
    supportTier: "tier-c",
    durableAgent: false,
    toolChoiceNone: false,
    approvalRequests: false
  });
});

it("streams reasoning and usage and rejects unsupported options and invalid credentials", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response(
    'data: {"choices":[{"delta":{"reasoning_content":"plan","content":"yes"},"finish_reason":"stop"}]}\n\n' +
    'data: {"choices":[],"usage":{"total_tokens":3}}\n\ndata: [DONE]\n\n'
  )).mockResolvedValueOnce(new Response("unauthorized", { status: 401 }));
  const model = createMiniMax({ apiKey: "test", fetch })("MiniMax-M4");
  await expect(model.generate({ messages, reasoning: { effort: "none" } })).rejects.toThrow("reasoning");
  await expect(model.generate({ messages, structuredOutput: { mode: "native", schema: z.object({}) } })).rejects.toThrow("native");
  const events = [];
  for await (const event of await model.stream!({ messages })) events.push(event);
  expect(events).toMatchObject([{ type: "text-delta", textDelta: "yes" }, { type: "provider-data", provider: "minimax" }, { type: "finish", usage: { totalTokens: 3 } }]);
  await expect(model.generate({ messages })).rejects.toMatchObject({ status: 401 });
});
