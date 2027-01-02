import { ProviderHTTPError, withResponseRetry, type RetryOptions } from "@zhivex-ai/core/provider";

/**
 * `withResponseRetry` with the message `<label> failed with status <status>.`.
 * Errors thrown by `operation` itself pass through unchanged.
 */
export const withVertexResponseRetry = async (
  operation: () => Promise<Response>,
  options: RetryOptions,
  label: string
): Promise<Response> => {
  let failedResponse = false;
  try {
    return await withResponseRetry(async () => {
      failedResponse = false;
      const response = await operation();
      failedResponse = !response.ok;
      return response;
    }, options, "Vertex");
  } catch (error) {
    if (!failedResponse || !(error instanceof ProviderHTTPError)) throw error;
    const { responseBody, retryAfterMs } = error;
    throw new ProviderHTTPError(`${label} failed with status ${error.status}.`, error.status, {
      responseBody,
      // Core already bounded the body; keep its truncation marker intact.
      responseBodyMaxChars: typeof responseBody === "string" ? responseBody.length : undefined,
      retryAfterMs
    });
  }
};

/**
 * Raise Chat Completions HTTP failures here so `retryAfterMs` is present on every
 * supported core version. The shared transport still owns retries.
 */
export const withVertexChatErrors = (request: Promise<Response>): Promise<Response> =>
  withVertexResponseRetry(() => request, {}, "vertex Chat Completions");
