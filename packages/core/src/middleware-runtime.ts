import { isJsonSchema } from "./json-schema.js";
import { isAdaptedSchema } from "./standard-schema.js";
import { createHash, randomUUID } from "node:crypto";

import { ValidationError } from "./errors.js";
import type {
  CircuitBreakerState,
  FinishReason,
  GenerateResult,
  LanguageModel,
  LanguageModelMiddleware,
  LanguageModelTelemetryEvent,
  ModelGenerateInput,
  ProviderOptions,
  StreamEvent
} from "./types.js";

const cacheKeySensitiveField = /(?:^|[-_])(api[-_]?key|authorization|cookie|credential|password|secret|token)(?:$|[-_])/iu;
const cacheKeyOmittedFields = new Set([
  "abortSignal",
  "execute",
  "inputGuardrails",
  "isEnabled",
  "onError",
  "outputGuardrails",
  "signal"
]);

const canonicalCacheInput = (value: unknown, seen = new WeakSet<object>(), path: string[] = []): string => {
  if (value === null) return "null";
  if (value === undefined) return '"[undefined]"';
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (Number.isNaN(value)) return '"[number:NaN]"';
    if (value === Number.POSITIVE_INFINITY) return '"[number:Infinity]"';
    if (value === Number.NEGATIVE_INFINITY) return '"[number:-Infinity]"';
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }
  if (typeof value === "bigint") return JSON.stringify(`[bigint:${value.toString()}]`);
  if (typeof value === "function" || typeof value === "symbol") {
    throw new TypeError("Generate cache keys cannot canonicalize functions or symbols.");
  }

  if (value instanceof Date) return JSON.stringify(`[date:${value.toISOString()}]`);
  // Zod instances gain properties lazily, so adapted schemas are keyed by their document.
  if (isAdaptedSchema(value) && isJsonSchema(value)) return canonicalCacheInput({ jsonSchema: value.jsonSchema }, seen, path);
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    const bytes = value instanceof ArrayBuffer
      ? new Uint8Array(value)
      : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    return JSON.stringify(`[bytes:sha256:${createHash("sha256").update(bytes).digest("hex")}]`);
  }
  if (typeof AbortSignal !== "undefined" && value instanceof AbortSignal) {
    return '"[abort-signal]"';
  }
  if (seen.has(value)) {
    throw new TypeError("Generate cache keys cannot canonicalize cyclic input.");
  }

  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return `[${value.map((entry, index) => canonicalCacheInput(entry, seen, [...path, String(index)])).join(",")}]`;
    }

    return `{${Object.keys(value)
      // Only SDK control fields are omitted. Identically named fields inside
      // messages, tool results, schemas and provider options are model input.
      .filter((key) => !(path.length === 1 && path[0] === "input" && key === "abortSignal") &&
        !(path.length === 3 && path[0] === "input" && path[1] === "tools" && cacheKeyOmittedFields.has(key)))
      .sort()
      .map((key) => {
        if (cacheKeySensitiveField.test(key)) {
          throw new TypeError("Generate cache keys cannot include sensitive fields.");
        }
        const entry = (value as Record<string, unknown>)[key];
        const serialized = canonicalCacheInput(entry, seen, [...path, key]);
        return `${JSON.stringify(key)}:${serialized}`;
      })
      .join(",")}}`;
  } finally {
    seen.delete(value);
  }
};

const createDefaultGenerateCacheKey = (input: unknown): string =>
  `generate:v3:${createHash("sha256").update(canonicalCacheInput(input)).digest("hex")}`;
const defaultGenerateCacheModelScopes = new WeakMap<LanguageModel, string>();
const getDefaultGenerateCacheModelScope = (model: LanguageModel): string => {
  const existing = defaultGenerateCacheModelScopes.get(model);
  if (existing) {
    return existing;
  }
  const created = `model-instance:${randomUUID()}`;
  defaultGenerateCacheModelScopes.set(model, created);
  return created;
};
const telemetryObserversSymbol = Symbol("zhivex-ai.telemetry-observers");
type TelemetryObserver<TProviderOptions extends ProviderOptions = ProviderOptions> = (
  event: LanguageModelTelemetryEvent<TProviderOptions>
) => void | Promise<void>;

