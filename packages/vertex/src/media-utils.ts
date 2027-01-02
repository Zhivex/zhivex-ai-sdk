import {
  UnsupportedFeatureError,
  decodeBase64WithLimit,
  type AudioInput,
  type GeneratedMedia,
  type MediaInput
} from "@zhivex-ai/core/provider";
import { MAX_MEDIA_RESPONSE_BYTES } from "./http.js";

export const toBase64 = (data: AudioInput["data"]) => {
  if (typeof data === "string") {
    return data;
  }

  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  return Buffer.from(bytes).toString("base64");
};

export const splitGenerationConfig = (providerOptions: Record<string, unknown> | undefined) => {
  const { generationConfig, ...rest } = providerOptions ?? {};
  return {
    generationConfig:
      generationConfig && typeof generationConfig === "object" ? (generationConfig as Record<string, unknown>) : {},
    providerOptions: rest
  };
};

export const mediaInputToPart = (media: MediaInput) =>
  media.uri
    ? {
        fileData: {
          mimeType: media.mediaType,
          fileUri: media.uri
        }
      }
    : {
        inlineData: {
          mimeType: media.mediaType,
          data: media.data ? toBase64(media.data) : ""
        }
      };

export const sanitizeMediaResponse = (value: unknown, parentKey?: string): unknown => {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeMediaResponse(item, parentKey));
  }
  if (!value || typeof value !== "object") {
    return value;
  }

  const record = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(record)
      .filter(([key]) => {
        if (["videoBytes", "bytesBase64Encoded", "imageBytes", "audioContent"].includes(key)) {
          return false;
        }
        return key !== "data" || !(
          parentKey === "inlineData" ||
          parentKey === "inline_data" ||
          "mimeType" in record ||
          "mime_type" in record
        );
      })
      .map(([key, nested]) => [key, sanitizeMediaResponse(nested, key)])
  );
};

export const decodeMedia = (data: string, endpoint: string) =>
  decodeBase64WithLimit(data, {
    maxBytes: MAX_MEDIA_RESPONSE_BYTES,
    provider: "vertex",
    endpoint
  });

export const collectInlineMedia = (
  json: any,
  fallbackMediaType: string,
  endpoint: string
): { media: GeneratedMedia[]; text?: string } => {
  const text: string[] = [];
  const media: GeneratedMedia[] = [];
  const candidates = Array.isArray(json.candidates) ? json.candidates : [];

  for (const candidate of candidates) {
    const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
    for (const part of parts) {
      // Some image models return intermediate thoughts and draft images by default.
      if (part.thought) continue;
      if (typeof part.text === "string" && part.text) {
        text.push(part.text);
      }
      const inlineData = part.inlineData ?? part.inline_data;
      if (inlineData?.data) {
        media.push({
          data: decodeMedia(inlineData.data, endpoint),
          mediaType: inlineData.mimeType ?? inlineData.mime_type ?? fallbackMediaType,
          text: typeof part.text === "string" ? part.text : undefined
        });
      }
    }
  }

  return {
    media,
    text: text.length ? text.join("\n") : undefined
  };
};

export const mediaInputToVeoImage = (media: MediaInput) =>
  media.uri
    ? {
        gcsUri: media.uri,
        mimeType: media.mediaType
      }
    : {
        bytesBase64Encoded: media.data ? toBase64(media.data) : "",
        mimeType: media.mediaType
      };

export const collectVideos = (json: any, endpoint: string): GeneratedMedia[] => {
  const samples =
    json.response?.generateVideoResponse?.generatedSamples ??
    json.response?.generatedVideos ??
    json.response?.generated_videos ??
    [];

  return (Array.isArray(samples) ? samples : [])
    .map((sample: any) => sample.video ?? sample)
    .map((video: any): GeneratedMedia => ({
      data: video.videoBytes
        ? decodeMedia(video.videoBytes, endpoint)
        : video.bytesBase64Encoded
          ? decodeMedia(video.bytesBase64Encoded, endpoint)
          : undefined,
      uri: video.uri ?? video.gcsUri,
      mediaType: video.mimeType ?? "video/mp4",
      providerMetadata: sanitizeMediaResponse(video) as Record<string, unknown>
    }))
    .filter((video) => Boolean(video.data || video.uri));
};

export const isImagenModel = (modelId: string) => modelId.startsWith("imagen-") || modelId.startsWith("imagegeneration@");
export const isVeoModel = (modelId: string) => modelId.startsWith("veo-");

export const rejectObjectVoice = (voice: unknown) => {
  if (voice !== undefined && typeof voice !== "string") {
    throw new UnsupportedFeatureError('Provider "vertex" accepts string voice names only.');
  }
};
