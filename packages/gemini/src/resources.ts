import { requiresImplicitCaching } from "./profiles.js";
import { mapGenerateContentSystemInstruction as systemInstruction } from "./transport.js";
import { capabilities } from "./capabilities.js";
import {
  ConfigurationError,
  ProviderHTTPError,
  ValidationError,
  UnsupportedFeatureError,
  assertTrustedEndpoint,
  toToolSet,
  withRetry,
  withTimeoutSignal,
  type BatchCreateInput,
  type BatchJob,
  type BatchGetInput,
  type BatchListInput,
  type BatchCancelInput,
  type BatchDeleteInput,
  type BatchesClient,
  type CachedContent,
  type ContextCacheCreateInput,
  type ContextCacheDeleteInput,
  type ContextCacheGetInput,
  type ContextCacheListInput,
  type ContextCachesClient,
  type FileDeleteInput,
  type FileGetInput,
  type FileListInput,
  type FileSearchStore,
  type FileSearchStoreCreateInput,
  type FileSearchStoreDeleteInput,
  type FileSearchStoreGetInput,
  type FileSearchStoreImportInput,
  type FileSearchStoreListInput,
  type FileSearchStoreUploadInput,
  type FileSearchStoresClient,
  type FileUploadInput,
  type FilesClient,
  type ModelCapabilities,
  type PredictionModel,
  type PredictionModelInput,
  type PredictionOperation,
  type PredictionOperationInput,
  type PredictionResult,
  type UploadedFile
} from "@zhivex-ai/core/provider";
import {
  encodeGeminiPathSegment,
  encodeGeminiResourceName,
  parseJson,
  sleep,
  generateContentStorage,
  appendQuery,
  mapMessages,
  mapTools
} from "./shared.js";

const GEMINI_UPLOAD_MAX_BYTES = 64 * 1024 * 1024;

const rejectOversizedUpload = () => {
  throw new ValidationError("Gemini file uploads must not exceed 64 MiB.");
};

const blobFromBytes = (bytes: Uint8Array): Blob =>
  new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer]);

const uploadBody = async (data: FileUploadInput["data"]): Promise<{ body: Blob; byteLength: number }> => {
  if (typeof data === "string") {
    if (data.length > GEMINI_UPLOAD_MAX_BYTES) rejectOversizedUpload();
    const bytes = new TextEncoder().encode(data);
    if (bytes.byteLength > GEMINI_UPLOAD_MAX_BYTES) rejectOversizedUpload();
    return { body: blobFromBytes(bytes), byteLength: bytes.byteLength };
  }
  if (data instanceof Uint8Array) {
    if (data.byteLength > GEMINI_UPLOAD_MAX_BYTES) rejectOversizedUpload();
    return { body: blobFromBytes(data), byteLength: data.byteLength };
  }
  if (data instanceof ArrayBuffer) {
    if (data.byteLength > GEMINI_UPLOAD_MAX_BYTES) rejectOversizedUpload();
    return { body: new Blob([data]), byteLength: data.byteLength };
  }
  if (data.size > GEMINI_UPLOAD_MAX_BYTES) rejectOversizedUpload();
  return { body: data, byteLength: data.size };
};

const normalizeUploadedFile = (json: any): UploadedFile => {
  const file = json.file ?? json;
  return {
    name: file.name ?? "",
    uri: file.uri ?? file.fileUri ?? file.file_uri,
    mimeType: file.mimeType ?? file.mime_type,
    sizeBytes: file.sizeBytes ?? file.size_bytes,
    state: file.state,
    displayName: file.displayName ?? file.display_name,
    rawResponse: json,
    providerMetadata: file
  };
};

const normalizeFileSearchStore = (json: any): FileSearchStore => ({
  name: json.name ?? "",
  displayName: json.displayName ?? json.display_name,
  createTime: json.createTime ?? json.create_time,
  updateTime: json.updateTime ?? json.update_time,
  rawResponse: json,
  providerMetadata: json
});

const normalizeCachedContent = (json: any): CachedContent => ({
  name: json.name ?? "",
  model: json.model,
  displayName: json.displayName ?? json.display_name,
  createTime: json.createTime ?? json.create_time,
  updateTime: json.updateTime ?? json.update_time,
  expireTime: json.expireTime ?? json.expire_time,
  usageMetadata: json.usageMetadata ?? json.usage_metadata,
  rawResponse: json,
  providerMetadata: json
});