type LanguageModelWithTelemetry<TProviderOptions extends ProviderOptions = ProviderOptions> = LanguageModel<TProviderOptions> & {
  [telemetryObserversSymbol]?: TelemetryObserver<TProviderOptions>[];
};

export interface GenerateCache {
  /** Persistent implementations require an explicit stable scope before middleware can read or write entries. */
  readonly scopeRequirement?: "stable";
  get(key: string): Promise<GenerateResult | undefined> | GenerateResult | undefined;
  set(key: string, value: GenerateResult): Promise<void> | void;
}

const getTelemetryObservers = <TProviderOptions extends ProviderOptions>(
  model: LanguageModel<TProviderOptions>
): TelemetryObserver<TProviderOptions>[] =>
  [...(((model as LanguageModelWithTelemetry<TProviderOptions>)[telemetryObserversSymbol] ?? []) as TelemetryObserver<TProviderOptions>[])];

export const emitLanguageModelTelemetryEvent = async <TProviderOptions extends ProviderOptions>(
  model: LanguageModel<TProviderOptions>,
  event: LanguageModelTelemetryEvent<TProviderOptions>
) => {
  const observers = getTelemetryObservers(model);
  for (const observer of observers) {
    await observer(event);
  }
};

export const wrapLanguageModel = <TProviderOptions extends ProviderOptions>(
  model: LanguageModel<TProviderOptions>,
  middlewares: Array<LanguageModelMiddleware<TProviderOptions>>
): LanguageModel<TProviderOptions> => {
  if (!middlewares.length) {
    return model;
  }

  const runGenerate = async (input: ModelGenerateInput<TProviderOptions>): Promise<GenerateResult> => {
    let index = -1;

    const run = async (position: number): Promise<GenerateResult> => {
      if (position <= index) {
        throw new Error("Language model middleware called next() multiple times.");
      }

      index = position;
      const middleware = middlewares[position];
      if (!middleware?.wrapGenerate) {
        return position >= middlewares.length ? model.generate(input) : run(position + 1);
      }

      return middleware.wrapGenerate({ model, input }, () => run(position + 1));
    };

    return run(0);
  };

  const runStream = async (input: ModelGenerateInput<TProviderOptions>): Promise<AsyncIterable<StreamEvent>> => {
    if (!model.stream) {
      throw new Error(`Language model "${model.provider}/${model.modelId}" does not support streaming.`);
    }

    let index = -1;

    const run = async (position: number): Promise<AsyncIterable<StreamEvent>> => {
      if (position <= index) {
        throw new Error("Language model middleware called next() multiple times.");
      }

      index = position;
      const middleware = middlewares[position];
      if (!middleware?.wrapStream) {
        return position >= middlewares.length ? model.stream!(input) : run(position + 1);
      }

      return middleware.wrapStream({ model, input }, () => run(position + 1));
    };

    return run(0);
  };

  const wrappedModel: LanguageModelWithTelemetry<TProviderOptions> = {
    ...model,
    ...(model.resolveCapabilities
      ? { resolveCapabilities: (input: Pick<ModelGenerateInput<TProviderOptions>, "providerOptions">) => model.resolveCapabilities!(input) }
      : {}),
    generate(input: ModelGenerateInput<TProviderOptions>): Promise<GenerateResult> {
      return runGenerate(input);
    },
    stream: model.stream
      ? (input: ModelGenerateInput<TProviderOptions>) => runStream(input)
      : undefined
  };

  const telemetryObservers = [
    ...getTelemetryObservers(model),
    ...middlewares
      .filter((middleware) => middleware.name === "telemetry")
      .map((middleware) => (event: LanguageModelTelemetryEvent<TProviderOptions>) => {
        const telemetryMiddleware = middleware as LanguageModelMiddleware<TProviderOptions> & {
          onTelemetryEvent?: TelemetryObserver<TProviderOptions>;
        };
        return telemetryMiddleware.onTelemetryEvent?.(event);
      })
      .filter(Boolean)
  ];

  if (telemetryObservers.length) {
    Object.defineProperty(wrappedModel, telemetryObserversSymbol, {
      value: telemetryObservers,
      enumerable: false,
      configurable: false
    });
  }

  return wrappedModel;
};

