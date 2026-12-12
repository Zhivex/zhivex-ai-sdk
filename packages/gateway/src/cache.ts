import {
  createCachedGenerateMiddleware, type GenerateResult, type LanguageModel, type ModelGenerateInput
} from "@zhivex-ai/core/generation";
import { operationControl } from "./operation.js";
import { targetKey } from "./target.js";
import type { GatewayConfig, GatewayModelTarget } from "./types.js";

export const cachedResults = new WeakSet<GenerateResult>();

const isCacheable = (input: ModelGenerateInput) =>
  (!input.tools || Object.keys(input.tools).length === 0) && !input.providerOptions &&
  input.messages.every(message => message.parts.every(part => part.type === "text"));

export const createGatewayCache = (cache: GatewayConfig["cache"]) => {
  const flights = new Map<string, { promise: Promise<GenerateResult>; controller: AbortController; users: number }>();
  const cacheWrites = new Set<Promise<void>>();
  let droppedCacheWrites = 0;
  return {
    diagnostics: () => ({ pendingCacheWrites: cacheWrites.size, droppedCacheWrites, inFlightCacheKeys: flights.size }),
    pending: () => [...cacheWrites],
    async generate(
      model: LanguageModel, target: GatewayModelTarget, input: ModelGenerateInput,
      scope: string | undefined, cacheScope: string | undefined,
      dispatch: (input: ModelGenerateInput) => Promise<GenerateResult>
    ): Promise<GenerateResult> {
      if (!cache || !cacheScope?.trim() || !isCacheable(input)) return dispatch(input);
      let key: string | undefined, hit = false;
      const middleware = createCachedGenerateMiddleware({
        scope: JSON.stringify([cache.scope, cacheScope, scope ?? null, targetKey(target)]),
        cache: {
          async get(id) {
            key = id;
            const control = operationControl(input.abortSignal, cache.timeoutMs ?? 50);
            try { const value = await control.wait(Promise.resolve(cache.store.get(id))); if (value) { hit = true; return structuredClone(value); } }
            catch { input.abortSignal?.throwIfAborted(); /* Cache outages are misses. */ }
            finally { control.dispose(); }
            return undefined;
          },
          set(id, value) {
            // Stores may hang: writes must never delay a completed provider response.
            if (value.finishReason === "tool-calls" || value.audio?.length || value.images?.length ||
                value.message?.parts.some(part => part.type !== "text") ||
                value.messages?.some(message => message.parts.some(part => part.type !== "text"))) return;
            if (cacheWrites.size >= 256) { droppedCacheWrites++; return; }
            const control = operationControl(undefined, cache.timeoutMs ?? 50);
            try {
              const write = control.wait(Promise.resolve(cache.store.set(id, structuredClone(value))))
                .catch(() => undefined).finally(() => { control.dispose(); cacheWrites.delete(write); });
              cacheWrites.add(write);
            } catch { control.dispose(); }
          }
        }
      });
      const result = await middleware.wrapGenerate!({ model, input }, async () => {
        input.abortSignal?.throwIfAborted();
        if (!key) return dispatch(input);
        let flight = flights.get(key);
        if (!flight) {
          if (flights.size >= 1024) return dispatch(input);
          const controller = new AbortController();
          const promise = dispatch({ ...input, abortSignal: controller.signal });
          flight = { controller, promise, users: 0 }; flights.set(key, flight);
          const id = key, current = flight;
          void promise.finally(() => { if (flights.get(id) === current) flights.delete(id); }).catch(() => undefined);
        } else hit = true;
        flight.users++;
        const wait = operationControl(input.abortSignal);
        try { return structuredClone(await wait.wait(flight.promise)); }
        finally {
          wait.dispose(); flight.users--;
          if (flight.users === 0) { if (flights.get(key) === flight) flights.delete(key); flight.controller.abort(); }
        }
      });
      input.abortSignal?.throwIfAborted();
      if (hit) cachedResults.add(result);
      return result;
    }
  };
};
