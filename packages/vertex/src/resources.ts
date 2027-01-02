import { requiresImplicitCaching } from "@zhivex-ai/gemini/profiles";
import { mapGenerateContentSystemInstruction as systemInstruction } from "@zhivex-ai/gemini/transport";
import { mapMessages, mapTools } from "./generate-content.js";
import {
  ConfigurationError,
  UnsupportedFeatureError,
  toToolSet,
  withTimeoutSignal,
  type BatchCancelInput,
  type BatchCreateInput,
  type BatchDeleteInput,
  type BatchGetInput,
  type BatchJob,
  type BatchListInput,
  type BatchesClient,
  type CachedContent,
  type ContextCacheCreateInput,
  type ContextCacheUpdateInput,
  type ContextCacheDeleteInput,
  type ContextCacheGetInput,
  type ContextCacheListInput,
  type ContextCachesClient,
  type ModelCapabilities,
  type PredictionModel,
  type PredictionModelInput,
  type PredictionOperation,
  type PredictionOperationInput,
  type PredictionResult
} from "@zhivex-ai/core/provider";
import {
  vertexResourceURL,
  encodeVertexPathSegment,
  encodeVertexResourceName,
  fetchWithRetry,
  fetchJsonWithRetry,
  parseJson,
  appendQuery
} from "./http.js";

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
  done: json.done ?? (["JOB_STATE_SUCCEEDED", "JOB_STATE_FAILED", "JOB_STATE_CANCELLED", "JOB_STATE_EXPIRED", "JOB_STATE_PARTIALLY_SUCCEEDED"].includes(json.state ?? json.metadata?.state)),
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

export class VertexContextCachesClient implements ContextCachesClient {
  constructor(
    private readonly baseURL: string,
    private readonly accessToken: string,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly assertModelLocation: (modelId: string) => void
  ) {}

  private headers() {
    return {
      "content-type": "application/json"
    };
  }

  private resourceBase() {
    const index = this.baseURL.indexOf("/projects/");
    return index >= 0 ? this.baseURL.slice(index + 1) : this.baseURL;
  }

  async create(input: ContextCacheCreateInput): Promise<CachedContent> {
    const modelId = input.modelId.replace(/^publishers\/google\/models\//, "");
    this.assertModelLocation(modelId);
    if (requiresImplicitCaching(modelId)) throw new UnsupportedFeatureError(`Model "${modelId}" supports implicit caching only.`);
    if (input.ttl !== undefined && input.expireTime !== undefined) {
      throw new ConfigurationError("Vertex context caches accept either ttl or expireTime, not both.");
    }
    for (const key of ["model", "contents", "systemInstruction", "system_instruction", "tools", "displayName", "display_name", "ttl", "expireTime", "expire_time"]) {
      if (input.providerOptions?.[key] !== undefined) {
        throw new ConfigurationError(`Vertex context cache providerOptions.${key} conflicts with a dedicated input field.`);
      }
    }
    const nativeOptions = { ...input.providerOptions };
    if (nativeOptions.kmsKeyName !== undefined) {
      if (nativeOptions.encryptionSpec !== undefined || nativeOptions.encryption_spec !== undefined) {
        throw new ConfigurationError("Vertex cache kmsKeyName conflicts with encryptionSpec.");
      }
      if (typeof nativeOptions.kmsKeyName !== "string" || !/^projects\/[^/]+\/locations\/[^/]+\/keyRings\/[^/]+\/cryptoKeys\/[^/]+$/.test(nativeOptions.kmsKeyName)) {
        throw new ConfigurationError("Vertex cache kmsKeyName must identify a Cloud KMS crypto key.");
      }
      nativeOptions.encryptionSpec = { kmsKeyName: nativeOptions.kmsKeyName };
      delete nativeOptions.kmsKeyName;
    }
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const json = await fetchJsonWithRetry(
        () =>
          this.fetcher(`${this.baseURL}/cachedContents`, {
            method: "POST",
            headers: this.headers(),
            signal,
            body: JSON.stringify({
              model: modelId.startsWith("projects/")
                ? modelId
                : `${this.resourceBase()}/publishers/google/models/${modelId}`,
              contents: mapMessages(input.contents),
              ...(input.system ? { systemInstruction: { parts: [{ text: input.system }] } } : { systemInstruction: systemInstruction(input.contents) }),
              ...(input.tools ? { tools: mapTools(toToolSet(input.tools)) } : {}),
              ...(input.displayName ? { displayName: input.displayName } : {}),
              ...(input.ttl ? { ttl: input.ttl } : {}),
              ...(input.expireTime ? { expireTime: input.expireTime } : {}),
              ...nativeOptions
            })
          }),
        { ...input, abortSignal: signal }
      );
      return normalizeCachedContent(json);
    } finally {
      cleanup();
    }
  }

