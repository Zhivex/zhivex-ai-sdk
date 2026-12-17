import {
  ConfigurationError, decodeBase64WithLimit, imageInputToDataUrl, ProviderHTTPError, readJsonWithLimit,
  streamSSE, UnsupportedFeatureError, withOpenAICompatibleAttempt, withResponseRetry,
  type ImageGenerationModel, type MusicGenerationModel, type RetryOptions
} from "@zhivex-ai/core/provider";

const capabilities = {
  streaming: false, tools: false, structuredOutput: false, jsonMode: false, toolChoice: false,
  parallelToolCalls: false, files: false, audioInput: false, audioOutput: false, embeddings: false,
  reasoning: false, webSearch: false
};
const limit = { maxBytes: 128 * 1024 * 1024, provider: "openrouter", endpoint: "chat/completions" };

export function routerMedia(baseURL: string, headers: Record<string, string>, fetcher: typeof fetch) {
  const request = (body: object, input: RetryOptions, signal?: AbortSignal) =>
    withResponseRetry(() => fetcher(baseURL + "/chat/completions", {
      method: "POST", headers, signal, body: JSON.stringify(body)
    }), { ...input, abortSignal: signal }, "OpenRouter");

  const imageGenerationModel = (modelId: string): ImageGenerationModel => {
    if (modelId !== "google/gemini-nano-banana-3") throw new UnsupportedFeatureError("Select google/gemini-nano-banana-3.");
    return {
      provider: "openrouter", modelId, capabilities: { ...capabilities, vision: true, imageGeneration: true },
      async generateImage(input) {
        if ((input.count ?? 1) !== 1 || input.negativePrompt || input.outputMimeType) {
          throw new UnsupportedFeatureError("Nano Banana on OpenRouter returns one image in the provider's format.");
        }
        const content = [
          { type: "text", text: input.prompt },
          ...(input.images ?? []).map(image => {
            const data = image.data;
            const value = image.uri ?? (typeof data === "string" ? data : data ?
              Buffer.from(data instanceof Uint8Array ? data : new Uint8Array(data)).toString("base64") : "");
            return { type: "image_url", image_url: { url: imageInputToDataUrl({ type: "image", image: value, mediaType: image.mediaType }) } };
          })
        ];
        return withOpenAICompatibleAttempt(input, async signal => {
          const response = await request({
            ...input.providerOptions, model: modelId, messages: [{ role: "user", content }], stream: false,
            modalities: ["image", "text"],
            image_config: { ...(input.providerOptions?.image_config as object),
              ...(input.aspectRatio && { aspect_ratio: input.aspectRatio }), ...(input.size && { image_size: input.size }) }
          }, input, signal);
          const result = await readJsonWithLimit<{ choices: { message: {
            content?: string; images?: { image_url: { url: string } }[]
          } }[] }>(response, limit);
          const message = result.choices?.[0]?.message;
          if (!message?.images?.length) throw new ProviderHTTPError("No image returned by OpenRouter.", 502);
          return { text: message.content, images: message.images.map(image => {
            const match = /^data:(image\/[\w.+-]+);base64,(.+)$/.exec(image.image_url?.url);
            if (!match) throw new ProviderHTTPError("Invalid OpenRouter image data URL.", 502);
            return { mediaType: match[1]!, data: decodeBase64WithLimit(match[2]!, limit) };
          }) };
        });
      }
    };
  };
  const musicGenerationModel = (modelId: string): MusicGenerationModel => {
    if (modelId !== "google/lyria-4") throw new UnsupportedFeatureError("Select google/lyria-4.");
    return {
      provider: "openrouter", modelId, capabilities: { ...capabilities, vision: false, audioOutput: true, musicGeneration: true },
      async generateMusic(input) {
        const mediaType = input.outputMimeType ?? "audio/mpeg";
        if (input.images?.length || input.negativePrompt || !["audio/mpeg", "audio/wav"].includes(mediaType)) {
          throw new ConfigurationError("Use a text prompt and MP3 or WAV output for Lyria 4 on OpenRouter.");
        }
        return withOpenAICompatibleAttempt(input, async signal => {
          const response = await request({
            ...input.providerOptions, model: modelId, messages: [{ role: "user", content: input.prompt }],
            stream: true, modalities: ["text", "audio"], audio: { format: mediaType === "audio/wav" ? "wav" : "mp3" }
          }, input, signal);
          // Audio deltas are independently base64-encoded and can each end in padding.
          const audio: Uint8Array[] = [];
          let text = "", encodedLength = 0, finished = false;
          for await (const event of streamSSE(response)) {
            if (event.data === "[DONE]") { finished = true; break; }
            if (!event.data) continue;
            const chunk = JSON.parse(event.data);
            const choice = chunk.choices?.[0];
            if (chunk.error || (choice?.finish_reason && choice.finish_reason !== "stop")) throw new ProviderHTTPError("OpenRouter music stream failed.", 502);
            text += choice?.delta?.content ?? "";
            const delta = choice?.delta?.audio?.data;
            if (delta != null && typeof delta !== "string") throw new ProviderHTTPError("Invalid audio delta.", 502);
            encodedLength += delta?.length ?? 0;
            if (encodedLength + text.length > limit.maxBytes) throw new ProviderHTTPError("Music stream exceeded response limit.", 502);
            if (delta) audio.push(decodeBase64WithLimit(delta, limit));
            if (choice?.finish_reason === "stop") finished = true;
          }
          if (!finished || !audio.length) throw new ProviderHTTPError("Incomplete OpenRouter music stream.", 502);
          const bytes = Buffer.concat(audio);
          return { text, audio: [{ mediaType, data: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) }] };
        });
      }
    };
  };
  return { imageGenerationModel, musicGenerationModel };
}
