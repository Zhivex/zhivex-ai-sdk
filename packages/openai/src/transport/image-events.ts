import { Buffer } from "node:buffer";
import { decodeBase64WithLimit, type GeneratedMedia } from "@zhivex-ai/core/provider";

export type OpenAIImageOutputFormat = "png" | "jpeg" | "webp";

export interface OpenAIImageGenerationCall {
  type: "image_generation_call";
  id?: string;
  status?: string;
  revised_prompt?: string | null;
  result?: string | null;
  output_format?: OpenAIImageOutputFormat;
  [key: string]: unknown;
}

export interface NormalizedOpenAIImageGenerationCall {
  id?: string;
  status?: string;
  revisedPrompt?: string;
  image?: GeneratedMedia;
  providerMetadata: Record<string, unknown>;
}

export type OpenAIImageGenerationPartialImageEvent =
  | {
      type: "response.image_generation_call.partial_image";
      partial_image_b64: string;
      partial_image_index: number;
      item_id?: string;
      output_index?: number;
      sequence_number?: number;
      output_format?: OpenAIImageOutputFormat;
      [key: string]: unknown;
    }
  | {
      type: "image_generation.partial_image";
      b64_json: string;
      partial_image_index: number;
      output_format?: OpenAIImageOutputFormat;
      [key: string]: unknown;
    };

export interface NormalizedOpenAIImageGenerationPartialImage {
  source: "responses" | "images";
  callId?: string;
  partialImageIndex: number;
  outputIndex?: number;
  sequenceNumber?: number;
  image: GeneratedMedia;
  providerMetadata: Record<string, unknown>;
}

export const mediaTypeFromOutputFormat = (format: string | undefined) =>
  format === "jpeg" ? "image/jpeg"
    : format === "webp" ? "image/webp"
      : format === "svg" ? "image/svg+xml"
        : format === "gif" ? "image/gif"
          : "image/png";

export const sanitizeMetadata = (value: Record<string, unknown>, base64Keys: string[]) => {
  const sanitized = { ...value };
  for (const key of base64Keys) delete sanitized[key];
  return sanitized;
};

export const isOpenAIImageGenerationCall = (value: unknown): value is OpenAIImageGenerationCall =>
  Boolean(value && typeof value === "object" && (value as Record<string, unknown>).type === "image_generation_call");

export const normalizeImageGenerationCall = (
  value: unknown,
  fallbackOutputFormat: OpenAIImageOutputFormat = "png",
  maxImageBytes?: number,
  provider = "openai"
): NormalizedOpenAIImageGenerationCall | undefined => {
  if (!isOpenAIImageGenerationCall(value)) return undefined;
  const revisedPrompt = typeof value.revised_prompt === "string" ? value.revised_prompt : undefined;
  const outputFormat = value.output_format ?? fallbackOutputFormat;
  const providerMetadata = sanitizeMetadata(value, ["result"]);
  const result = typeof value.result === "string" && value.result ? value.result : undefined;
  return {
    id: typeof value.id === "string" ? value.id : undefined,
    status: typeof value.status === "string" ? value.status : undefined,
    revisedPrompt,
    image: result
      ? {
          data: maxImageBytes === undefined
            ? Uint8Array.from(Buffer.from(result, "base64"))
            : decodeBase64WithLimit(result, {
                maxBytes: maxImageBytes,
                provider,
                endpoint: "hosted image generation event"
              }),
          mediaType: mediaTypeFromOutputFormat(outputFormat),
          text: revisedPrompt,
          providerMetadata
        }
      : undefined,
    providerMetadata
  };
};

export const isOpenAIImageGenerationPartialImageEvent = (
  value: unknown
): value is OpenAIImageGenerationPartialImageEvent => {
  if (!value || typeof value !== "object") return false;
  const event = value as Record<string, unknown>;
  return (
    (event.type === "response.image_generation_call.partial_image" && typeof event.partial_image_b64 === "string") ||
    (event.type === "image_generation.partial_image" && typeof event.b64_json === "string")
  ) && Number.isSafeInteger(event.partial_image_index);
};

export const normalizeImageGenerationPartialImage = (
  value: unknown,
  fallbackOutputFormat: OpenAIImageOutputFormat = "png",
  maxImageBytes?: number,
  provider = "openai"
): NormalizedOpenAIImageGenerationPartialImage | undefined => {
  if (!isOpenAIImageGenerationPartialImageEvent(value)) return undefined;
  const isResponses = value.type === "response.image_generation_call.partial_image";
  const base64 = isResponses ? value.partial_image_b64 : value.b64_json;
  const providerMetadata = sanitizeMetadata(value, ["partial_image_b64", "b64_json"]);
  return {
    source: isResponses ? "responses" : "images",
    callId: isResponses && typeof value.item_id === "string" ? value.item_id : undefined,
    partialImageIndex: value.partial_image_index,
    outputIndex: isResponses && typeof value.output_index === "number" ? value.output_index : undefined,
    sequenceNumber: isResponses && typeof value.sequence_number === "number" ? value.sequence_number : undefined,
    image: {
      data: maxImageBytes === undefined
        ? Uint8Array.from(Buffer.from(base64, "base64"))
        : decodeBase64WithLimit(base64, {
            maxBytes: maxImageBytes,
            provider,
            endpoint: "hosted image generation event"
          }),
      mediaType: mediaTypeFromOutputFormat(value.output_format ?? fallbackOutputFormat),
      providerMetadata
    },
    providerMetadata
  };
};
