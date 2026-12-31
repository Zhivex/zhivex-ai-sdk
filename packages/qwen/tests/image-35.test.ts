import { describe, expect, it, vi } from "vitest";
import { ConfigurationError, ProviderHTTPError, ValidationError, type ImageGenerationModel } from "@zhivex-ai/core";
import { createQwen, type QwenImage35Parameters } from "../src/index.js";

const id = "qwen-image-3.5";
const url = "https://example.com/first.png";
const ref = { uri: url, mediaType: "image/png" };
const choice = (image: string) => ({ message: { role: "assistant", content: [{ image }] } });
const response = { output: { choices: [choice(url)] }, usage: { output_image_count: 1 } };

function setup(body: unknown = response) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(body));
  const qwen = createQwen({ apiKey: "test", workspaceId: "ws-test", region: "singapore", fetch });
  const model = qwen.imageGenerationModel(id);
  const request = () => JSON.parse(String(fetch.mock.calls[0]![1]!.body));
  return { fetch, qwen, model, request };
}

describe("Qwen Image 3.5", () => {
  it("generates transparent PNGs with native dimensions, preserving the model and regional endpoint", async () => {
    const { model, fetch, request } = setup();
    const parameters: QwenImage35Parameters = { force_rgba: true, prompt_extend: false, seed: 0, watermark: false };
    const result = await model.generateImage({
      prompt: "Transparent logo", size: "2048*2048", count: 1, outputMimeType: "image/png",
      providerOptions: { parameters }
    });
    expect(fetch.mock.calls[0]![0]).toBe("https://ws-test.ap-southeast-1.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation");
    expect(fetch.mock.calls[0]![1]?.redirect).toBe("error");
    expect(fetch.mock.calls[0]![1]?.headers).not.toHaveProperty("X-DashScope-Async");
    expect(request()).toEqual({
      model: id, input: { messages: [{ role: "user", content: [{ text: "Transparent logo" }] }] },
      parameters: { ...parameters, n: 1, size: "2048*2048" }
    });
    expect(result).toEqual({ images: [ref], rawResponse: response });
  });

  it("resubmits the prior result first and accepts agent editing with ten ordered references", async () => {
    const { model, request } = setup();
    const images = [ref, ...Array.from({ length: 9 }, (_, i) => ({ data: Uint8Array.of(i), mediaType: "image/jpeg" }))];
    const result = await model.generateImage({
      images, prompt: "Move the vase", aspectRatio: "16:9",
      providerOptions: { consistent_edit: true, parameters: { prompt_extend_mode: "agent", enable_thinking: true } }
    });
    expect(request().input.messages).toEqual([{ role: "user", content: [
      { image: url }, ...images.slice(1).map((_, i) => ({ image: "data:image/jpeg;base64," + Buffer.from([i]).toString("base64") })),
      { text: "Move the vase" }
    ] }]);
    expect(request().parameters).toEqual({ size: "1664*928", consistent_edit: true, prompt_extend_mode: "agent", enable_thinking: true });
    expect(result.images[0]).toEqual(ref);
  });

  it("keeps server defaults and all six choices in order", async () => {
    const urls = Array.from({ length: 6 }, (_, i) => url + "?i=" + i);
    const { model, request } = setup({ output: { choices: urls.map(choice) } });
    const result = await model.generateImage({ prompt: "Poster", count: 6 });
    expect(request().parameters).toEqual({ n: 6 });
    expect(result.images.map(item => item.uri)).toEqual(urls);
  });

  it("decodes the DashScope data URL and preserves the actual media type", async () => {
    const { model } = setup({ output: { choices: [choice("data:image/webp;base64,AQI=")] } });
    const result = await model.generateImage({ prompt: "Poster", providerOptions: { response_format: "b64_json" } });
    expect(result.images).toEqual([{ data: Uint8Array.of(1, 2), mediaType: "image/webp" }]);
  });

  it.each([
    { prompt: " " }, { images: Array(11).fill(ref) }, { negativePrompt: "red" },
    { providerOptions: { parameters: { negative_prompt: "red" } } },
    { count: 0 }, { providerOptions: { n: 7 } }, { count: 1.5 },
    { size: "1024x1024" }, { size: "511*512" }, { size: "2048*2049" }, { size: "256*2304" },
    { providerOptions: { seed: -1 } }, { providerOptions: { seed: 2147483648 } },
    { providerOptions: { prompt_extend_mode: "auto" } }, { providerOptions: { force_rgba: "true" } },
    { providerOptions: { parameters: { consistent_edit: true } } },
    { images: [ref], providerOptions: { consistent_edit: true, parameters: { force_rgba: true } } },
    { providerOptions: { response_format: "base64" } },
    { count: 2, providerOptions: { parameters: { response_format: "b64_json" } } },
    { images: [{ ...ref, uri: "file:///bad" }] }, { images: [{ ...ref, mediaType: "video/mp4" }] },
    { images: [{ ...ref, uri: "data:image/png;base64,!!!" }] }, { outputMimeType: "image/jpeg" }
  ])("rejects invalid request %# before fetching", async input => {
    const { model, fetch } = setup();
    const dynamic: ImageGenerationModel = model;
    await expect(dynamic.generateImage({ prompt: "test", ...input })).rejects.toThrow(ConfigurationError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([null, {}, { output: { choices: [] } }, { output: { choices: [{ message: { content: [{ text: "no image" }] } }] } },
    { output: { choices: [choice("")] } }, { output: { choices: [choice("not a URL")] } }
  ])("rejects malformed success %#", async body => {
    await expect(setup(body).model.generateImage({ prompt: "test" })).rejects.toThrow(ValidationError);
  });

  it("submits a job once and polls with the existing task client", async () => {
    const { model, qwen, fetch, request } = setup({ output: { task_id: "job", task_status: "PENDING" } });
    const operation = await model.submit({ prompt: "Edit", images: [ref], providerOptions: { consistent_edit: true } });
    expect(operation).toMatchObject({ name: "job", done: false });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]![0]).toMatch(/\/services\/aigc\/image-generation\/generation$/);
    expect(fetch.mock.calls[0]![1]?.headers).toMatchObject({ "X-DashScope-Async": "enable" });
    expect(request().parameters).toEqual({ consistent_edit: true });
    fetch.mockResolvedValueOnce(Response.json({ output: { task_id: "job", task_status: "SUCCEEDED", ...response.output } }));
    expect(await qwen.tasks.get({ name: operation.name })).toMatchObject({ done: true, response: response.output });
    expect(fetch.mock.calls[1]![0]).toMatch(/\/tasks\/job$/);
    expect(qwen.imageGenerationModel("qwen-image-3.0")).not.toHaveProperty("submit");
  });

  it("requires URL output and a valid task identity on submission", async () => {
    const { model, fetch } = setup();
    await expect(model.submit({ prompt: "test", providerOptions: { response_format: "b64_json" } })).rejects.toThrow(ConfigurationError);
    expect(fetch).not.toHaveBeenCalled();
    await expect(model.submit({ prompt: "test" })).rejects.toThrow(ValidationError);
  });

  it.each(["bad/id", "..", "job 1", "job?query", "job#fragment", "bad\\id", "\ud800"])(
    "rejects an unpollable task ID on submission (%#)",
    async task_id => {
      const { model, fetch } = setup({ output: { task_id, task_status: "PENDING" } });
      await expect(model.submit({ prompt: "test" })).rejects.toThrow(ValidationError);
      expect(fetch).toHaveBeenCalledTimes(1);
    }
  );

  it("preserves a valid opaque ID and encodes it only when polling", async () => {
    const task_id = "job+🖼";
    const { model, qwen, fetch } = setup({ output: { task_id, task_status: "PENDING" } });
    const job = await model.submit({ prompt: "test" });
    expect(job.name).toBe(task_id);
    await qwen.tasks.get({ name: job.name });
    expect(fetch.mock.calls[1]![0]).toMatch(/\/tasks\/job%2B%F0%9F%96%BC$/);
  });

  it("surfaces provider failures without retrying a billable submission by default", async () => {
    const { model, fetch } = setup({ output: { task_status: "FAILED", code: "InvalidParameter" } });
    await expect(model.submit({ prompt: "test" })).rejects.toThrow(ProviderHTTPError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
