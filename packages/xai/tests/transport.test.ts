import { afterEach, expect, it, vi } from "vitest";
import { hostedTool, providerDataPart, type ModelMessage } from "@zhivex-ai/core";
import { createXAI } from "../src/index.js";

const messages: ModelMessage[] = [{ role: "user", parts: [{ type: "text", text: "hello" }] }];
const setup = (body: unknown = { id: "r1", status: "completed", output: [] }) => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(body));
  return { fetch, model: createXAI({ apiKey: "key", fetch, headers: { "x-app": "1" } })("grok-4.5") };
};
const sent = (fetch: ReturnType<typeof setup>["fetch"]) => {
  const [url, init] = fetch.mock.lastCall!;
  return { url, init: init!, body: JSON.parse(String(init!.body)) };
};

afterEach(() => vi.restoreAllMocks());

it("sends xAI credentials and reports xAI on tool call errors", async () => {
  const { fetch, model } = setup({ id: "r1", status: "completed", output: [{ type: "function_call", call_id: "c", name: "f", arguments: "{" }] });
  await expect(model.generate({ messages, providerOptions: { headers: { authorization: "Bearer other" } } })).rejects.toMatchObject({
    provider: "xai", diagnosticCode: "OPENAI_RESPONSES_TOOL_CALL_INVALID", reason: "invalid_json"
  });
  expect(sent(fetch).init).toMatchObject({ redirect: "manual", headers: { authorization: "Bearer key", "x-app": "1" } });
});

it("keeps accepting OpenAI-tagged tools and history", async () => {
  const { fetch, model } = setup();
  const result = await model.generate({
    messages: [...messages, { role: "assistant", parts: [providerDataPart("openai", { responseId: "r0" })] }, ...messages],
    tools: { web: hostedTool({ provider: "openai", type: "web_search", name: "web" }) }
  });
  expect(sent(fetch).body).toMatchObject({ previous_response_id: "r0", tools: [{ type: "web_search" }] });
  expect(result.messages![0]!.parts).toEqual([providerDataPart("xai", { responseId: "r1" })]);
});

it("routes chat mode and warns once across instances", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { fetch, model } = setup({ choices: [{ message: { content: "hi" }, finish_reason: "stop" }] });
  await model.generate({ messages, providerOptions: { apiMode: "chat", conversationId: "c1" } });
  expect(sent(fetch).url).toBe("https://api.x.ai/v1/chat/completions");
  expect(sent(fetch).init.headers).toMatchObject({ "x-grok-conv-id": "c1" });
  await model.generate({ messages, seed: 1 });
  await setup().model.generate({ messages, seed: 1 });
  expect(warn).toHaveBeenCalledOnce();
  expect(warn.mock.calls[0]![0]).toContain('Provider "xai"');
});
