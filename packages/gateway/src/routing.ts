import type { LanguageModel } from "@zhivex-ai/core/generation";
import { calculateModelCost } from "@zhivex-ai/core/catalog";
import { scoreAdaptiveTarget, validateAdaptivePolicy } from "./adaptive-routing.js";
import { GatewayBudgetError } from "./budget.js";
import { GatewayCircuitOpenError } from "./circuit-breaker.js";
import { createRouteDecision } from "./compat.js";
import { validateGatewayMessages } from "./history.js";
import { catalogRoutingRate, validateRoutingPolicy } from "./routing-policy.js";
import { isCustomProviderId, sameTarget, targetKey } from "./target.js";
import {
  abortReason, boundedInteger, bypassesCache, createAttempt, estimateTokens, getInputText, historySkipReason,
  modelForCall, redactSensitiveErrorMessage, requestHasImages, requestHasToolHistory, supportsReasoning,
  type RouteCandidate, type RouteContext, type RouteOptions, type RouteRequest, type RouteRequiredCapabilities
} from "./route.js";
import {
  GatewayError, type GatewayAttempt, type GatewayConfig, type GatewayModelTarget, type GatewayProviderId,
  type GatewayRequest, type GatewayRoutingMode, type GatewayTaskIntent
} from "./types.js";

const DEFAULT_MAX_FALLBACKS = 8;
const MAX_MAX_FALLBACKS = 32;
const DEFAULT_OBSERVER_TIMEOUT_MS = 1_000;
const MAX_MODEL_ID_CHARS = 256;

const defaultScoreTarget = (
  mode: GatewayRoutingMode,
  intent: GatewayTaskIntent,
  target: GatewayModelTarget,
  config: GatewayConfig
) => {
  const model = target.modelId.toLowerCase();
  const localBoost = config.routingPolicy?.mode !== "evidence" && target.provider === "ollama" ? -2 : 0;
  const evidence = config.routingPolicy?.mode === "evidence";
  const qualityProfile = config.routingPolicy?.qualityProfiles?.find(profile => sameTarget(profile.target, target) && profile.intent === intent);
  const qualityBoost = qualityProfile ? qualityProfile.score * 4 : !evidence && (model.includes("pro") || model.includes("claude")) ? 2 : 0;
  const speedBoost = !evidence && (model.includes("flash") || model.includes("lite")) ? 2 : 0;
  const reasoningBoost = !qualityProfile && !evidence && (model.includes("pro") || model.includes("claude")) ? 2 : 0;
  const catalogCost = catalogRoutingRate(config.modelCatalog?.find(target.provider, target.modelId));
  const costPenalty = config.providerCostsPer1kTokens?.[target.provider] ?? catalogCost ?? config.routingPolicy?.unknownCostPenalty ?? 1;
  const latencyBiasMs = config.latencyBiasMs?.[target.provider] ?? 0;
  if (!Number.isFinite(costPenalty) || costPenalty < 0) {
    throw new GatewayError(
      `Gateway cost for ${target.provider}/${target.modelId} must be a finite non-negative number.`,
      false
    );
  }
  if (!Number.isFinite(latencyBiasMs) || latencyBiasMs < 0) {
    throw new GatewayError(
      `Gateway latency bias for ${target.provider} must be a finite non-negative number.`,
      false
    );
  }
  const latencyPenalty = latencyBiasMs / 100;

  if (mode === "speed") {
    return speedBoost + localBoost - latencyPenalty;
  }
  if (mode === "quality") {
    return qualityBoost + (intent === "reasoning" ? reasoningBoost : 0) - costPenalty;
  }
  return speedBoost + qualityBoost + localBoost + (intent === "reasoning" ? 1 : 0) - costPenalty - latencyPenalty;
};

