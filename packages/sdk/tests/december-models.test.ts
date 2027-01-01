import { expect, it, vi } from "vitest";
import { defaultModelCatalog as catalog, generateText, generateImage } from "../src/index.js";
import { createQwen } from "../../qwen/src/index.js";
import { createVertex } from "../../vertex/src/index.js";
import { createGemini } from "../../gemini/src/index.js";
import { createAzureOpenAI } from "../../azure-openai/src/index.js";
import { createOllama } from "../../ollama/src/index.js";

const additions = {
  minimax: ["MiniMax-M4", "MiniMax-M4-Highspeed"],
  gemini: ["gemini-live-1", "gemini-live-duplex-1", "gemini-transcribe-1", "gemini-transcribe-live-1", "gemini-nano-banana-3", "gemini-decision-2", "lyria-4"],
  meta: ["muse-ember-1.0", "muse-ember-1.1", "muse-image-2.0", "muse-video-2.0"],
  openrouter: ["openai/gpt-6.3-astra", "minimax/minimax-m4", "deepseek/deepseek-v4.1-flash-1214", "qwen/qwen3.8-flash-next",
    "qwen/qwen4-35b-a3b", "google/gemini-nano-banana-3", "google/lyria-4", "meta/muse-ember-1.1"],
  qwen: ["qwen4-35b-a3b", "qwen-audio-3.1-understanding", "qwen-image-3.5"],
  "azure-openai": ["gpt-6.2-astra"],
  vertex: ["gemini-4-carbon", "gemini-nano-banana-3"],
  bedrock: ["us.zai.glm-5.4", "global.zai.glm-5.4"],
  ollama: ["qwen4", "deepseek-v4.1-flash:cloud"]
};

it.each(Object.entries(additions))("registers the published IDs on %s", (provider, ids) => {
  for (const modelId of ids) expect(catalog.find(provider, modelId)).toMatchObject({ provider, modelId });
});

it.each([["xai", "grok-build-0.1", "2026-11-19"], ["gemini", "lyria-realtime-exp", "2026-12-15"]])(
  "retains history without recommending %s/%s", (provider, model, retiredAt) => {
    const entry = catalog.find(provider, model);
    expect(entry?.lifecycle?.retiredAt).toBe(retiredAt);
    expect(entry?.recommendedFor).toBeUndefined();
  }
);

it.each(["gemini", "vertex"])("sends Nano Banana 3 generation on %s", async host => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: "AQI=" } }] } }] }));
  const provider = host === "gemini" ? createGemini({ apiKey: "test", fetch }) : createVertex({ apiKey: "test", fetch });
  const model = provider.imageGenerationModel!("gemini-nano-banana-3");
  const providerOptions = { generationConfig: { imageConfig: { background: "TRANSPARENT" } } };
  await expect(generateImage({ model, prompt: "boat", providerOptions, outputMimeType: "image/jpeg" })).rejects.toThrow("PNG");
  await expect(generateImage({ model, prompt: "boat", providerOptions: { generationConfig: { maxOutputTokens: 42 } } })).rejects.toThrow("maxOutputTokens");
  if (host === "gemini") {
    await expect(generateImage({ model, prompt: "boat", outputMimeType: "image/png" })).rejects.toThrow("TRANSPARENT");
    await expect(generateImage({ model, prompt: "boat", providerOptions: { generationConfig: {
      imageConfig: { imageOutputOptions: { mimeType: "image/png" } }
    } } })).rejects.toThrow("Vertex");
  }
  expect(fetch).not.toHaveBeenCalled();
  const result = await generateImage({ model, prompt: "boat", aspectRatio: "16:9", size: "2K", providerOptions, outputMimeType: "image/png" });
  expect(result.images[0].data).toEqual(new Uint8Array([1, 2]));
  expect(fetch.mock.calls[0][0]).toContain("gemini-nano-banana-3:generateContent");
  const { generationConfig } = JSON.parse(fetch.mock.calls[0][1].body);
  expect(generationConfig).not.toHaveProperty("responseMimeType");
  expect(generationConfig.imageConfig).toEqual({
    aspectRatio: "16:9", imageSize: "2K", background: "TRANSPARENT",
    ...(host === "vertex" && { imageOutputOptions: { mimeType: "image/png" } })
  });
});

it("restricts Vertex Nano Banana 3 to global for project authentication", () => {
  const vertex = createVertex({ projectId: "p", location: "us", accessToken: "test" });
  expect(() => vertex.imageGenerationModel!("gemini-nano-banana-3")).toThrow("global");
});

it("limits Vertex Carbon reasoning and maps its thinking level", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ candidates: [{ content: { parts: [{ text: "ok" }] }, finishReason: "STOP" }] }));
  const model = createVertex({ apiKey: "test", fetch })("gemini-4-carbon");
  expect(model.capabilities.reasoningEfforts).toEqual(["low", "medium", "high"]);
  await expect(generateText({ model, prompt: "hi", temperature: 0.1 })).rejects.toThrow();
  await generateText({ model, prompt: "hi", reasoning: { effort: "high" } });
  expect(JSON.parse(fetch.mock.calls[0][1].body).generationConfig.thinkingConfig.thinkingLevel.toLowerCase()).toBe("high");
});

it("maps Azure Astra 6.2 through Responses", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ id: "r", status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "ok" }] }] }));
  const model = createAzureOpenAI({ apiKey: "test", fetch, endpoint: "https://example.openai.azure.com" })("gpt-6.2-astra");
  expect(model.capabilities.reasoningEfforts).toContain("max");
  await generateText({ model, prompt: "hello", reasoning: { effort: "high" }, providerOptions: { apiMode: "responses" } });
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ model: model.modelId, reasoning: { effort: "high" } });
});

it.each(["qwen4", "qwen4:35b-a3b", "deepseek-v4.1-flash:cloud", "deepseek-v4.1-flash:1214-cloud"])("preserves Ollama tag %s", async id => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ done: true, message: { role: "assistant", content: "ok" } }));
  const model = createOllama({ fetch })(id);
  expect(model.capabilities.reasoning).toBe(true);
  await generateText({ model, prompt: "hi", reasoning: { effort: "high" } });
  expect(JSON.parse(fetch.mock.calls[0][1].body).model).toBe(id);
});

it("uses the Qwen Image 3.5 catalog ID through the shared image API", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({
    output: { choices: [{ message: { content: [{ image: "data:image/png;base64,AQI=" }] } }] }
  }));
  const qwen = createQwen({ apiKey: "test", fetch });
  const model = qwen.imageGenerationModel("qwen-image-3.5");
  expect(model.capabilities).toMatchObject({ imageGeneration: true, vision: true, embeddings: false });
  expect(() => qwen(model.modelId)).toThrow("dedicated");
  const result = await generateImage({
    model, prompt: "Transparent logo",
    providerOptions: { parameters: { force_rgba: true, response_format: "b64_json" } }
  });
  expect(result.images[0]).toEqual({ data: Uint8Array.of(1, 2), mediaType: "image/png" });
  expect(result.prompt).toBe("Transparent logo");
});
