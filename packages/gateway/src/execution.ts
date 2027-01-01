import { isProviderToolCallError } from "./core-errors.js";
import { enforceEgressPolicy } from "@zhivex-ai/core/experimental";
import { calculateModelCost } from "@zhivex-ai/core/catalog";
import { type GenerateResult, type LanguageModel, type ModelGenerateInput, type StreamEvent, type TokenUsage } from "@zhivex-ai/core/generation";
import { type GatewayConfig, type GatewayModelTarget } from "./types.js";
import { GatewayBudgetError, type GatewayBudgetReservation } from "./budget.js";
import type { GatewayAdmissionLease } from "./admission.js";
import { createGatewayCache } from "./cache.js";
import { operationControl } from "./operation.js";
const reportedTokens = (usage?: TokenUsage) => usage?.totalTokens !== undefined && Number.isSafeInteger(usage.totalTokens) && usage.totalTokens >= 0 ? usage.totalTokens : undefined;
/** Provider dispatch, resource lifetimes and exact caching are shared by every routed operation. */
export const createGatewayExecutor = (config: GatewayConfig) => {
  const authorize = async (target: GatewayModelTarget, providerOptions: unknown) => {
    if (!config.egressPolicy) return;
    const deployment = target.deploymentId === undefined ? undefined : config.deployments?.[target.deploymentId];
    if (target.deploymentId !== undefined) {
      const registered = deployment?.provider === target.provider ? deployment : undefined;
      await enforceEgressPolicy(
        config.egressPolicy,
        {
          provider: target.provider,
          modelId: target.modelId,
          region: registered?.region,
          endpoint: registered?.endpoint
        },
        {
          region: target.region ?? (registered ? undefined : "unregistered"),
          endpoint: target.endpoint ?? (registered ? undefined : "https://unregistered.invalid")
        },
        providerOptions,
        { authoritativeDestination: true }
      );
      return;
    }
    await config.egressPolicy.assert({
      provider: target.provider,
      model: target.modelId,
      region: target.region,
      endpoint: target.endpoint
    });
  };
  const cache = createGatewayCache(config.cache);
  let settlementFailures = 0;
  const settlements = new Set<Promise<void>>();
  const safe = (action: () => void | Promise<void>) => {
    try {
      const result = action();
      if (result) {
        const control = operationControl(undefined, config.resourceTimeoutMs ?? 1000);
        const completion = control.wait(Promise.resolve(result)).catch(() => { settlementFailures++; }).finally(() => { control.dispose(); settlements.delete(completion); });
        settlements.add(completion);
      }
    } catch { settlementFailures++; }
  };
  const begin = async (target: GatewayModelTarget, input: ModelGenerateInput, scope?: string, messageJsonLength?: number) => {
    const signal = input.abortSignal;
    signal?.throwIfAborted();
    let admission: GatewayAdmissionLease | undefined, reservation: GatewayBudgetReservation | undefined;
    let started = false, ended = false;
    const finish = async (usage?: TokenUsage) => {
      if (ended) return; ended = true;
      signal?.removeEventListener("abort", abort);
      const acquired = admission; admission = undefined;
      if (acquired) safe(() => acquired.release(reportedTokens(usage)));
      if (reservation) {
        let amount: number | null = null;
        if (usage) {
          try {
            const cost = calculateModelCost({ catalog: config.modelCatalog!, ...target, usage,
              cacheAssumption: config.costAccounting?.cacheAssumption,
              reasoningAccounting: config.costAccounting?.reasoningAccounting?.[target.provider] });
            if (cost.currency === config.budget!.currency && cost.status === "known") amount = cost.amount;
          } catch { /* Unknown usage retains its reservation. */ }
        }
        const held = reservation; reservation = undefined;
        safe(() => started ? held.settle(amount) : held.cancel());
      }
    };
    const abort = () => { void finish(); };
    signal?.addEventListener("abort", abort, { once: true });
    try {
      if (config.admission) admission = await config.admission.acquire({ target, signal,
        tokens: input.maxTokens === undefined ? undefined : Math.ceil((messageJsonLength ?? JSON.stringify(input.messages).length) / 4) + input.maxTokens });
      if (signal?.aborted) {
        const late = admission; admission = undefined;
        if (late) safe(() => late.release());
        signal.throwIfAborted();
      }
      if (config.budget) {
        if (settlementFailures || settlements.size >= 1024 || !scope?.trim()) throw new GatewayBudgetError();
        try { reservation = await config.budget.store.reserve({ scope, currency: config.budget.currency, amount: config.budget.reserveAmount, signal }); }
        catch { throw new GatewayBudgetError(); }
      }
      if (signal?.aborted) {
        const late = reservation; reservation = undefined;
        if (late) safe(() => late.cancel());
        signal.throwIfAborted();
      }
      return { start() { signal?.throwIfAborted(); started = true; }, finish };
    } catch (error) { await finish(); throw error; }
  };
  const generate = async (model: LanguageModel, target: GatewayModelTarget, input: ModelGenerateInput, scope?: string, messageJsonLength?: number): Promise<GenerateResult> => {
    const lease = await begin(target, input, scope, messageJsonLength);
    try { lease.start(); const result = await model.generate(input); await lease.finish(result.usage); return result; }
    catch (error) { await lease.finish(isProviderToolCallError(error) ? error.usage : undefined); throw error; }
  };
  return {
    diagnostics: () => ({ settlementFailures, pendingSettlements: settlements.size, ...cache.diagnostics() }),
    flush: async () => { await Promise.all([...settlements, ...cache.pending()]); },
    async generate(model: LanguageModel, target: GatewayModelTarget, input: ModelGenerateInput, scope?: string, cacheScope?: string, messageJsonLength?: number): Promise<GenerateResult> {
      await authorize(target, input.providerOptions);
      return cache.generate(model, target, input, scope, cacheScope,
        request => generate(model, target, request, scope, messageJsonLength));
    },
    async stream(model: LanguageModel, target: GatewayModelTarget, input: ModelGenerateInput, scope?: string, messageJsonLength?: number): Promise<AsyncIterable<StreamEvent>> {
      await authorize(target, input.providerOptions);
      const lease = await begin(target, input, scope, messageJsonLength);
      try {
        lease.start();
        const source = await model.stream!(input);
        return (async function* () {
          let usage: TokenUsage | undefined;
          try {
            for await (const event of source) { if (event.type === "finish") usage = event.usage; yield event; }
          } catch (error) {
            if (isProviderToolCallError(error)) usage = error.usage;
            throw error;
          } finally { await lease.finish(usage); }
        })();
      } catch (error) { await lease.finish(isProviderToolCallError(error) ? error.usage : undefined); throw error; }
    }
  };
};