const scoreTarget = (
  mode: GatewayRoutingMode,
  intent: GatewayTaskIntent,
  target: GatewayModelTarget,
  primary: GatewayModelTarget,
  config: GatewayConfig
) => {
  if (!config.scoreTarget) {
    return defaultScoreTarget(mode, intent, target, config);
  }

  const score = config.scoreTarget({
    mode,
    intent,
    target,
    isPrimary: sameTarget(target, primary),
    configuredCostPer1kTokens: config.providerCostsPer1kTokens?.[target.provider],
    catalogCostPer1kTokens: catalogRoutingRate(config.modelCatalog?.find(target.provider, target.modelId)),
    latencyBiasMs: config.latencyBiasMs?.[target.provider]
  });

  if (!Number.isFinite(score)) {
    throw new GatewayError("Gateway scoreTarget() must return a finite number.", false);
  }
  return score;
};

const getMaxFallbacks = (config: GatewayConfig) =>
  boundedInteger("Gateway maxFallbacks", config.maxFallbacks, DEFAULT_MAX_FALLBACKS, {
    min: 0,
    max: MAX_MAX_FALLBACKS
  });

const getObserverTimeoutMs = (config: GatewayConfig) => {
  const timeoutMs = config.observerTimeoutMs ?? DEFAULT_OBSERVER_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new GatewayError(
      "Gateway observerTimeoutMs must be a finite positive number.",
      false
    );
  }
  return timeoutMs;
};

const isRegisteredCustomProvider = (config: GatewayConfig, provider: string) =>
  isCustomProviderId(provider) && (
    (config.adapters != null && Object.prototype.hasOwnProperty.call(config.adapters, provider) && (config.adapters as Record<string, unknown>)[provider] != null) ||
    Object.values(config.deployments ?? {}).some(deployment => deployment?.provider === provider)
  );

const validateTarget = (providers: ReadonlySet<GatewayProviderId>, config: GatewayConfig, target: GatewayModelTarget, label: string) => {
  if (
    !target ||
    typeof target !== "object" ||
    typeof target.provider !== "string" ||
    !(providers.has(target.provider) || isRegisteredCustomProvider(config, target.provider))
  ) {
    throw new GatewayError(`${label} contains an unsupported provider.`, false);
  }
  if (
    typeof target.modelId !== "string" ||
    target.modelId.length === 0 ||
    target.modelId.length > MAX_MODEL_ID_CHARS ||
    /[\u0000-\u001f\u007f]/.test(target.modelId)
  ) {
    throw new GatewayError(
      `${label} modelId must contain 1-${MAX_MODEL_ID_CHARS} characters without control characters.`,
      false
    );
  }
};

const validateRouteRequest = (providers: ReadonlySet<GatewayProviderId>, config: GatewayConfig, request: RouteRequest) => {
  if (request.messages !== undefined) validateGatewayMessages(request.messages);
  if (config.budget && !request.budgetScope) throw new GatewayBudgetError();
  const fallbacks = request.fallbacks ?? [];
  for (const scope of [request.budgetScope, request.cacheScope, request.affinityKey]) {
    if (scope !== undefined && (typeof scope !== "string" || !scope.trim() || scope.length > 256)) throw new GatewayError("Invalid gateway scope.", false);
  }
  const maxFallbacks = getMaxFallbacks(config);
  if (fallbacks.length > maxFallbacks) {
    throw new GatewayError(
      `Gateway request contains ${fallbacks.length} fallback targets; the configured maximum is ${maxFallbacks}.`,
      false
    );
  }

  for (const target of [request.primary, ...fallbacks]) {
    if (target.deploymentId !== undefined && (typeof target.deploymentId !== "string" || !/^[a-zA-Z0-9_.-]{1,128}$/.test(target.deploymentId))) throw new GatewayError("Invalid deploymentId.", false);
  }
  validateTarget(providers, config, request.primary, "Gateway primary target");
  fallbacks.forEach((target, index) =>
    validateTarget(providers, config, target, `Gateway fallback target at index ${index}`)
  );

  if (
    request.maxCostPer1kTokens != null &&
    (!Number.isFinite(request.maxCostPer1kTokens) ||
      request.maxCostPer1kTokens < 0)
  ) {
    throw new GatewayError(
      "Gateway maxCostPer1kTokens must be a finite non-negative number.",
      false
    );
  }
};