  async get(input: ContextCacheGetInput): Promise<CachedContent> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const json = await fetchJsonWithRetry(() => this.fetcher(vertexResourceURL(this.baseURL, input.name), { method: "GET", headers: this.headers(), signal }), { ...input, abortSignal: signal });
      return normalizeCachedContent(json);
    } finally {
      cleanup();
    }
  }

  async update(input: ContextCacheUpdateInput): Promise<CachedContent> {
    if ((input.ttl !== undefined) === (input.expireTime !== undefined)) {
      throw new ConfigurationError("Vertex cache update requires exactly one of ttl or expireTime.");
    }
    if (input.ttl !== undefined && (!/^\d+(?:\.\d{1,9})?s$/.test(input.ttl) || Number(input.ttl.slice(0, -1)) <= 0)) {
      throw new ConfigurationError("Vertex cache ttl must be a positive duration in seconds, such as 3600s.");
    }
    if (input.expireTime !== undefined && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(input.expireTime) || !Number.isFinite(Date.parse(input.expireTime)))) {
      throw new ConfigurationError("Vertex cache expireTime must be an RFC 3339 timestamp.");
    }
    const field = input.ttl !== undefined ? "ttl" : "expireTime";
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const json = await fetchJsonWithRetry(() => this.fetcher(
        appendQuery(vertexResourceURL(this.baseURL, input.name), { updateMask: field }),
        { method: "PATCH", headers: this.headers(), redirect: "error", signal, body: JSON.stringify({ [field]: input[field] }) }
      ), { ...input, abortSignal: signal });
      return normalizeCachedContent(json);
    } finally {
      cleanup();
    }
  }

  async list(input: ContextCacheListInput = {}) {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const json = await fetchJsonWithRetry(
        () =>
          this.fetcher(appendQuery(`${this.baseURL}/cachedContents`, { pageSize: input.pageSize, pageToken: input.pageToken }), {
            method: "GET",
            headers: this.headers(),
            signal
          }),
        { ...input, abortSignal: signal }
      );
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
      const response = await fetchWithRetry(() => this.fetcher(vertexResourceURL(this.baseURL, input.name), { method: "DELETE", headers: this.headers(), signal }), { ...input, abortSignal: signal });
      const json = response.status === 204 ? {} : await parseJson(response);
      return { name: input.name, rawResponse: json };
    } finally {
      cleanup();
    }
  }
}

export class VertexBatchesClient implements BatchesClient {
  constructor(
    private readonly baseURL: string,
    private readonly fetcher: typeof globalThis.fetch,
    private readonly assertAccess: () => void
  ) {}