export const createTelemetryMiddleware = <TProviderOptions extends ProviderOptions>(options: {
  onEvent: (event: LanguageModelTelemetryEvent<TProviderOptions>) => void | Promise<void>;
}): LanguageModelMiddleware<TProviderOptions> => {
  let nextGenerateId = 1;
  let nextStreamId = 1;
  const reportTelemetry = async (event: LanguageModelTelemetryEvent<TProviderOptions>) => {
    try {
      await options.onEvent(event);
    } catch {
      // Telemetry is best-effort and never owns the model operation outcome.
    }
  };
  const middleware: LanguageModelMiddleware<TProviderOptions> & {
    onTelemetryEvent?: TelemetryObserver<TProviderOptions>;
  } = {
    name: "telemetry",
    onTelemetryEvent: reportTelemetry,
    async wrapGenerate(context, next) {
    const generateId = nextGenerateId;
    nextGenerateId += 1;
    const startedAt = Date.now();
    await reportTelemetry({
      type: "generate-start",
      generateId,
      model: context.model,
      input: context.input,
      startedAt
    });

    try {
      const output = await next();
      const finishedAt = Date.now();
      await reportTelemetry({
        type: "generate-finish",
        generateId,
        model: context.model,
        input: context.input,
        output,
        startedAt,
        finishedAt,
        latencyMs: finishedAt - startedAt
      });
      return output;
    } catch (error) {
      const finishedAt = Date.now();
      const err = error instanceof Error ? error : new Error(String(error));
      await reportTelemetry({
        type: "generate-error",
        generateId,
        model: context.model,
        input: context.input,
        error: err,
        startedAt,
        finishedAt,
        latencyMs: finishedAt - startedAt
      });
      throw error;
    }
  },
  async wrapStream(context, next) {
    const streamId = nextStreamId;
    nextStreamId += 1;

    return (async function* () {
        const operationStartedAt = Date.now();
        let finishReason: FinishReason | undefined;
        let providerFinishReason: string | undefined;
        let usage: Extract<StreamEvent, { type: "finish" }>["usage"];
        let firstChunkAt: number | undefined;
        let previousChunkAt: number | undefined;
        let outputChunkCount = 0;
        let terminalEventEmitted = false;

        try {
          await reportTelemetry({
            type: "stream-start",
            streamId,
            model: context.model,
            input: context.input,
            startedAt: operationStartedAt
          });
          const stream = await next();
          for await (const event of stream) {
            if (event.type === "finish") {
              finishReason = event.finishReason;
              providerFinishReason = event.providerFinishReason;
              usage = event.usage;
              const finishedAt = Date.now();
              terminalEventEmitted = true;
              await reportTelemetry({
                type: "stream-finish",
                streamId,
                model: context.model,
                input: context.input,
                startedAt: operationStartedAt,
                finishedAt,
                latencyMs: finishedAt - operationStartedAt,
                finishReason,
                providerFinishReason,
                usage,
                outputChunkCount
              });
            } else if (event.type === "error") {
              const finishedAt = Date.now();
              terminalEventEmitted = true;
              await reportTelemetry({
                type: "stream-error",
                streamId,
                model: context.model,
                input: context.input,
                error: event.error,
                startedAt: operationStartedAt,
                finishedAt,
                latencyMs: finishedAt - operationStartedAt,
                outputChunkCount
              });
            } else {
              const chunkAt = Date.now();
              firstChunkAt ??= chunkAt;
              const timeSincePreviousChunkMs = previousChunkAt === undefined
                ? undefined
                : chunkAt - previousChunkAt;
              previousChunkAt = chunkAt;
              outputChunkCount += 1;
              await reportTelemetry({
                type: "stream-chunk",
                streamId,
                model: context.model,
                input: context.input,
                startedAt: operationStartedAt,
                chunkAt,
                chunkIndex: outputChunkCount,
                timeToFirstChunkMs: outputChunkCount === 1 ? chunkAt - operationStartedAt : undefined,
                timeSincePreviousChunkMs
              });
            }

            yield event;
            if (terminalEventEmitted) return;
          }

          if (!terminalEventEmitted) {
            const finishedAt = Date.now();
            terminalEventEmitted = true;
            await reportTelemetry({
              type: "stream-finish",
              streamId,
              model: context.model,
              input: context.input,
              startedAt: operationStartedAt,
              finishedAt,
              latencyMs: finishedAt - operationStartedAt,
              finishReason,
              providerFinishReason,
              usage,
              outputChunkCount
            });
          }
        } catch (error) {
          const finishedAt = Date.now();
          const err = error instanceof Error ? error : new Error(String(error));
          if (!terminalEventEmitted) {
            terminalEventEmitted = true;
            await reportTelemetry({
              type: "stream-error",
              streamId,
              model: context.model,
              input: context.input,
              error: err,
              startedAt: operationStartedAt,
              finishedAt,
              latencyMs: finishedAt - operationStartedAt,
              outputChunkCount
            });
          }
          throw error;
        } finally {
          if (!terminalEventEmitted) {
            terminalEventEmitted = true;
            const finishedAt = Date.now();
            const error = Object.assign(
              new Error("Stream consumption ended before the provider stream completed."),
              { name: "AbortError" }
            );
            await reportTelemetry({
              type: "stream-error",
              streamId,
              model: context.model,
              input: context.input,
              error,
              startedAt: operationStartedAt,
              finishedAt,
              latencyMs: finishedAt - operationStartedAt,
              outputChunkCount
            });
          }
        }
      })();
  }
  };

  return middleware;
};