const orderTargets = (
  mode: GatewayRoutingMode,
  intent: GatewayTaskIntent,
  primary: GatewayModelTarget,
  fallbacks: GatewayModelTarget[],
  config: GatewayConfig
) =>
  [primary, ...fallbacks]
    .filter(
      (target, index, list) =>
        list.findIndex((candidate) => sameTarget(candidate, target)) === index
    )
    .map((target, index) => ({
      target,
      index,
      score: scoreTarget(mode, intent, target, primary, config)
    }))
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map(({ target }) => target);

const supportsRequiredCapabilities = (
  model: LanguageModel,
  requiredCapabilities: RouteRequiredCapabilities | undefined
) => {
  if (!requiredCapabilities) {
    return true;
  }

  return Object.entries(requiredCapabilities).every(
    ([key, required]) => required !== true || model.capabilities[key as keyof typeof model.capabilities] === true
  );
};

const costBudgetSkipReason = (
  config: GatewayConfig,
  request: Pick<GatewayRequest, "maxCostPer1kTokens">,
  target: GatewayModelTarget
): string | undefined => {
  if (request.maxCostPer1kTokens == null) {
    return undefined;
  }

  const configuredCost = config.providerCostsPer1kTokens?.[target.provider];
  const catalogCost = config.costBudgetRate === "conservative"
    ? catalogRoutingRate(config.modelCatalog?.find(target.provider, target.modelId))
    : config.modelCatalog?.find(target.provider, target.modelId)?.costPer1kTokens;
  const effectiveCost = configuredCost ?? catalogCost;

  if (effectiveCost == null) {
    return config.unknownCostPolicy === "allow"
      ? undefined
      : "Skipped because model cost is unknown under the configured budget.";
  }
  if (!Number.isFinite(effectiveCost) || effectiveCost < 0) {
    throw new GatewayError(
      `Gateway cost for ${target.provider}/${target.modelId} must be a finite non-negative number.`,
      false
    );
  }

  return effectiveCost <= request.maxCostPer1kTokens
    ? undefined
    : "Skipped because provider cost exceeds the configured budget.";
};

const runBoundedObserver = (
  config: GatewayConfig,
  parentSignal: AbortSignal | undefined,
  observer: (signal: AbortSignal) => void | Promise<void>
) => {
  const controller = new AbortController();
  let releaseBoundary: (() => void) | undefined;
  const boundary = new Promise<void>((resolve) => {
    releaseBoundary = resolve;
  });
  const onParentAbort = () => {
    controller.abort(
      parentSignal ? abortReason(parentSignal) : new DOMException("Gateway request aborted.", "AbortError")
    );
    releaseBoundary?.();
  };
  if (parentSignal?.aborted) {
    onParentAbort();
  } else {
    parentSignal?.addEventListener("abort", onParentAbort, { once: true });
  }

  const timeoutMs = getObserverTimeoutMs(config);
  const timer = setTimeout(() => {
    controller.abort(
      new GatewayError(`Gateway observer timed out after ${timeoutMs}ms.`, false)
    );
    releaseBoundary?.();
  }, timeoutMs);

  const cleanup = () => {
    clearTimeout(timer);
    parentSignal?.removeEventListener("abort", onParentAbort);
  };

  let observerResult: void | Promise<void>;
  try {
    observerResult = observer(controller.signal);
  } catch {
    cleanup();
    return;
  }
  const completion = Promise.resolve(observerResult).catch(() => undefined);
  return Promise.race([completion, boundary]).finally(cleanup);
};

