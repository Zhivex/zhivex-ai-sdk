import { expect, it, vi } from "vitest";
import { generateImage, generateMusic, generateText } from "@zhivex-ai/core";
import { createOpenRouter } from "../src/index.js";

it("resolves Flash Next budget and rejects unsupported fixed effort", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }));
  const model = createOpenRouter({ apiKey: "test", fetch })("qwen/qwen3.8-flash-next");
  await generateText({ model, prompt: "hi", reasoning: { budgetTokens: 1000 } });
  expect(JSON.parse(fetch.mock.calls[0][1].body).reasoning).toEqual({ max_tokens: 1000 });
  await expect(model.generate({ messages: [], reasoning: { effort: "low" } })).rejects.toThrow("effort");
});

it("routes Nano Banana 3 image editing and extracts data URLs", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ choices: [{ message: { images: [{ image_url: { url: "data:image/jpeg;base64,AQ==" } }] } }] }));
  const model = createOpenRouter({ apiKey: "test", fetch }).imageGenerationModel!("google/gemini-nano-banana-3");
  const result = await generateImage({ model, prompt: "edit", aspectRatio: "1:1", images: [{ data: "AQ==", mediaType: "image/png" }] });
  expect(result.images[0]).toEqual({ mediaType: "image/jpeg", data: new Uint8Array([1]) });
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ model: model.modelId, modalities: ["image", "text"], image_config: { aspect_ratio: "1:1" } });
});

it("collects Lyria 4 audio deltas and fails on truncated audio", async () => {
  const delta = (data: string) => 'data: ' + JSON.stringify({ choices: [{ delta: { audio: { data } } }] }) + '\n\n';
  const fetch = vi.fn().mockResolvedValueOnce(new Response(delta("AQI=") + delta("AwQ=") + "data: [DONE]\n\n"))
    .mockResolvedValueOnce(new Response(delta("AAAA")));
  const model = createOpenRouter({ apiKey: "test", fetch }).musicGenerationModel!("google/lyria-4");
  const result = await generateMusic({ model, prompt: "piano" });
  expect(result.audio[0].data).toEqual(new Uint8Array([1, 2, 3, 4]));
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ stream: true, modalities: ["text", "audio"], model: model.modelId });
  await expect(generateMusic({ model, prompt: "piano" })).rejects.toThrow("Incomplete");
});

it.each(["anthropic/claude-opus-5.6", "anthropic/claude-sonnet-5.6"])("routes %s with mandatory reasoning", async id => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }));
  const model = createOpenRouter({ apiKey: "test", fetch })(id);
  expect(model.capabilities).toMatchObject({
    reasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
    structuredOutput: true, tools: true, vision: true, parallelToolCalls: false
  });
  await expect(model.generate({ messages: [], reasoning: { effort: "none" } })).rejects.toThrow("effort");
  await expect(model.stream({ messages: [], toolChoice: "required" })).rejects.toThrow("tool choice");
  expect(fetch).not.toHaveBeenCalled();
  await generateText({ model, prompt: "hi", reasoning: { effort: "high" } });
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ model: id, reasoning: { effort: "high" } });
});