export const createCachedGenerateMiddleware = <TProviderOptions extends ProviderOptions>(options: {
  cache: GenerateCache;
  /**
   * Cache namespace for the model's authentication and tenant boundary. Use a stable value for
   * persistent caches and distinct values for distinct credentials, tenants, or upstream URLs.
   * Without an explicit scope, cache entries are isolated to the model instance and process.
   */
  scope?: string | ((input: ModelGenerateInput<TProviderOptions>, model: LanguageModel<TProviderOptions>) => string);
  /** A custom key owns the complete partitioning contract, including authentication and tenant boundaries. */
  getKey?: (input: ModelGenerateInput<TProviderOptions>, model: LanguageModel<TProviderOptions>) => string;
}): LanguageModelMiddleware<TProviderOptions> => {
  if (typeof options.scope === "string" && options.scope.trim().length === 0) {
    throw new ValidationError('The generate cache "scope" must be a non-empty string.');
  }

  return {
  name: "cache",
  async wrapGenerate(context, next) {
    if (!options.getKey && options.scope === undefined && options.cache.scopeRequirement === "stable") {
      return next();
    }
    let key: string;
    if (options.getKey) {
      key = options.getKey(context.input, context.model);
    } else {
      const scope = typeof options.scope === "function"
        ? options.scope(context.input, context.model)
        : options.scope ?? getDefaultGenerateCacheModelScope(context.model);
      if (typeof scope !== "string" || scope.trim().length === 0) {
        throw new ValidationError('The generate cache "scope" must resolve to a non-empty string.');
      }
      try {
        key = createDefaultGenerateCacheKey({
          scope,
          provider: context.model.provider,
          modelId: context.model.modelId,
          input: context.input
        });
      } catch {
        return next();
      }
    }

    const cached = await options.cache.get(key);
    if (cached) {
      return cached;
    }

    const output = await next();
    await options.cache.set(key, output);
    return output;
  }
  };
};