  private async request(path: string, method: string, input: BatchGetInput | BatchListInput | BatchCreateInput, body?: unknown) {
    this.assertAccess();
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const response = await fetchWithRetry(() => this.fetcher(path, {
        method, headers: { "content-type": "application/json" }, redirect: "error", signal,
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      }), { ...input, abortSignal: signal });
      // Cancel returns Empty; delete returns a long-running operation.
      if (response.status === 204) return {};
      return await parseJson(response);
    } finally { cleanup(); }
  }

  async create(input: BatchCreateInput): Promise<BatchJob> {
    this.assertAccess();
    if (input.requests) throw new UnsupportedFeatureError("Vertex batch jobs require Cloud Storage or BigQuery input; upload inline requests first.");
    const options = input.providerOptions ?? {};
    if (input.fileName !== undefined && options.inputConfig !== undefined) {
      throw new ConfigurationError("Vertex batch input requires either fileName or providerOptions.inputConfig, not both.");
    }
    if (input.fileName?.startsWith("bq://") && !/^bq:\/\/[^.\s/]+\.[^.\s/]+\.[^.\s/]+$/.test(input.fileName)) {
      throw new ConfigurationError("Vertex batch BigQuery input must use bq://project.dataset.table.");
    }
    if (input.fileName && !input.fileName.startsWith("gs://") && !input.fileName.startsWith("bq://")) {
      throw new ConfigurationError("Vertex batch fileName must be a gs:// or bq:// URI, not a Gemini Files API ID.");
    }
    const inputConfig = options.inputConfig ?? (input.fileName?.startsWith("gs://")
      ? { instancesFormat: "jsonl", gcsSource: { uris: [input.fileName] } }
      : input.fileName ? { instancesFormat: "bigquery", bigquerySource: { inputUri: input.fileName } } : undefined);
    if (!inputConfig || !options.outputConfig) throw new ConfigurationError("Vertex batch jobs require inputConfig (or fileName) and providerOptions.outputConfig.");
    const model = input.modelId.startsWith("projects/")
      ? (encodeVertexResourceName(input.modelId, "Vertex batch model"), input.modelId)
      : input.modelId.startsWith("claude-") ? `publishers/anthropic/models/${encodeVertexPathSegment(input.modelId, "Vertex Claude model")}`
        : vertexPublisherResource(input.modelId);
    const publisher = model.match(/(?:^|\/)publishers\/([^/]+)\/models\//)?.[1];
    if (publisher && publisher !== "google" && /\/locations\/global\/?$/.test(new URL(this.baseURL).pathname)) {
      throw new ConfigurationError("Vertex partner batch jobs require a supported regional endpoint; global is not supported. Configure location for the selected model.");
    }
    const json = await this.request(`${this.baseURL}/batchPredictionJobs`, "POST", input, {
      ...options, displayName: input.displayName ?? "zhivex-batch", model, inputConfig
    });
    return normalizeBatchJob(json);
  }

  async get(input: BatchGetInput): Promise<BatchJob> {
    return normalizeBatchJob(await this.request(vertexResourceURL(this.baseURL, input.name), "GET", input));
  }

  async list(input: BatchListInput = {}) {
    const json = await this.request(appendQuery(`${this.baseURL}/batchPredictionJobs`, {
      pageSize: input.pageSize, pageToken: input.pageToken,
      filter: typeof input.providerOptions?.filter === "string" ? input.providerOptions.filter : undefined
    }), "GET", input);
    return { batches: (json.batchPredictionJobs ?? []).map(normalizeBatchJob), nextPageToken: json.nextPageToken, rawResponse: json };
  }

  async cancel(input: BatchCancelInput): Promise<BatchJob> {
    await this.request(`${vertexResourceURL(this.baseURL, input.name)}:cancel`, "POST", input, {});
    // Cancellation is asynchronous; report the actual job state.
    return this.get(input);
  }

  async delete(input: BatchDeleteInput) {
    const json = await this.request(vertexResourceURL(this.baseURL, input.name), "DELETE", input);
    return { name: input.name, rawResponse: json };
  }
}

export const vertexPublisherResource = (modelId: string): string => {
  if (/^(?:projects\/[^/]+\/locations\/[^/]+\/)?endpoints\/[^/]+$/.test(modelId)) {
    return encodeVertexResourceName(modelId, "Vertex endpoint");
  }
  if (modelId.startsWith("endpoints/") || modelId.startsWith("projects/")) {
    throw new ConfigurationError("Vertex prediction endpoint must use endpoints/<id> or projects/<project>/locations/<location>/endpoints/<id>.");
  }
  if (modelId.startsWith("publishers/")) {
    const segments = modelId.split("/");
    if (segments.length !== 4 || segments[2] !== "models") {
      throw new ConfigurationError("Vertex publisher model must use publishers/<publisher>/models/<modelId>.");
    }
    return `publishers/${encodeVertexPathSegment(segments[1], "Vertex publisher")}/models/${encodeVertexPathSegment(segments[3], "Vertex model ID")}`;
  }
  if (/^[^/]+\/[^/]+$/.test(modelId)) {
    const [publisher, model] = modelId.split("/");
    return `publishers/${encodeVertexPathSegment(publisher, "Vertex publisher")}/models/${encodeVertexPathSegment(model, "Vertex model ID")}`;
  }
  return `publishers/google/models/${encodeVertexPathSegment(modelId, "Vertex model ID")}`;
};