const normalizeBatchJob = (json: any): BatchJob => ({
  name: json.name ?? "",
  model: json.model,
  state: json.state ?? json.metadata?.state,
  done: json.done,
  createTime: json.createTime ?? json.create_time ?? json.metadata?.createTime,
  updateTime: json.updateTime ?? json.update_time ?? json.metadata?.updateTime,
  rawResponse: json,
  providerMetadata: json
});

const normalizeOperation = (json: any): PredictionOperation => ({
  name: json.name ?? "",
  done: json.done,
  response: json.response,
  error: json.error,
  metadata: json.metadata,
  rawResponse: json
});

const normalizePredictionResult = (json: any): PredictionResult => ({
  predictions: json.predictions,
  operationName: json.name,
  operation: json.name || json.done !== undefined ? normalizeOperation(json) : undefined,
  rawResponse: json,
  providerMetadata: json
});

const geminiUploadBaseURL = (baseURL: string) => baseURL.replace(/\/v1beta\/?$/, "/upload/v1beta");

const pollGeminiOperation = async (
  operation: PredictionOperation,
  baseURL: string,
  apiKey: string,
  fetcher: typeof globalThis.fetch,
  options: { pollIntervalMs?: number; timeoutMs?: number; abortSignal?: AbortSignal; maxRetries?: number; retryBackoffMs?: number }
) => {
  if (options.pollIntervalMs === undefined && options.timeoutMs === undefined) {
    return operation;
  }

  const startedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? 600_000;
  let current = operation;

  while (!current.done) {
    if (Date.now() - startedAt >= timeoutMs) {
      throw new Error(`Gemini operation "${operation.name}" timed out after ${timeoutMs}ms.`);
    }
    await sleep(options.pollIntervalMs ?? 5_000, options.abortSignal);
    const response = await withRetry(
      () =>
        fetcher(`${baseURL}/${encodeGeminiResourceName(current.name, "Gemini operation name")}?key=${apiKey}`, {
          method: "GET",
          signal: options.abortSignal
        }),
      options
    );
    current = normalizeOperation(await parseJson(response));
  }

  return current;
};

export class GeminiFilesClient implements FilesClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly allowUnsafeEndpoints = false
  ) {}

  private url(path: string, query: Record<string, string | number | undefined> = {}) {
    return appendQuery(`${this.baseURL}/${path}`, { key: this.apiKey, ...query });
  }

  private uploadUrl(path: string) {
    return appendQuery(`${geminiUploadBaseURL(this.baseURL)}/${path}`, { key: this.apiKey });
  }

  async upload(input: FileUploadInput): Promise<UploadedFile> {
    const { signal, cleanup } = withTimeoutSignal(input);

    try {
      const uploaded = await uploadBody(input.data);
      const startResponse = await withRetry(
        () =>
          this.fetcher(this.uploadUrl("files"), {
            method: "POST",
            redirect: "error",
            headers: {
              "content-type": "application/json",
              "x-goog-upload-protocol": "resumable",
              "x-goog-upload-command": "start",
              "x-goog-upload-header-content-length": String(uploaded.byteLength),
              "x-goog-upload-header-content-type": input.mediaType
            },
            signal,
            body: JSON.stringify({
              file: {
                ...(input.displayName ? { displayName: input.displayName } : {}),
                ...(input.name ? { name: input.name } : {}),
                ...(input.providerOptions ?? {})
              }
            })
          }),
        input
      );
      if (!startResponse.ok) {
        await parseJson(startResponse);
      }
      const resumableUrl = startResponse.headers.get("x-goog-upload-url");
      if (!resumableUrl) {
        throw new ProviderHTTPError('Gemini file upload did not return "x-goog-upload-url".', 500);
      }

      const trustedUploadURL = assertTrustedEndpoint(resumableUrl, {
        label: "Gemini resumable upload URL",
        protocols: ["https"],
        allowedHosts: [new URL(this.baseURL).hostname],
        allowedHostSuffixes: ["googleapis.com"],
        allowUnsafe: this.allowUnsafeEndpoints
      }).toString();
      const uploadResponse = await withRetry(
        () =>
          this.fetcher(trustedUploadURL, {
            method: "POST",
            redirect: "error",
            headers: {
              "content-type": input.mediaType,
              "x-goog-upload-command": "upload, finalize",
              "x-goog-upload-offset": "0"
            },
            signal,
            body: uploaded.body
          }),
        input
      );
      return normalizeUploadedFile(await parseJson(uploadResponse));
    } finally {
      cleanup();
    }
  }

  async get(input: FileGetInput): Promise<UploadedFile> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(() => this.fetcher(this.url(encodeGeminiResourceName(input.name, "Gemini file name")), { method: "GET", signal }), input);
      return normalizeUploadedFile(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async list(input: FileListInput = {}) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () => this.fetcher(this.url("files", { pageSize: input.pageSize, pageToken: input.pageToken }), { method: "GET", signal }),
        input
      );
      const json = await parseJson(response);
      return {
        files: (json.files ?? []).map(normalizeUploadedFile),
        nextPageToken: json.nextPageToken,
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }

  async delete(input: FileDeleteInput) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(() => this.fetcher(this.url(encodeGeminiResourceName(input.name, "Gemini file name")), { method: "DELETE", signal }), input);
      const json = await parseJson(response);
      return { name: input.name, rawResponse: json };
    } finally {
      cleanup();
    }
  }
}

