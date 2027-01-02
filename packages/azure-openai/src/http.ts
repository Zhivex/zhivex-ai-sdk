import {
  ConfigurationError,
  ProviderHTTPError,
  readErrorBodyWithLimit,
  readJsonWithLimit,
  withResponseRetry,
  type RetryOptions,
  type TokenUsage
} from "@zhivex-ai/core/provider";

/**
 * Structural match for `@azure/identity` credentials. This package does not depend on that SDK.
 * Typical scopes are `https://cognitiveservices.azure.com/.default` and `https://ai.azure.com/.default`.
 */
export interface AzureTokenCredential {
  getToken(scope: string | string[]): Promise<{ token: string; expiresOnTimestamp?: number } | null>;
}

export const azureEntraTokenProvider = (
  credential: AzureTokenCredential,
  scope = "https://cognitiveservices.azure.com/.default"
) => async () => {
  const result = await credential.getToken(scope);
  if (!result?.token) {
    throw new ConfigurationError("Azure token credential did not return a token.");
  }
  return result.token;
};

export interface AzureAuth {
  headers: (extra?: Record<string, string>) => Promise<Record<string, string>>;
  maxRetries: number;
}

const AZURE_AUTH_HINT =
  "Assign the Cognitive Services OpenAI User role and request a token for https://cognitiveservices.azure.com/.default or https://ai.azure.com/.default.";

export class AzureOpenAIAuthenticationError extends ConfigurationError {
  readonly status = 401;
}

export class AzureOpenAIContentFilterError extends ProviderHTTPError {
  readonly code = "content_filter";

  constructor(message: string, options?: { cause?: unknown; responseBody?: unknown }) {
    super(message, 400, options);
  }
}

const contentFilterCode = (body: unknown) => {
  if (typeof body !== "string" || !body.trim()) {
    return false;
  }
  try {
    const json = JSON.parse(body) as { code?: unknown; error?: { code?: unknown } };
    return json.code === "content_filter" || json.error?.code === "content_filter";
  } catch {
    return false;
  }
};

export const classifyAzureError = (error: unknown) => {
  if (!(error instanceof ProviderHTTPError) || error instanceof AzureOpenAIContentFilterError) {
    return error;
  }
  if (error.status === 401) {
    return new AzureOpenAIAuthenticationError(
      `Azure OpenAI request failed with status 401. ${AZURE_AUTH_HINT}`,
      { cause: error }
    );
  }
  if (error.status === 400 && contentFilterCode(error.responseBody)) {
    return new AzureOpenAIContentFilterError("Azure OpenAI rejected the request with content_filter.", {
      cause: error,
      responseBody: error.responseBody
    });
  }
  return error;
};

export const sendAzure = (
  operation: () => Promise<Response>,
  options: RetryOptions | undefined,
  defaultMaxRetries: number
) => withResponseRetry(
  operation,
  { ...options, maxRetries: options?.maxRetries ?? defaultMaxRetries },
  "Azure OpenAI"
).catch((error) => {
  throw classifyAzureError(error);
});

export const azureUsage = (usage: {
  prompt_tokens?: number;
  completion_tokens?: number;
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
  completion_tokens_details?: { reasoning_tokens?: number };
  input_tokens_details?: { cached_tokens?: number };
  output_tokens_details?: { reasoning_tokens?: number };
} | undefined): TokenUsage | undefined => {
  if (!usage) {
    return undefined;
  }
  const cached = usage.prompt_tokens_details?.cached_tokens ?? usage.input_tokens_details?.cached_tokens;
  const reasoning = usage.completion_tokens_details?.reasoning_tokens ?? usage.output_tokens_details?.reasoning_tokens;
  return {
    inputTokens: usage.prompt_tokens ?? usage.input_tokens,
    outputTokens: usage.completion_tokens ?? usage.output_tokens,
    totalTokens: usage.total_tokens,
    ...(cached !== undefined ? { cachedInputTokens: cached } : {}),
    ...(reasoning !== undefined ? { reasoningTokens: reasoning } : {})
  };
};

const AZURE_OPENAI_JSON_RESPONSE_MAX_BYTES = 128 * 1024 * 1024;

export const parseJson = async (
  response: Response,
  options: {
    maxBytes?: number;
    errorBodyBytes?: number;
    endpoint?: string;
    abort?: (reason?: unknown) => void;
  } = {}
) => {
  if (!response.ok) {
    const body = await readErrorBodyWithLimit(response, options.errorBodyBytes);
    throw classifyAzureError(new ProviderHTTPError(`Azure OpenAI request failed with status ${response.status}.`, response.status, {
      responseBody: body
    }));
  }
  return readJsonWithLimit<any>(response, {
    maxBytes: options.maxBytes ?? AZURE_OPENAI_JSON_RESPONSE_MAX_BYTES,
    provider: "azure-openai",
    endpoint: options.endpoint,
    abort: options.abort
  });
};

export const rejectCredentialedRedirects = (fetcher: typeof globalThis.fetch): typeof globalThis.fetch =>
  ((input: RequestInfo | URL, init?: RequestInit) =>
    fetcher(input, {
      ...init,
      redirect: "error"
    })) as typeof globalThis.fetch;

export type AzurePath = "chat/completions" | "embeddings" | "audio/transcriptions" | "audio/speech" | "responses";

export const encodeAzureDeployment = (value: string) => {
  if (!value || value === "." || value === ".." || /[\\/?#\s]/.test(value)) {
    throw new ConfigurationError("Azure OpenAI deployment name must be a non-empty opaque identifier without path separators.");
  }
  return encodeURIComponent(value);
};
