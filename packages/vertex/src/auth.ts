import type { ModelCapabilityPolicyOptions } from "./model-capability-policy.js";
import { GoogleAuth } from "google-auth-library";
import { ConfigurationError, type RealtimeConnectionFactory } from "@zhivex-ai/core/provider";
import { appendQuery } from "./http.js";

export interface VertexAuthClient {
  getAccessToken: () => string | null | undefined | Promise<string | null | undefined>;
}

export interface VertexProviderOptions extends ModelCapabilityPolicyOptions {
  accessToken?: string;
  getAccessToken?: () => string | Promise<string>;
  authClient?: VertexAuthClient;
  apiKey?: string;
  scopes?: string | string[];
  projectId?: string;
  location?: string;
  apiVersion?: string;
  baseURL?: string;
  fetch?: typeof globalThis.fetch;
  realtimeURL?: string;
  realtimeConnectionFactory?: RealtimeConnectionFactory;
  /** Allow non-HTTPS/private or cross-origin credentialed endpoint overrides. Server-side only. */
  allowUnsafeEndpoints?: boolean;
}

export type VertexAuth =
  | {
      type: "bearer";
      getAccessToken: () => string | null | undefined | Promise<string | null | undefined>;
    }
  | {
      type: "api-key";
      apiKey: string;
    };

export const resolveVertexAuth = (options: VertexProviderOptions): VertexAuth => {
  if (options.accessToken) {
    return { type: "bearer", getAccessToken: () => options.accessToken as string };
  }

  if (options.getAccessToken) {
    return { type: "bearer", getAccessToken: options.getAccessToken };
  }

  if (options.authClient) {
    return { type: "bearer", getAccessToken: options.authClient.getAccessToken.bind(options.authClient) };
  }

  if (options.apiKey) {
    return { type: "api-key", apiKey: options.apiKey };
  }

  const envAccessToken = process.env.VERTEX_ACCESS_TOKEN ?? process.env.GOOGLE_ACCESS_TOKEN;
  if (envAccessToken) {
    return { type: "bearer", getAccessToken: () => envAccessToken };
  }

  const envApiKey = process.env.VERTEX_API_KEY ?? process.env.GOOGLE_API_KEY;
  if (envApiKey) {
    return { type: "api-key", apiKey: envApiKey };
  }

  const googleAuth = new GoogleAuth({
    scopes: options.scopes ?? ["https://www.googleapis.com/auth/cloud-platform"]
  });
  return { type: "bearer", getAccessToken: () => googleAuth.getAccessToken() };
};

const appendVertexApiKey = (auth: VertexAuth, input: RequestInfo | URL): RequestInfo | URL => {
  if (auth.type !== "api-key") {
    return input;
  }

  if (typeof input === "string") {
    return appendQuery(input, { key: auth.apiKey });
  }

  if (input instanceof URL) {
    return new URL(appendQuery(input.toString(), { key: auth.apiKey }));
  }

  return new Request(appendQuery(input.url, { key: auth.apiKey }), input);
};

export const awaitVertexToken = async (getAccessToken: Extract<VertexAuth, { type: "bearer" }>["getAccessToken"], signal?: AbortSignal | null) => {
  signal?.throwIfAborted();
  const token = Promise.resolve().then(getAccessToken);
  const accessToken = signal ? await new Promise<string | null | undefined>((resolve, reject) => {
    const aborted = () => reject(signal.reason);
    signal.addEventListener("abort", aborted, { once: true });
    token.then(resolve, reject).finally(() => signal.removeEventListener("abort", aborted));
    if (signal.aborted) aborted();
  }) : await token;
  signal?.throwIfAborted();
  if (!accessToken) throw new ConfigurationError("Missing Vertex access token.");
  return accessToken;
};

export const createVertexAuthenticatedFetch = (fetcher: typeof globalThis.fetch, auth: VertexAuth): typeof globalThis.fetch =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    signal?.throwIfAborted();
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }

    if (auth.type === "bearer") {
      const accessToken = await awaitVertexToken(auth.getAccessToken, signal);
      headers.set("authorization", `Bearer ${accessToken}`);
    }

    signal?.throwIfAborted();

    return fetcher(appendVertexApiKey(auth, input), {
      ...init,
      headers
    });
  }) as typeof globalThis.fetch;