export class VertexPredictionModel implements PredictionModel {
  readonly provider = "vertex";
  readonly capabilities: ModelCapabilities = {
    streaming: false, tools: false, structuredOutput: false, jsonMode: false,
    toolChoice: false, parallelToolCalls: false, vision: false, files: false,
    audioInput: false, audioOutput: false, embeddings: false, reasoning: false,
    webSearch: false, rawPrediction: true
  };

  constructor(
    readonly modelId: string,
    private readonly baseURL: string,
    private readonly accessToken: string,
    private readonly fetcher: typeof globalThis.fetch
  ) {}

  private headers() {
    return {
      "content-type": "application/json"
    };
  }

  private url(action: string) {
    const resource = vertexPublisherResource(this.modelId);
    const base = this.modelId.startsWith("projects/") ? this.baseURL.replace(/\/projects\/.*$/, "") : this.baseURL;
    return `${base}/${resource}:${encodeVertexPathSegment(action, "Vertex prediction action")}`;
  }

  private body(input: PredictionModelInput) {
    if (input.body !== undefined) return input.body;
    const nativeOptions = { ...input.providerOptions };
    delete nativeOptions.action;
    for (const key of ["instances", "parameters"] as const) {
      if (input[key] !== undefined && nativeOptions[key] !== undefined) {
        throw new ConfigurationError(`Vertex prediction providerOptions.${key} conflicts with a dedicated input field.`);
      }
    }
    return {
      ...(input.instances ? { instances: input.instances } : {}),
      ...(input.parameters ? { parameters: input.parameters } : {}),
      ...nativeOptions
    };
  }

  async predictRaw(input: PredictionModelInput): Promise<PredictionResult> {
    const action = typeof input.providerOptions?.action === "string" ? input.providerOptions.action : "predict";
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const json = await fetchJsonWithRetry(
        () =>
          this.fetcher(this.url(action), {
            method: "POST",
            redirect: "error",
            headers: this.headers(),
            signal,
            body: JSON.stringify(this.body(input))
          }),
        { ...input, abortSignal: signal }
      );
      return normalizePredictionResult(json);
    } finally {
      cleanup();
    }
  }

  async rawPredict(input: PredictionModelInput): Promise<PredictionResult> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const json = await fetchJsonWithRetry(
        () =>
          this.fetcher(this.url("rawPredict"), {
            method: "POST",
            redirect: "error",
            headers: this.headers(),
            signal,
            body: JSON.stringify(this.body(input))
          }),
        { ...input, abortSignal: signal }
      );
      return normalizePredictionResult(json);
    } finally {
      cleanup();
    }
  }

  async invoke(input: PredictionModelInput): Promise<PredictionResult> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const json = await fetchJsonWithRetry(
        () =>
          this.fetcher(this.url("invoke"), {
            method: "POST",
            redirect: "error",
            headers: this.headers(),
            signal,
            body: JSON.stringify(this.body(input))
          }),
        { ...input, abortSignal: signal }
      );
      return normalizePredictionResult(json);
    } finally {
      cleanup();
    }
  }

  async predictLongRunning(input: PredictionModelInput): Promise<PredictionOperation> {
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const json = await fetchJsonWithRetry(
        () =>
          this.fetcher(this.url("predictLongRunning"), {
            method: "POST",
            redirect: "error",
            headers: this.headers(),
            signal,
            body: JSON.stringify(this.body(input))
          }),
        { ...input, abortSignal: signal }
      );
      return normalizeOperation(json);
    } finally {
      cleanup();
    }
  }

  async fetchPredictionOperation(input: PredictionOperationInput): Promise<PredictionOperation> {
    if (input.providerOptions?.operationName !== undefined || input.providerOptions?.operation_name !== undefined) {
      throw new ConfigurationError("Vertex prediction operationName must be supplied through name.");
    }
    const { signal, cleanup } = withTimeoutSignal(input);
    try {
      const json = await fetchJsonWithRetry(
        () =>
          this.fetcher(this.url("fetchPredictOperation"), {
            method: "POST",
            redirect: "error",
            headers: this.headers(),
            signal,
            body: JSON.stringify({
              operationName: input.name,
              ...(input.providerOptions ?? {})
            })
          }),
        { ...input, abortSignal: signal }
      );
      return normalizeOperation(json);
    } finally {
      cleanup();
    }
  }
}