export class GeminiFileSearchStoresClient implements FileSearchStoresClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly allowUnsafeEndpoints = false
  ) {}

  private url(path: string, query: Record<string, string | number | undefined> = {}) {
    return appendQuery(`${this.baseURL}/${path}`, { key: this.apiKey, ...query });
  }

  private uploadUrl(path: string) {
    return appendQuery(`${geminiUploadBaseURL(this.baseURL)}/${path}`, { key: this.apiKey });
  }

  async create(input: FileSearchStoreCreateInput = {}): Promise<FileSearchStore> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(this.url("fileSearchStores"), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              ...(input.displayName ? { displayName: input.displayName } : {}),
              ...(input.providerOptions ?? {})
            })
          }),
        input
      );
      return normalizeFileSearchStore(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async upload(input: FileSearchStoreUploadInput): Promise<PredictionOperation> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const uploaded = await uploadBody(input.data);
      const startResponse = await withRetry(
        () =>
          this.fetcher(
            this.uploadUrl(
              `${encodeGeminiResourceName(input.storeName, "Gemini file search store name")}:uploadToFileSearchStore`
            ),
            {
            method: "POST",
            redirect: "error",
            headers: {
              "content-type": "application/json",
              "x-goog-upload-protocol": "resumable",
              "x-goog-upload-command": "start",
              "x-goog-upload-header-content-length": String(uploaded.byteLength),
              "x-goog-upload-header-content-type": input.mediaType
            },
            signal,
            body: JSON.stringify({
              file: {
                ...(input.displayName ? { displayName: input.displayName } : {}),
                ...(input.filename ? { name: input.filename } : {})
              },
              ...(input.providerOptions ?? {})
            })
            }
          ),
        input
      );
      if (!startResponse.ok) {
        await parseJson(startResponse);
      }
      const resumableUrl = startResponse.headers.get("x-goog-upload-url");
      if (!resumableUrl) {
        throw new ProviderHTTPError('Gemini file search upload did not return "x-goog-upload-url".', 500);
      }
      const trustedUploadURL = assertTrustedEndpoint(resumableUrl, {
        label: "Gemini file search resumable upload URL",
        protocols: ["https"],
        allowedHosts: [new URL(this.baseURL).hostname],
        allowedHostSuffixes: ["googleapis.com"],
        allowUnsafe: this.allowUnsafeEndpoints
      }).toString();
      const uploadResponse = await withRetry(
        () =>
          this.fetcher(trustedUploadURL, {
            method: "POST",
            redirect: "error",
            headers: {
              "content-type": input.mediaType,
              "x-goog-upload-command": "upload, finalize",
              "x-goog-upload-offset": "0"
            },
            signal,
            body: uploaded.body
          }),
        input
      );
      return pollGeminiOperation(normalizeOperation(await parseJson(uploadResponse)), this.baseURL, this.apiKey, this.fetcher, {
        ...input,
        abortSignal: signal
      });
    } finally {
      cleanup();
    }
  }

  async importFile(input: FileSearchStoreImportInput): Promise<PredictionOperation> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(this.url(`${encodeGeminiResourceName(input.storeName, "Gemini file search store name")}:importFile`), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              fileName: input.fileName,
              ...(input.providerOptions ?? {})
            })
          }),
        input
      );
      return pollGeminiOperation(normalizeOperation(await parseJson(response)), this.baseURL, this.apiKey, this.fetcher, {
        ...input,
        abortSignal: signal
      });
    } finally {
      cleanup();
    }
  }

  async get(input: FileSearchStoreGetInput): Promise<FileSearchStore> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(() => this.fetcher(this.url(encodeGeminiResourceName(input.name, "Gemini file search store name")), { method: "GET", signal }), input);
      return normalizeFileSearchStore(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async list(input: FileSearchStoreListInput = {}) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () => this.fetcher(this.url("fileSearchStores", { pageSize: input.pageSize, pageToken: input.pageToken }), { method: "GET", signal }),
        input
      );
      const json = await parseJson(response);
      return {
        stores: (json.fileSearchStores ?? json.file_search_stores ?? []).map(normalizeFileSearchStore),
        nextPageToken: json.nextPageToken,
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }

  async delete(input: FileSearchStoreDeleteInput) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(() => this.fetcher(this.url(encodeGeminiResourceName(input.name, "Gemini file search store name")), { method: "DELETE", signal }), input);
      const json = await parseJson(response);
      return { name: input.name, rawResponse: json };
    } finally {
      cleanup();
    }
  }
}

