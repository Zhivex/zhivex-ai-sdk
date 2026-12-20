import { setTimeout as delay } from "node:timers/promises";
import {
  ConfigurationError, decodeBase64WithLimit, openAICompatibleJsonHeaders, ProviderHTTPError,
  readBodyWithLimit, readJsonWithLimit, UnsupportedFeatureError, withOpenAICompatibleAttempt, withResponseRetry,
  type ImageGenerationModel, type MediaInput, type ModelCapabilities, type RetryOptions, type VideoGenerationModel
} from "@zhivex-ai/core/provider";

const media: ModelCapabilities = {
  streaming: false, tools: false, structuredOutput: false, jsonMode: false, toolChoice: false,
  parallelToolCalls: false, vision: true, files: false, audioInput: false, audioOutput: false,
  embeddings: false, reasoning: false, webSearch: false
};

function reference(image: MediaInput) {
  if (image.uri?.startsWith("file-")) return { file_id: image.uri };
  if (!/^image\/(png|jpeg|webp)$/.test(image.mediaType)) throw new ConfigurationError("Use PNG, JPEG or WebP.");
  if (image.uri) return { image_url: image.uri };
  if (!image.data) throw new ConfigurationError("Missing Muse reference image.");
  const data = typeof image.data === "string" ? image.data :
    Buffer.from(image.data instanceof Uint8Array ? image.data : new Uint8Array(image.data)).toString("base64");
  return { image_url: data.startsWith("data:") ? data : "data:" + image.mediaType + ";base64," + data };
}

export function museMedia(baseURL: string, apiKey: string, fetcher: typeof fetch) {
  const request = (path: string, input: RetryOptions, signal: AbortSignal | undefined, body?: object) =>
    withResponseRetry(() => fetcher(baseURL + path, {
      method: body ? "POST" : "GET", signal, headers: openAICompatibleJsonHeaders(apiKey),
      body: body && JSON.stringify(body)
    }), { ...input, abortSignal: signal }, "Meta");

  const imageGenerationModel = (modelId: string): ImageGenerationModel => {
    if (modelId !== "muse-image-2.0") throw new UnsupportedFeatureError("Select muse-image-2.0.");
    return {
      provider: "meta", modelId, capabilities: { ...media, imageGeneration: true },
      async generateImage(input) {
        const images = input.images?.map(reference);
        const format = input.outputMimeType?.replace(/^image\//, "") ?? input.providerOptions?.output_format ?? "webp";
        const n = input.count ?? 1;
        if ((images?.length ?? 0) > 10 || !Number.isInteger(n) || n < 1 || n > 10 ||
            typeof format !== "string" || !["png", "jpeg", "webp"].includes(format)) {
          throw new ConfigurationError("Muse Image accepts up to ten inputs, 1–10 outputs and PNG, JPEG or WebP.");
        }
        if (input.aspectRatio || input.negativePrompt) throw new UnsupportedFeatureError("Specify Muse Image size in pixels and describe exclusions in the prompt.");
        return withOpenAICompatibleAttempt(input, async signal => {
          const path = images?.length ? "/images/edits" : "/images/generations";
          const response = await request(path, input, signal, {
            ...input.providerOptions, model: modelId, prompt: input.prompt, n, size: input.size ?? input.providerOptions?.size,
            images: images?.length ? images : undefined, output_format: format, response_format: "b64_json"
          });
          const json = await readJsonWithLimit<{ data?: { b64_json: string }[] }>(response,
            { maxBytes: 128 * 1024 * 1024, provider: "meta", endpoint: path });
          if (!json.data?.length || json.data.some(item => !item.b64_json)) throw new ProviderHTTPError("Missing Muse Image result.", 502);
          return { images: json.data.map(item => ({
            mediaType: "image/" + format, data: decodeBase64WithLimit(item.b64_json, {
              maxBytes: 64 * 1024 * 1024, provider: "meta", endpoint: path
            })
          })) };
        });
      }
    };
  };

  const videoGenerationModel = (modelId: string): VideoGenerationModel => {
    if (modelId !== "muse-video-2.0") throw new UnsupportedFeatureError("Select muse-video-2.0.");
    return {
      provider: "meta", modelId, capabilities: { ...media, videoGeneration: true },
      async generateVideo(input) {
        if (input.negativePrompt || input.outputStorageUri || (input.count ?? 1) !== 1) {
          throw new UnsupportedFeatureError("Muse Video returns one MP4 per prompt.");
        }
        const duration = input.durationSeconds ?? input.providerOptions?.duration ?? 10;
        if (typeof duration !== "number" || !Number.isInteger(duration) || duration < 4 || duration > 30) {
          throw new ConfigurationError("Muse Video duration must be 4–30 whole seconds.");
        }
        return withOpenAICompatibleAttempt({ ...input, timeoutMs: input.timeoutMs ?? 600_000 }, async signal => {
          const job = async (path: string, body?: object) =>
            readJsonWithLimit<{ id: string; status: string; error?: { message?: string } }>(
              await request(path, input, signal, body), { provider: "meta", endpoint: path, maxBytes: 1024 * 1024 });
          let state = await job("/videos", {
            ...input.providerOptions, model: modelId, prompt: input.prompt, duration,
            ratio: input.aspectRatio ?? input.providerOptions?.ratio,
            ...(input.image && { reference_images: [reference(input.image)] })
          });
          const id = state.id;
          if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) throw new ProviderHTTPError("Invalid Muse Video job ID.", 502);
          const path = "/videos/" + id;
          while (state.status === "queued" || state.status === "in_progress") {
            await delay(input.pollIntervalMs ?? 5000, undefined, { signal });
            state = await job(path);
          }
          if (state.status !== "completed") throw new ProviderHTTPError(state.error?.message ?? "Muse Video job failed.", 502);
          const response = await request(path + "/content", input, signal);
          const data = await readBodyWithLimit(response, { provider: "meta", endpoint: path, maxBytes: 256 * 1024 * 1024 });
          if (!data.length) throw new ProviderHTTPError("Empty Muse Video result.", 502);
          return { videos: [{ data, mediaType: "video/mp4" }], operationName: id, rawResponse: state };
        });
      }
    };
  };
  return { imageGenerationModel, videoGenerationModel };
}
