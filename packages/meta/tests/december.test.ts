import { expect, it, vi } from "vitest";
import { generateImage, generateText, generateVideo } from "@zhivex-ai/core";
import { createMeta } from "../src/index.js";

it.each(["muse-ember-1.0", "muse-ember-1.1"])("sends %s via Chat and Responses", async id => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: "done" }, finish_reason: "stop" }] }))
    .mockResolvedValueOnce(Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "done" }] }] }));
  const model = createMeta({ apiKey: "test", fetch })(id);
  expect(model.capabilities.reasoningEfforts).toContain("max");
  for (const mode of ["chat", "responses"] as const) {
    await generateText({ model, prompt: "hello", reasoning: { effort: "max" }, providerOptions: { apiMode: mode } });
    expect(JSON.parse(fetch.mock.calls.at(-1)[1].body)).toMatchObject({
      model: id, ...(mode === "chat" ? { reasoning_effort: "max" } : { reasoning: { effort: "max" } })
    });
  }
});

it("maps Muse Image generation, edits and output formats", async () => {
  const fetch = vi.fn(async () => Response.json({ data: [{ b64_json: "AQI=" }] }));
  const model = createMeta({ apiKey: "test", fetch }).imageGenerationModel!("muse-image-2.0");
  const result = await generateImage({ model, prompt: "boat", size: "1280x720" });
  expect(result.images[0]).toEqual({ mediaType: "image/webp", data: new Uint8Array([1, 2]) });
  expect(fetch.mock.calls[0][0]).toMatch(/images\/generations$/);
  await generateImage({ model, prompt: "edit @Image1", images: [{ uri: "file-abc", mediaType: "image/png" }], outputMimeType: "image/jpeg" });
  expect(fetch.mock.calls[1][0]).toMatch(/images\/edits$/);
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ model: model.modelId, images: [{ file_id: "file-abc" }], output_format: "jpeg" });
  await expect(generateImage({ model, prompt: "boat", count: 11 })).rejects.toThrow("1–10");
});

it("polls a Muse Video job and downloads only completed MP4 files", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ id: "video_1", status: "queued" }))
    .mockResolvedValueOnce(Response.json({ id: "video_1", status: "completed" }))
    .mockResolvedValueOnce(new Response(new Uint8Array([5, 4])))
    .mockResolvedValueOnce(Response.json({ id: "video_2", status: "failed", error: { message: "rejected" } }));
  const model = createMeta({ apiKey: "test", fetch }).videoGenerationModel!("muse-video-2.0");
  const result = await generateVideo({ model, prompt: "boat", durationSeconds: 8, aspectRatio: "16:9", pollIntervalMs: 1 });
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ model: model.modelId, duration: 8, ratio: "16:9" });
  expect(fetch.mock.calls[2][0]).toMatch(/videos\/video_1\/content$/);
  expect(result.videos[0]).toEqual({ mediaType: "video/mp4", data: new Uint8Array([5, 4]) });
  await expect(generateVideo({ model, prompt: "boat" })).rejects.toThrow("rejected");
  expect(fetch).toHaveBeenCalledTimes(4);
});
