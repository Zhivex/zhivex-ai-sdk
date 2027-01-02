import { mapGenerateContentMessages, mapGenerateContentTools } from "./transport.js";
import {
  ConfigurationError,
  ProviderHTTPError,
  readErrorBodyWithLimit,
  readJsonWithLimit,
  type ModelGenerateInput,
  type ModelMessage
} from "@zhivex-ai/core/provider";

export const encodeGeminiPathSegment = (value: string, label: string) => {
  if (!value || value === "." || value === ".." || /[\\/?#\s]/.test(value)) {
    throw new ConfigurationError(`${label} must be a non-empty opaque identifier without path separators.`);
  }
  return encodeURIComponent(value);
};

export const encodeGeminiResourceName = (value: string, label: string) => {
  if (!value || /[\\?#]/.test(value)) {
    throw new ConfigurationError(`${label} must be a non-empty resource name without query or fragment delimiters.`);
  }
  const segments = value.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new ConfigurationError(`${label} must not contain empty or traversal path segments.`);
  }
  return segments.map(encodeURIComponent).join("/");
};

const MIB = 1024 * 1024;
export const MAX_JSON_RESPONSE_BYTES = 128 * MIB;
export const MAX_MEDIA_RESPONSE_BYTES = 64 * MIB;
const MAX_ERROR_RESPONSE_BYTES = 64 * 1024;

const diagnosticEndpoint = (response: Response): string | undefined => {
  if (!response.url) {
    return undefined;
  }
  try {
    const endpoint = new URL(response.url);
    endpoint.username = "";
    endpoint.password = "";
    endpoint.search = "";
    endpoint.hash = "";
    return endpoint.toString();
  } catch {
    return undefined;
  }
};

export const parseJson = async (response: Response): Promise<any> => {
  if (!response.ok) {
    const body = await readErrorBodyWithLimit(response, MAX_ERROR_RESPONSE_BYTES);
    throw new ProviderHTTPError(`Gemini request failed with status ${response.status}.`, response.status, {
      responseBody: body
    });
  }
  return readJsonWithLimit(response, {
    maxBytes: MAX_JSON_RESPONSE_BYTES,
    provider: "gemini",
    endpoint: diagnosticEndpoint(response)
  });
};

export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (ms <= 0) {
      resolve();
      return;
    }
    if (signal?.aborted) {
      reject(new Error("Operation aborted."));
      return;
    }

    const timeout = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timeout);
      reject(new Error("Operation aborted."));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

export const generateContentStorage = (options: Record<string, unknown> | undefined) => {
  const store = options?.store;
  if (store !== undefined && typeof store !== "boolean") {
    throw new ConfigurationError("Gemini GenerateContent store must be a boolean.");
  }
  return store ?? false;
};

export const splitGenerationConfig = (providerOptions: Record<string, unknown> | undefined) => {
  const { generationConfig, ...rest } = providerOptions ?? {};
  return {
    generationConfig:
      generationConfig && typeof generationConfig === "object" ? (generationConfig as Record<string, unknown>) : {},
    providerOptions: { ...rest, store: generateContentStorage(rest) }
  };
};

export const appendQuery = (url: string, query: Record<string, string | number | undefined>) => {
  const parsed = new URL(url);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) {
      parsed.searchParams.set(key, String(value));
    }
  }
  return parsed.toString();
};

export const mapMessages = (messages: ModelMessage[]) => mapGenerateContentMessages(messages);
export const mapTools = (tools: ModelGenerateInput["tools"]) => mapGenerateContentTools(tools, { provider: "gemini" });