export class GeminiContextCachesClient implements ContextCachesClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  private url(path: string, query: Record<string, string | number | undefined> = {}) {
    return appendQuery(`${this.baseURL}/${path}`, { key: this.apiKey, ...query });
  }

  async create(input: ContextCacheCreateInput): Promise<CachedContent> {
    const effectiveModel = input.providerOptions?.model ?? input.modelId;
    if (typeof effectiveModel === "string" && requiresImplicitCaching(effectiveModel.replace(/^models\//, ""))) {
      throw new UnsupportedFeatureError(`Model "${effectiveModel}" supports implicit caching only.`);
    }
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(this.url("cachedContents"), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              model: input.modelId.startsWith("models/") ? input.modelId : `models/${input.modelId}`,
              contents: mapMessages(input.contents),
              ...(input.system ? { systemInstruction: { parts: [{ text: input.system }] } } : { systemInstruction: systemInstruction(input.contents) }),
              ...(input.tools ? { tools: mapTools(toToolSet(input.tools)) } : {}),
              ...(input.displayName ? { displayName: input.displayName } : {}),
              ...(input.ttl ? { ttl: input.ttl } : {}),
              ...(input.expireTime ? { expireTime: input.expireTime } : {}),
              ...(input.providerOptions ?? {})
            })
          }),
        input
      );
      return normalizeCachedContent(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async get(input: ContextCacheGetInput): Promise<CachedContent> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(() => this.fetcher(this.url(encodeGeminiResourceName(input.name, "Gemini cache name")), { method: "GET", signal }), input);
      return normalizeCachedContent(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async list(input: ContextCacheListInput = {}) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () => this.fetcher(this.url("cachedContents", { pageSize: input.pageSize, pageToken: input.pageToken }), { method: "GET", signal }),
        input
      );
      const json = await parseJson(response);
      return {
        caches: (json.cachedContents ?? json.cached_contents ?? []).map(normalizeCachedContent),
        nextPageToken: json.nextPageToken,
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }

  async delete(input: ContextCacheDeleteInput) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(() => this.fetcher(this.url(encodeGeminiResourceName(input.name, "Gemini cache name")), { method: "DELETE", signal }), input);
      const json = await parseJson(response);
      return { name: input.name, rawResponse: json };
    } finally {
      cleanup();
    }
  }
}

/** Batch stores are controlled by each nested GenerateContentRequest, not by the batch envelope. */
const withGeminiBatchLogging = (batch: Record<string, unknown>) => {
  if (batch.store !== undefined) throw new ConfigurationError("Gemini batch logging requires request.store on each GenerateContentRequest, not batch.store.");
  const result = { ...batch };
  for (const key of ["inputConfig", "input_config"]) {
    const config = batch[key] as Record<string, unknown> | undefined;
    const requests = config?.requests as { requests?: Array<{ request: unknown; metadata?: Record<string, unknown> }> } | undefined;
    if (!Array.isArray(requests?.requests)) continue;
    result[key] = { ...config, requests: { ...requests, requests: requests.requests.map(item => {
      if (!item.request || typeof item.request !== "object" || Array.isArray(item.request)) throw new ConfigurationError("Gemini inline batch request must be a GenerateContentRequest object.");
      const request = item.request as Record<string, unknown>;
      return { ...item, request: { ...request, store: generateContentStorage(request) } };
    }) } };
  }
  return result;
};