const notifyAttempt = async (
  config: GatewayConfig,
  attempt: GatewayAttempt,
  parentSignal?: AbortSignal
) => {
  if (!config.onAttempt) {
    return;
  }
  const completion = runBoundedObserver(config, parentSignal, (abortSignal) =>
    config.onAttempt?.({
      ...attempt,
      retry: attempt.retry ?? 0,
      targetRank: attempt.targetRank ?? 0,
      abortSignal
    })
  );
  if (config.observerMode === "await" || config.observerMode === "background") await completion;
};

const buildRequiredCapabilities = (
  request: Pick<GatewayRequest, "requiredCapabilities" | "tools" | "toolChoice" | "reasoning"> & {
    messages?: GatewayRequest["messages"];
  },
  extra: NonNullable<GatewayRequest["requiredCapabilities"]> = {}
): RouteRequiredCapabilities => ({
  ...(request.requiredCapabilities ?? {}),
  ...(request.tools || requestHasToolHistory(request) ? { tools: true } : {}),
  ...(request.toolChoice ? { toolChoice: true } : {}),
  ...(request.reasoning ? { reasoning: true } : {}),
  ...(requestHasImages(request) ? { vision: true } : {}),
  ...extra
});

export const createRouter = (config: GatewayConfig, providers: ReadonlySet<GatewayProviderId>) => {
  validateRoutingPolicy(config);
  if (config.costBudgetRate !== undefined && !["legacy", "conservative"].includes(config.costBudgetRate)) throw new GatewayError("Invalid costBudgetRate.", false);
  if (config.observerMode !== undefined && !["legacy", "await", "background"].includes(config.observerMode)) throw new GatewayError("Invalid observer mode.", false);
  const observerCapacity = config.observerQueueCapacity ?? 256;
  if (!Number.isSafeInteger(observerCapacity) || observerCapacity < 1 || observerCapacity > 10000) throw new GatewayError("Invalid observer queue capacity.", false);
  const affinityTtl = config.affinity?.ttlMs ?? 300000, affinityCapacity = config.affinity?.maxEntries ?? 1000, affinityLoss = config.affinity?.maxScoreLoss ?? 0;
  if (config.affinity && (!config.adaptiveRouting || !Number.isSafeInteger(affinityTtl) || affinityTtl < 1 || affinityTtl > 86400000 || !Number.isSafeInteger(affinityCapacity) || affinityCapacity < 1 || affinityCapacity > 100000 || !Number.isFinite(affinityLoss) || affinityLoss < 0)) throw new GatewayError("Affinity requires adaptive routing and valid bounded limits.", false);
  const affinities = new Map<string, { target: string; expires: number }>();
  let routingOperations = 0, explorationCursor = 0;
  const pendingObservers = new Set<Promise<void>>();
  let droppedObservers = 0, observerTail = Promise.resolve();
  const backgroundObserver = (action: () => Promise<void>) => {
    if (pendingObservers.size >= observerCapacity) { droppedObservers++; return; }
    const task = observerTail.then(action).catch(() => undefined);
    observerTail = task; pendingObservers.add(task);
    void task.finally(() => pendingObservers.delete(task));
  };

  if (config.adaptiveRouting) {
    validateAdaptivePolicy(config.adaptiveRouting);
    if (config.scoreTarget) throw new GatewayError("Choose adaptiveRouting or scoreTarget, not both.", false);
  }
  if (config.costAccounting && !config.modelCatalog) throw new GatewayError("costAccounting requires a modelCatalog snapshot.", false);
  if (config.costAccounting?.unknownCostPolicy !== undefined && !["allow", "reject"].includes(config.costAccounting.unknownCostPolicy)) throw new GatewayError("Invalid detailed unknownCostPolicy.", false);
  if (config.costAccounting?.cacheAssumption !== undefined && !["reported", "none"].includes(config.costAccounting.cacheAssumption)) throw new GatewayError("Invalid cacheAssumption.", false);
  const select = (request: RouteRequest, options: RouteOptions = {}): RouteContext => {
    validateRouteRequest(providers, config, request);
    const mode = request.routingMode ?? "balanced";
    const intent = request.taskIntent ?? options.defaultIntent ?? "chat";
    const messagesJson = config.costAccounting ? JSON.stringify(request.messages ?? []) : undefined;
    const costInputTokens = messagesJson === undefined ? undefined : estimateTokens(
      [request.systemPrompt, request.system, request.instructions, request.prompt, messagesJson].filter(Boolean).join("\n")
    );
    const inputText = options.measureInputText && request.messages
      ? getInputText({ systemPrompt: request.systemPrompt, messages: request.messages })
      : undefined;
    // Capture identity once for pricing, authorization, dispatch and attempt reporting.
    const primary = Object.freeze({ ...request.primary });
    const fallbacks = (request.fallbacks ?? []).map(target => Object.freeze({ ...target }));
    const orderedTargets = config.adaptiveRouting
      ? [primary, ...fallbacks].filter((target, index, all) => all.findIndex(x => sameTarget(x, target)) === index)
      : orderTargets(mode, intent, primary, fallbacks, config);
    const routeDecision = createRouteDecision(mode, intent, orderedTargets);
    const affinityId = config.affinity && request.affinityKey && request.cacheScope
      ? JSON.stringify([request.budgetScope ?? null, request.cacheScope, request.affinityKey]) : undefined;
    if (config.costAccounting) {
      routeDecision.estimatedCosts = orderedTargets.map(target => calculateModelCost({
        catalog: config.modelCatalog!, ...target,
        usage: {
          inputTokens: costInputTokens!,
          outputTokens: config.costAccounting!.expectedOutputTokens ?? request.maxTokens
        },
        cacheAssumption: "none", estimated: true
      }));
    }
    const attempts: GatewayAttempt[] = [];
    const candidates: RouteCandidate[] = [];
    let notificationChain = Promise.resolve();

    const queueAttempt = (attempt: GatewayAttempt) => {
      attempt = { ...attempt, ...(attempt.errorMessage !== undefined
        ? { errorMessage: redactSensitiveErrorMessage(attempt.errorMessage) } : {}) };
      attempts.push(attempt);
      if (config.observerMode === "background") backgroundObserver(() => notifyAttempt(config, attempt));
      else notificationChain = notificationChain.then(() => notifyAttempt(config, attempt, request.abortSignal));
    };

    const requiredCapabilities = buildRequiredCapabilities(
      request,
      options.extraRequiredCapabilities ?? {}
    );

    for (const [targetRank, target] of orderedTargets.entries()) {
      if (["model", "modelId"].some(key =>
        request.providerOptions?.[key] !== undefined && request.providerOptions[key] !== target.modelId
      )) {
        queueAttempt(createAttempt(target, false, 0, targetRank, {
          reasonCode: "operation-skip",
          errorMessage: "Choose the model through the gateway target. Provider options cannot override the target model."
        }));
        continue;
      }
      const deployment = target.deploymentId === undefined ? undefined : config.deployments?.[target.deploymentId];
      const lifecycle = config.modelCatalog?.find(target.provider, target.modelId)?.lifecycle;
      const retired = lifecycle?.retiredAt !== undefined && Date.parse(lifecycle.retiredAt) <= Date.now();
      const deprecated = lifecycle?.deprecatedAt !== undefined && Date.parse(lifecycle.deprecatedAt) <= Date.now();
      if (retired || deprecated) {
        const override = retired && deployment?.provider === target.provider && deployment.allowRetiredModels === true;
        (routeDecision.lifecycle ??= []).push({
          target: { ...target }, status: retired ? override ? "retired-override" : "retired" : "deprecated",
          effectiveAt: retired ? lifecycle!.retiredAt! : lifecycle!.deprecatedAt!, source: lifecycle!.source
        });
        if (retired && !override) {
          queueAttempt(createAttempt(target, false, 0, targetRank, {
            reasonCode: "model-lifecycle", errorMessage: "Skipped because the catalog model is retired."
          }));
          continue;
        }
      }
      const adapter = target.deploymentId === undefined ? config.adapters[target.provider]
        : deployment?.provider === target.provider ? deployment.adapter : undefined;
      if (!adapter) {
        queueAttempt(
          createAttempt(target, false, 0, targetRank, {
            reasonCode: "operation-skip",
            errorMessage: `Skipped because no adapter is registered for provider "${target.provider}".`
          })
        );
        continue;
      }

      let model: LanguageModel;
      try {
        model = modelForCall(adapter.languageModel(target.modelId), request.providerOptions);
      } catch (error) {
        queueAttempt(
          createAttempt(target, false, 0, targetRank, {
            reasonCode: "operation-skip",
            errorMessage: !requestHasToolHistory(request) && error instanceof Error ? error.message : "Provider model construction failed."
          })
        );
        continue;
      }

      if (!supportsRequiredCapabilities(model, requiredCapabilities) || !supportsReasoning(model, request.reasoning)) {
        queueAttempt(
          createAttempt(target, false, 0, targetRank, {
            reasonCode: "model-capabilities",
            errorMessage: "Skipped because model capabilities do not satisfy the request."
          })
        );
        continue;
      }

      const historyReason = historySkipReason(model, requestHasToolHistory(request));
      if (historyReason) {
        queueAttempt(createAttempt(target, false, 0, targetRank, {
          reasonCode: "model-capabilities",
          errorMessage: historyReason
        }));
        continue;
      }

      const budgetReason = costBudgetSkipReason(config, request, target);
      if (budgetReason) {
        queueAttempt(
          createAttempt(target, false, 0, targetRank, {
            reasonCode: "cost-budget",
            errorMessage: budgetReason
          })
        );
        continue;
      }

      if (config.costAccounting?.unknownCostPolicy === "reject" && routeDecision.estimatedCosts?.[targetRank]?.status === "unknown") {
        queueAttempt(createAttempt(target, false, 0, targetRank, { reasonCode: "cost-budget", errorMessage: "Skipped because detailed request cost is unknown." }));
        continue;
      }

      const skip = options.getSkipReason?.(model, target);
      if (skip) {
        queueAttempt(
          createAttempt(target, false, 0, targetRank, {
            reasonCode: skip.reasonCode,
            errorMessage: skip.message
          })
        );
        continue;
      }

      candidates.push({ target, targetRank, model });
    }

    if (config.adaptiveRouting) {
      const policy = config.adaptiveRouting;
      const evaluated = orderedTargets.map((target, index) => {
        const candidate = candidates.find(x => x.target === target);
        let snapshot;
        try { snapshot = config.metrics?.snapshot(target); } catch { /* Treat unavailable metrics as cold start. */ }
        const evaluation = scoreAdaptiveTarget(policy, target, intent, snapshot, routeDecision.estimatedCosts?.[index]);
        if (!candidate) evaluation.exclusions.push(...attempts.filter(x => sameTarget(x, target)).map(x => x.reasonCode ?? "operation-skip"));
        if (config.circuitBreaker && !config.circuitBreaker.canAttempt(target)) evaluation.exclusions.push("circuit-open");
        if (evaluation.exclusions.length && candidate) queueAttempt(createAttempt(target, false, 0, index, { reasonCode: evaluation.exclusions.includes("circuit-open") ? "circuit-open" : "operation-skip", errorMessage: `Adaptive exclusion: ${evaluation.exclusions.join(", ")}.` }));
        return evaluation;
      });
      routeDecision.reasonCode = "routing-adaptive";
      routeDecision.adaptive = { policyVersion: policy.version, candidates: evaluated };
      const byTarget = new Map(evaluated.map(value => [targetKey(value.target), value]));
      const eligible = candidates.filter(candidate => !byTarget.get(targetKey(candidate.target))!.exclusions.length);
      eligible.sort((left, right) => byTarget.get(targetKey(right.target))!.score! - byTarget.get(targetKey(left.target))!.score! || left.targetRank - right.targetRank);
      const every = policy.explorationEvery;
      if (every && ++routingOperations % every === 0) {
        const cold = eligible.filter(candidate => byTarget.get(targetKey(candidate.target))!.missingSignals.includes("health"));
        if (cold.length) {
          const probe = cold[explorationCursor++ % cold.length]!;
          eligible.splice(eligible.indexOf(probe), 1); eligible.unshift(probe);
          routeDecision.adaptive.exploration = true;
        }
      }
      const sticky = affinityId ? affinities.get(affinityId) : undefined;
      if (sticky && sticky.expires <= Date.now()) affinities.delete(affinityId!);
      if (sticky && sticky.expires > Date.now() && !routeDecision.adaptive.exploration && eligible.length) {
        const index = eligible.findIndex(candidate => targetKey(candidate.target) === sticky.target);
        if (index > 0 && byTarget.get(targetKey(eligible[0]!.target))!.score! - byTarget.get(sticky.target)!.score! <= affinityLoss) {
          eligible.unshift(eligible.splice(index, 1)[0]!); routeDecision.adaptive.affinity = true;
        }
      }
      candidates.splice(0, candidates.length, ...eligible);
      candidates.forEach((candidate, index) => { candidate.targetRank = index; });
      routeDecision.orderedTargets = candidates.map(x => x.target);
      routeDecision.reason = `Ordered by adaptive policy ${policy.version}; ties preserve request order.`;
    }

    if (!candidates.length) {
      if (attempts.at(-1)?.reasonCode === "circuit-open") throw new GatewayCircuitOpenError();
      throw new GatewayError(
        attempts.at(-1)?.errorMessage ?? "No gateway target satisfied the request.",
        false
      );
    }

    const context: RouteContext = {
      budgetScope: request.budgetScope,
      cacheScope: bypassesCache(request) ? undefined : request.cacheScope,
      preparedSteps: request.prepareStep !== undefined,
      inputText,
      toolHistory: requestHasToolHistory(request),
      attempts,
      candidates,
      routeDecision,
      startedAt: Date.now(),
      flushAttempts: () => notificationChain,
      recordAttempt: async (attempt) => {
        if (affinityId && attempt.ok && attempt.reasonCode === "provider-success") {
          affinities.delete(affinityId);
          if (affinities.size >= affinityCapacity) affinities.delete(affinities.keys().next().value!);
          affinities.set(affinityId, { target: targetKey(attempt), expires: Date.now() + affinityTtl });
        }
        if (config.costAccounting && ["provider-success", "provider-error", "request-aborted"].includes(attempt.reasonCode ?? "")) {
          const costInput = { catalog: config.modelCatalog!, provider: attempt.provider, modelId: attempt.modelId };
          try {
            attempt = { ...attempt, cost: calculateModelCost({ ...costInput, usage: attempt.cacheHit ? { inputTokens: 0, outputTokens: 0, totalTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 } : attempt.usage, cacheAssumption: config.costAccounting.cacheAssumption, reasoningAccounting: config.costAccounting.reasoningAccounting?.[attempt.provider] }) };
          } catch {
            // Accounting cannot turn a successful model invocation into a retry.
            const cost = calculateModelCost(costInput);
            cost.unknownReasons.push("invalid-reported-usage");
            attempt = { ...attempt, cost };
          }
        }
        queueAttempt(attempt);
        await notificationChain;
      },
      lock: async (candidate) => {
        const previous = context.winner;
        context.winner = candidate;
        if (previous && sameTarget(previous.target, candidate.target)) return;
        if (options.onWinner) {
          runBoundedObserver(config, request.abortSignal, (abortSignal) =>
            options.onWinner?.(candidate, [...attempts], abortSignal)
          );
        }
      }
    };

    return context;
  };

  return {
    select,
    flushObservers: async () => { await Promise.all([...pendingObservers]); },
    diagnostics: () => ({ pendingObservers: pendingObservers.size, droppedObservers, affinityEntries: affinities.size })
  };
};