export const createInMemoryGenerateCache = (options: {
  /** LRU entry limit. Omit to preserve unlimited retention. */
  maxEntries?: number;
  /** Maximum total UTF-8 JSON bytes of keys and values. Unserializable entries are skipped. */
  maxBytes?: number;
  /** Expiration since set(), in milliseconds. Reads do not extend it. */
  ttlMs?: number;
} = {}): GenerateCache => {
  for (const [name, value] of Object.entries(options)) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) {
      throw new ValidationError(`The in-memory generate cache "${name}" must be a positive safe integer.`);
    }
  }
  // Preserve the original allocation and access cost when no limits are requested.
  if (options.maxEntries === undefined && options.maxBytes === undefined && options.ttlMs === undefined) {
    const values = new Map<string, GenerateResult>();
    return { get: key => values.get(key), set: (key, value) => { values.set(key, value); } };
  }
  const store = new Map<string, { value: GenerateResult; expiresAt: number; bytes: number }>();
  let totalBytes = 0;
  // Separate insertion order keeps expiry pruning independent of LRU reads.
  const expirations = new Map<string, number>();
  const remove = (key: string) => {
    const entry = store.get(key);
    if (entry) totalBytes -= entry.bytes;
    store.delete(key);
    expirations.delete(key);
  };
  return {
    get(key) {
      const entry = store.get(key);
      if (!entry) return undefined;
      if (Date.now() >= entry.expiresAt) {
        remove(key);
        return undefined;
      }
      // Map insertion order is the LRU order.
      store.delete(key);
      store.set(key, entry);
      return entry.value;
    },
    set(key, value) {
      let bytes = 0;
      if (options.maxBytes !== undefined) {
        try {
          bytes = Buffer.byteLength(JSON.stringify(value), "utf8") + Buffer.byteLength(key, "utf8");
        } catch {
          remove(key);
          return;
        }
      }
      remove(key);
      if (options.maxBytes !== undefined && bytes > options.maxBytes) return;
      const now = Date.now();
      // Expired entries must not evict live entries. No timers keep a process alive.
      if (options.ttlMs !== undefined) {
        for (const [entryKey, expiresAt] of expirations) {
          if (now < expiresAt) break;
          remove(entryKey);
        }
        expirations.set(key, now + options.ttlMs);
      }
      store.set(key, { value, bytes, expiresAt: options.ttlMs === undefined ? Infinity : now + options.ttlMs });
      totalBytes += bytes;
      while (store.size > (options.maxEntries ?? Infinity) || totalBytes > (options.maxBytes ?? Infinity)) {
        remove(store.keys().next().value!);
      }
    }
  };
};

