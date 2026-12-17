import { expect, it, vi } from "vitest";
import { createQwen } from "../src/index.js";
import { generateText, type ModelMessage } from "@zhivex-ai/core";

it.each([
  [undefined, "dashscope-intl.aliyuncs.com"],
  ["example", "example.ap-southeast-1.maas.aliyuncs.com"]
] as const)("handles audio generation and streaming in workspace %s", async (workspaceId, host) => {
  const chunk = (text: string, finish_reason?: string) => ({ output: { choices: [{ message: { content: [{ text }] }, finish_reason }] } });
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(chunk("ok", "stop")))
    .mockResolvedValueOnce(new Response([chunk("ok"), chunk("", "stop")].map(item => "data: " + JSON.stringify(item) + "\n\n").join("")));
  const model = createQwen({ apiKey: "test", workspaceId, fetch })("qwen-audio-3.1-understanding");
  const messages: ModelMessage[] = [{ role: "user", parts: [{ type: "text", text: "describe" }, { type: "audio", data: "AQI=", mediaType: "audio/wav" }] }];
  await expect(generateText({ model, messages })).resolves.toMatchObject({ text: "ok" });
  expect(fetch.mock.calls[0][0]).toBe("https://" + host + "/api/v1/services/aigc/multimodal-generation/generation");
  expect(JSON.parse(fetch.mock.calls[0][1].body).input.messages[0].content[1]).toEqual({
    type: "input_audio", input_audio: { data: "data:audio/wav;base64,AQI=", format: "wav" }
  });
  const events = [];
  for await (const event of await model.stream!({ messages })) events.push(event);
  expect(events).toMatchObject([{ type: "text-delta", textDelta: "ok" }, { type: "finish", finishReason: "stop" }]);
  expect(fetch.mock.calls[1][1].headers["X-DashScope-SSE"]).toBe("enable");
  await expect(generateText({ model, prompt: "missing audio" })).rejects.toThrow("audio");
});

it("uses Qwen4 chat and Responses mappings for the open model", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }))
    .mockResolvedValueOnce(Response.json({ id: "r", status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "ok" }] }] }));
  const model = createQwen({ apiKey: "test", fetch })("qwen4-35b-a3b");
  expect(model.capabilities).toMatchObject({ vision: true, tools: true, structuredOutput: true });
  for (const apiMode of ["chat", "responses"] as const) {
    await generateText({ model, prompt: "hello", providerOptions: { apiMode }, maxTokens: 128, reasoning: { effort: "high" } });
    expect(JSON.parse(fetch.mock.calls.at(-1)[1].body)).toMatchObject({ model: model.modelId,
      ...(apiMode === "chat" ? { max_completion_tokens: 128 } : { max_output_tokens: 128 }) });
  }
});