export class GeminiBatchesClient implements BatchesClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  private url(path: string, query: Record<string, string | number | undefined> = {}) {
    return appendQuery(`${this.baseURL}/${path}`, { key: this.apiKey, ...query });
  }

  async create(input: BatchCreateInput): Promise<BatchJob> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(this.url(`models/${encodeGeminiPathSegment(input.modelId, "Gemini model ID")}:batchGenerateContent`), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify({
              batch: withGeminiBatchLogging({
                ...(input.displayName ? { displayName: input.displayName } : {}),
                inputConfig: input.fileName
                  ? { fileName: input.fileName }
                  : {
                      requests: {
                        requests: input.requests ?? []
                      }
                    },
                ...(input.providerOptions ?? {})
              })
            })
          }),
        input
      );
      return normalizeBatchJob(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async get(input: BatchGetInput): Promise<BatchJob> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(() => this.fetcher(this.url(encodeGeminiResourceName(input.name, "Gemini batch name")), { method: "GET", signal }), input);
      return normalizeBatchJob(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async list(input: BatchListInput = {}) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () => this.fetcher(this.url("batches", { pageSize: input.pageSize, pageToken: input.pageToken }), { method: "GET", signal }),
        input
      );
      const json = await parseJson(response);
      return {
        batches: (json.batches ?? []).map(normalizeBatchJob),
        nextPageToken: json.nextPageToken,
        rawResponse: json
      };
    } finally {
      cleanup();
    }
  }

  async cancel(input: BatchCancelInput): Promise<BatchJob> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(this.url(`${encodeGeminiResourceName(input.name, "Gemini batch name")}:cancel`), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify(input.providerOptions ?? {})
          }),
        input
      );
      return normalizeBatchJob(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async delete(input: BatchDeleteInput) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(() => this.fetcher(this.url(`${encodeGeminiResourceName(input.name, "Gemini batch name")}:delete`), { method: "POST", signal }), input);
      const json = await parseJson(response);
      return { name: input.name, rawResponse: json };
    } finally {
      cleanup();
    }
  }
}

export class GeminiPredictionModel implements PredictionModel {
  readonly provider = "gemini";
  readonly capabilities: ModelCapabilities = {
    ...capabilities,
    rawPrediction: true
  };

  constructor(
    readonly modelId: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  private url(action: string) {
    return `${this.baseURL}/models/${encodeGeminiPathSegment(this.modelId, "Gemini model ID")}:${action}?key=${this.apiKey}`;
  }

  private body(input: PredictionModelInput) {
    return input.body ?? {
      ...(input.instances ? { instances: input.instances } : {}),
      ...(input.parameters ? { parameters: input.parameters } : {}),
      ...(input.providerOptions ?? {})
    };
  }

  async predictRaw(input: PredictionModelInput): Promise<PredictionResult> {
    const action = typeof input.providerOptions?.action === "string" ? input.providerOptions.action : "predict";
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(this.url(action), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify(this.body(input))
          }),
        input
      );
      return normalizePredictionResult(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async rawPredict(input: PredictionModelInput): Promise<PredictionResult> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(this.url("rawPredict"), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify(this.body(input))
          }),
        input
      );
      return normalizePredictionResult(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async invoke(input: PredictionModelInput): Promise<PredictionResult> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(this.url("invoke"), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify(this.body(input))
          }),
        input
      );
      return normalizePredictionResult(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async predictLongRunning(input: PredictionModelInput): Promise<PredictionOperation> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(this.url("predictLongRunning"), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal,
            body: JSON.stringify(this.body(input))
          }),
        input
      );
      return normalizeOperation(await parseJson(response));
    } finally {
      cleanup();
    }
  }

  async fetchPredictionOperation(input: PredictionOperationInput): Promise<PredictionOperation> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await withRetry(
        () =>
          this.fetcher(`${this.baseURL}/${encodeGeminiResourceName(input.name, "Gemini operation name")}?key=${this.apiKey}`, {
            method: "GET",
            signal
          }),
        input
      );
      return normalizeOperation(await parseJson(response));
    } finally {
      cleanup();
    }
  }
}