export const createCircuitBreakerMiddleware = <TProviderOptions extends ProviderOptions>(options: {
  failureThreshold?: number;
  cooldownMs?: number;
  isFailure?: (error: Error) => boolean;
  /** Best-effort state observer. Observer failures do not alter model outcomes. */
  onStateChange?: (state: CircuitBreakerState & { model: LanguageModel<TProviderOptions>; status: "open" | "half-open" | "closed" }) => void | Promise<void>;
}): LanguageModelMiddleware<TProviderOptions> => {
  const failureThreshold = options.failureThreshold ?? 3;
  const cooldownMs = options.cooldownMs ?? 30_000;
  if (!Number.isSafeInteger(failureThreshold) || failureThreshold <= 0) {
    throw new ValidationError('The circuit breaker "failureThreshold" must be a positive safe integer.');
  }
  if (!Number.isSafeInteger(cooldownMs) || cooldownMs < 0) {
    throw new ValidationError('The circuit breaker "cooldownMs" must be a non-negative safe integer.');
  }
  type InternalCircuitBreakerState = CircuitBreakerState & { halfOpenProbeInFlight: boolean };
  type CircuitBreakerPermit = {
    state: InternalCircuitBreakerState;
    halfOpenProbe: boolean;
  };
  const states = new WeakMap<LanguageModel<TProviderOptions>, InternalCircuitBreakerState>();
  const getState = (model: LanguageModel<TProviderOptions>): InternalCircuitBreakerState => {
    const existing = states.get(model);
    if (existing) {
      return existing;
    }
    const created: InternalCircuitBreakerState = { failures: 0, halfOpenProbeInFlight: false };
    states.set(model, created);
    return created;
  };
  const notifyStateChange = async (
    model: LanguageModel<TProviderOptions>,
    state: InternalCircuitBreakerState,
    status: "open" | "half-open" | "closed"
  ): Promise<void> => {
    try {
      await options.onStateChange?.({
        failures: state.failures,
        openedAt: state.openedAt,
        model,
        status
      });
    } catch {
      // State observers are operational hooks and must not alter model outcomes.
    }
  };
  const openError = (model: LanguageModel<TProviderOptions>) =>
    new Error(`Circuit breaker open for model "${model.provider}/${model.modelId}".`);

  const beginRequest = async (model: LanguageModel<TProviderOptions>): Promise<CircuitBreakerPermit> => {
    const state = getState(model);
    if (state.openedAt === undefined) {
      return { state, halfOpenProbe: false };
    }

    const cooldownElapsed = Date.now() - state.openedAt >= cooldownMs;
    if (!cooldownElapsed || state.halfOpenProbeInFlight) {
      throw openError(model);
    }

    state.halfOpenProbeInFlight = true;
    await notifyStateChange(model, state, "half-open");
    return { state, halfOpenProbe: true };
  };

  const markSuccess = async (
    model: LanguageModel<TProviderOptions>,
    permit: CircuitBreakerPermit
  ): Promise<void> => {
    const { state } = permit;
    if (!permit.halfOpenProbe && state.openedAt !== undefined) {
      return;
    }
    const changed = state.failures > 0 || state.openedAt !== undefined || state.halfOpenProbeInFlight;
    state.failures = 0;
    state.openedAt = undefined;
    state.halfOpenProbeInFlight = false;
    if (changed) {
      await notifyStateChange(model, state, "closed");
    }
  };

  const markFailure = async (
    model: LanguageModel<TProviderOptions>,
    permit: CircuitBreakerPermit,
    error: unknown
  ): Promise<void> => {
    const { state } = permit;
    const err = error instanceof Error ? error : new Error(String(error));
    let isFailure = true;
    try {
      isFailure = options.isFailure?.(err) ?? true;
    } catch {
      isFailure = true;
    }
    if (!isFailure) {
      if (permit.halfOpenProbe) {
        await markSuccess(model, permit);
      }
      return;
    }

    const wasOpen = state.openedAt !== undefined;
    state.failures += 1;
    if (permit.halfOpenProbe) {
      state.halfOpenProbeInFlight = false;
      state.openedAt = Date.now();
      await notifyStateChange(model, state, "open");
    } else if (!wasOpen && state.failures >= failureThreshold) {
      state.openedAt = Date.now();
      await notifyStateChange(model, state, "open");
    }
  };

  return {
    name: "circuit-breaker",
    async wrapGenerate(context, next) {
      const permit = await beginRequest(context.model);
      try {
        const result = await next();
        await markSuccess(context.model, permit);
        return result;
      } catch (error) {
        await markFailure(context.model, permit, error);
        throw error;
      }
    },
    async wrapStream(context, next) {
      return (async function* (): AsyncGenerator<StreamEvent> {
        const permit = await beginRequest(context.model);
        let settled = false;
        try {
          const stream = await next();
          for await (const event of stream) {
            if (event.type === "error") {
              await markFailure(context.model, permit, event.error);
              settled = true;
              yield event;
              return;
            }
            yield event;
          }
          await markSuccess(context.model, permit);
          settled = true;
        } catch (error) {
          if (!settled) await markFailure(context.model, permit, error);
          settled = true;
          throw error;
        } finally {
          if (!settled && permit.halfOpenProbe) {
            permit.state.halfOpenProbeInFlight = false;
          }
        }
      })();
    }
  };
};
