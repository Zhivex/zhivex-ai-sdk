import {
  ConfigurationError, ValidationError, decodeBase64WithLimit,
  type GeneratedMedia, type ImageGenerationModel, type ImageGenerationModelInput, type ImageGenerationResult, type PredictionOperation
} from "@zhivex-ai/core/provider";
import { requireCloudURL, validateImageDimensions, type QwenImage30Parameters } from "./cloud-media.js";

export type QwenImage35Parameters = Omit<QwenImage30Parameters, "negative_prompt"> & {
  negative_prompt?: never;
  response_format?: "url" | "b64_json";
  consistent_edit?: boolean;
  force_rgba?: boolean;
};

export type QwenImage35Options = QwenImage35Parameters & {
  parameters?: QwenImage35Parameters;
};

export interface QwenImage35Model extends ImageGenerationModel<QwenImage35Options> {
  /** Submit a URL-only job. Poll the returned name with qwen.tasks.get(). */
  submit(input: ImageGenerationModelInput<QwenImage35Options>): Promise<PredictionOperation>;
}

export function validateImage35(
  input: ImageGenerationModelInput,
  parameters: Record<string, unknown>,
  submit: boolean
) {
  const refs = input.images?.length ?? 0;
  if (!input.prompt?.trim()) throw new ConfigurationError("Qwen Image 3.5 requires a prompt.");
  if (refs > 10) throw new ConfigurationError("Qwen Image 3.5 accepts at most 10 reference images.");
  if (input.outputMimeType !== undefined && input.outputMimeType !== "image/png") {
    throw new ConfigurationError("Qwen Image 3.5 only supports PNG output.");
  }
  const nested = input.providerOptions?.parameters;
  if (nested !== undefined && (!nested || typeof nested !== "object" || Array.isArray(nested))) {
    throw new ConfigurationError("Qwen Image 3.5 parameters must be an object.");
  }
  if (parameters.negative_prompt !== undefined) throw new ConfigurationError("Qwen Image 3.5 does not support negative_prompt.");
  validateImageDimensions("3.5", parameters.n, parameters.size);
  for (const key of ["consistent_edit", "force_rgba", "prompt_extend", "enable_thinking", "watermark"]) {
    if (parameters[key] !== undefined && typeof parameters[key] !== "boolean") {
      throw new ConfigurationError(`Qwen Image 3.5 ${key} must be a boolean.`);
    }
  }
  if (parameters.consistent_edit && parameters.force_rgba) {
    throw new ConfigurationError("consistent_edit and force_rgba are mutually exclusive.");
  }
  if (parameters.consistent_edit && !refs) throw new ConfigurationError("consistent_edit requires an RGB reference image.");
  const { prompt_extend_mode: mode, seed, response_format: format } = parameters;
  if (mode !== undefined && mode !== "agent" && mode !== "direct") throw new ConfigurationError("Invalid Image 3.5 prompt_extend_mode.");
  if (seed !== undefined && (typeof seed !== "number" || !Number.isInteger(seed) || seed < 0 || seed > 2147483647)) {
    throw new ConfigurationError("Qwen Image 3.5 seed must be an integer from 0 to 2147483647.");
  }
  if (format !== undefined && format !== "url" && format !== "b64_json") {
    throw new ConfigurationError("Qwen Image 3.5 response_format must be url or b64_json.");
  }
  if (format === "b64_json" && (submit || (parameters.n ?? 1) !== 1)) {
    throw new ConfigurationError("b64_json requires synchronous generation with count 1.");
  }
}

const imageType = /^image\/(?:jpe?g|png|bmp|tiff|webp|gif)$/i;

export function validateImage35Reference(value: string, mediaType: string) {
  if (!imageType.test(mediaType)) throw new ConfigurationError("Unsupported Qwen Image 3.5 reference media type.");
  if (!/^data:/i.test(value)) return requireCloudURL(value);
  const header = /^data:([^;,]+);base64,/i.exec(value);
  if (!header || !imageType.test(header[1]!)) throw new ConfigurationError("Invalid Qwen Image 3.5 data URL.");
  const data = value.slice(header[0].length);
  if (!/^[a-zA-Z0-9+/]+={0,2}$/.test(data) || data.length % 4 === 1 || (data.endsWith("=") && data.length % 4 !== 0)) {
    throw new ConfigurationError("Invalid Qwen Image 3.5 base64 reference.");
  }
  if (Buffer.byteLength(data, "base64") > 10 * 1024 * 1024) {
    throw new ConfigurationError("Qwen Image 3.5 references must not exceed 10 MB each.");
  }
}

function parseImage(value: unknown): GeneratedMedia {
  if (typeof value === "string") {
    const header = /^data:([^;,]+);base64,/i.exec(value);
    if (header && imageType.test(header[1]!)) {
      const data = decodeBase64WithLimit(value.slice(header[0].length), {
        maxBytes: 64 * 1024 * 1024, provider: "qwen", endpoint: "media-generation"
      });
      return { data, mediaType: header[1]! };
    }
    if (URL.canParse(value)) {
      const url = new URL(value);
      if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) {
        return { uri: value, mediaType: "image/png" };
      }
    }
  }
  throw new ValidationError("Qwen Image 3.5 returned an invalid image.");
}

export function parseImage35(json: { output?: { choices?: { message?: { content?: { image?: unknown }[] } }[] } }): ImageGenerationResult {
  const choices = json.output?.choices;
  if (!Array.isArray(choices) || !choices.length) throw new ValidationError("Qwen Image 3.5 returned no images.");
  const images = choices.flatMap(choice => {
    const content = choice?.message?.content;
    if (!Array.isArray(content) || !content.length) throw new ValidationError("Qwen Image 3.5 returned no images.");
    return content.map(item => parseImage(item?.image));
  });
  return { images, rawResponse: json };
}
