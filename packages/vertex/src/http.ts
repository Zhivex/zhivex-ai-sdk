import {
  ConfigurationError,
  readJsonWithLimit,
  withResponseRetry,
  type RetryOptions
} from "@zhivex-ai/core/provider";

export const vertexApiHost = (location: string) => location === "global"
  ? "aiplatform.googleapis.com"
  : location === "us" || location === "eu"
    ? `aiplatform.${location}.rep.googleapis.com`
    : `${encodeVertexPathSegment(location, "Vertex location")}-aiplatform.googleapis.com`;

// Resource names returned by Google are already project-qualified.
export const vertexResourceURL = (baseURL: string, name: string) => {
  const encoded = encodeVertexResourceName(name, "Vertex resource name");
  return name.startsWith("projects/")
    ? `${baseURL.replace(/\/projects\/.*$/, "")}/${encoded}`
    : `${baseURL}/${encoded}`;
};

export const encodeVertexPathSegment = (value: string, label: string) => {
  if (!value || value === "." || value === ".." || /[\\/?#\s]/.test(value)) {
    throw new ConfigurationError(`${label} must be a non-empty opaque identifier without path separators.`);
  }
  return encodeURIComponent(value);
};

export const encodeVertexResourceName = (value: string, label: string) => {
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
const MAX_JSON_RESPONSE_BYTES = 128 * MIB;
export const MAX_MEDIA_RESPONSE_BYTES = 64 * MIB;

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

export const fetchWithRetry = (operation: () => Promise<Response>, options: RetryOptions) =>
  withResponseRetry(operation, options, "Vertex");

export const fetchJsonWithRetry = async (operation: () => Promise<Response>, options: RetryOptions): Promise<any> =>
  parseJson(await fetchWithRetry(operation, options));

export const parseJson = async (response: Response): Promise<any> => {
  return readJsonWithLimit(response, {
    maxBytes: MAX_JSON_RESPONSE_BYTES,
    provider: "vertex",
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

export const appendQuery = (url: string, query: Record<string, string | number | undefined>) => {
  const parsed = new URL(url);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) {
      parsed.searchParams.set(key, String(value));
    }
  }
  return parsed.toString();
};
