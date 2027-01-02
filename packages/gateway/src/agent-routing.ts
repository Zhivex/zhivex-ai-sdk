import { ConflictError, type AgentRunOutput, type LanguageModel } from "@zhivex-ai/core/generation";
import { gatewayMessagesToModelMessages } from "./compat.js";
import { validateGatewayMessages } from "./history.js";
import { guardPrepareStep, historyAbortSignal, resolveStreamBuffer, type CreateRoute, type RouteContext } from "./route.js";
import {
  GatewayError, type GatewayAgentRequest, type GatewayAgentResponse, type GatewayAgentStreamResult,
  type GatewayConfig, type GatewayModelTarget, type GatewayRequest
} from "./types.js";

const deferIterable = <T>(open: () => Promise<AsyncIterable<T>>): AsyncIterable<T> => ({
  [Symbol.asyncIterator](): AsyncIterator<T> {
    let opened: Promise<AsyncIterator<T>> | undefined;
    // Catch immediately: await still rethrows, but abandoning the iterator cannot.
    const iterator = () => {
      if (opened) return opened;
      const pendingIterator = open().then((source) => source[Symbol.asyncIterator]());
      void pendingIterator.catch(() => undefined);
      opened = pendingIterator;
      return pendingIterator;
    };
    return {
      async next() {
        return (await iterator()).next();
      },
      async return(value) {
        const current = await iterator();
        return current.return ? current.return(value) : { done: true, value: undefined };
      },
      async throw(error) {
        const current = await iterator();
        if (current.throw) return current.throw(error);
        throw error;
      }
    };
  }
});

const agentTierRank = (tier: "tier-a" | "tier-b" | "tier-c" | undefined) =>
  tier === "tier-a" ? 3 : tier === "tier-b" ? 2 : tier === "tier-c" ? 1 : 0;

const supportsRequiredAgentCapabilities = (
  model: LanguageModel,
  requiredAgentCapabilities: GatewayAgentRequest["requiredAgentCapabilities"]
) => {
  if (!requiredAgentCapabilities) {
    return true;
  }

  const capabilities = model.capabilities.agentCapabilities;
  if (!capabilities) {
    return false;
  }

  return Object.entries(requiredAgentCapabilities).every(([key, value]) => {
    if (value == null) {
      return true;
    }

    if (key === "supportTier") {
      return agentTierRank(capabilities.supportTier) >= agentTierRank(value as typeof capabilities.supportTier);
    }

    return value !== true || capabilities[key as keyof typeof capabilities] === true;
  });
};

const prepareAgentHistoryRequest = (request: GatewayAgentRequest): GatewayAgentRequest => {
  if (request.prompt !== undefined && request.messages !== undefined) throw new GatewayError("Pass prompt or messages, not both.", false);
  if (!request.messages?.some(message => "parts" in message)) return request;
  validateGatewayMessages(request.messages);
  if (request.state || request.runId || request.handoff || request.approvals || request.idempotencyKey) {
    throw new GatewayError("Import canonical agent history as a fresh run; resume durable state using state or runId without messages or an import idempotency key.", false);
  }
  return { ...request, metadata: { ...request.metadata, gatewayPortableHistory: true }, abortSignal: historyAbortSignal(request.abortSignal) };
};

// Keep the v1 wire shape and fallback order. Previously stored objects may use any key order.
const bindingTarget = ({ provider, modelId, deploymentId, region, endpoint }: GatewayModelTarget) =>
  ({ provider, modelId, deploymentId, region, endpoint });

const matchesBinding = (stored: unknown, expected: string): boolean => {
  if (stored === expected) return true;
  if (typeof stored !== "string") return false;
  try {
    const record = JSON.parse(stored);
    if (!Array.isArray(record) || record.length !== 6 || record[0] !== 1 || !Array.isArray(record[3])) return false;
    record[2] = bindingTarget(record[2]);
    record[3] = record[3].map(bindingTarget);
    return JSON.stringify(record) === expected;
  } catch {
    return false;
  }
};

const agentHistoryStore = (store: GatewayAgentRequest["store"], context: RouteContext, binding?: string): GatewayAgentRequest["store"] => store ? new Proxy(store, {
  get(target, key) {
    const value = Reflect.get(target, key);
    if (key === "load") return async (...args: Parameters<typeof target.load>) => {
      const state = await target.load(...args);
      if (state && binding !== undefined && !matchesBinding(state.metadata?.gatewayAgentRouteBinding, binding)) throw new ConflictError("Agent state belongs to a different gateway route binding.");
      if (state?.metadata?.gatewayPortableHistory === true) context.toolHistory = true;
      return state;
    };
    if (key === "claimIdempotencyKey" && target.claimIdempotencyKey) return async (...args: Parameters<NonNullable<typeof target.claimIdempotencyKey>>) => {
      const claim = await target.claimIdempotencyKey!(...args);
      if (binding !== undefined && !matchesBinding(claim.state.metadata?.gatewayAgentRouteBinding, binding)) throw new ConflictError("Agent idempotency key belongs to a different gateway route binding.");
      if (claim.state.metadata?.gatewayPortableHistory === true) context.toolHistory = true;
      return claim;
    };
    return typeof value === "function" ? value.bind(target) : value;
  }
}) : undefined;

const createAgentMessages = (request: GatewayAgentRequest) =>
  request.messages ? gatewayMessagesToModelMessages(request.messages, undefined) : undefined;

const createAgentRunInput = (request: GatewayAgentRequest, route: RouteContext, streamBuffer?: GatewayAgentRequest["streamBuffer"]) => {
  const source =
    request.prompt !== undefined
      ? { prompt: request.prompt }
      : request.messages
        ? { messages: createAgentMessages(request) }
        : {};

  return {
    ...source,
    runId: request.runId,
    scope: request.scope,
    idempotencyKey: request.idempotencyKey,
    parentRunId: request.parentRunId,
    system: request.system,
    state: request.state,
    approvals: request.approvals,
    handoff: request.handoff,
    tools: request.tools,
    toolChoice: request.toolChoice,
    toolExecution: request.toolExecution,
    toolApprovalPolicy: request.toolApprovalPolicy,
    maxSteps: request.maxSteps,
    stopWhen: request.stopWhen,
    prepareStep: guardPrepareStep(request.prepareStep, route),
    redaction: request.redaction,
    streamBuffer,
    temperature: request.temperature,
    topP: request.topP,
    maxTokens: request.maxTokens,
    reasoning: request.reasoning,
    providerOptions: request.providerOptions,
    policy: request.policy,
    metadata: request.metadata,
    context: request.context,
    compaction: request.compaction,
    executionEnvironment: request.executionEnvironment,
    abortSignal: request.abortSignal
  };
};

const enrichAgentResult = (
  { winner, attempts, routeDecision, startedAt, candidates }: RouteContext,
  result: AgentRunOutput
): GatewayAgentResponse => {
  // A terminal resume has no new winner. Prefer the persisted route when it is still configured.
  const target = winner?.target ?? routeDecision.orderedTargets.find(item =>
    item.provider === result.state.provider && item.modelId === result.state.modelId
  ) ?? candidates[0]!.target;
  return {
    ...result,
    providerUsed: target.provider,
    modelUsed: target.modelId,
    latencyMs: Date.now() - startedAt,
    attempts: [...attempts],
    routeDecision,
    state: { ...result.state, routeDecision }
  };
};

const gatewayAgentDefinition = (request: GatewayAgentRequest, route: { model: LanguageModel; context: RouteContext }) => ({
  ...request.agent,
  id: request.agentId,
  model: route.model,
  instructions: request.instructions,
  tools: request.tools,
  maxSteps: request.maxSteps,
  temperature: request.temperature,
  maxTokens: request.maxTokens,
  reasoning: request.reasoning,
  toolExecution: request.toolExecution,
  toolApprovalPolicy: request.toolApprovalPolicy,
  providerOptions: request.providerOptions,
  policy: request.policy,
  metadata: request.metadata,
  store: agentHistoryStore(request.store, route.context, request.agent ? request.metadata?.gatewayAgentRouteBinding as string : undefined),
  memory: request.memory,
  onTelemetryEvent: request.onTelemetryEvent,
  hookFailurePolicy: request.hookFailurePolicy
});

export const createAgentOperations = (
  config: GatewayConfig,
  createStandardRoute: CreateRoute,
  loadGatewayAgents: () => Promise<typeof import("./agents.js")>
) => {
  const configuredAgentRequest = (request: GatewayAgentRequest): GatewayAgentRequest => {
    const definition = request.agent;
    if (!definition) return request;
    const defaults = {
      agentId: definition.id, instructions: definition.instructions, tools: Array.isArray(definition.tools) ? Object.fromEntries(definition.tools.map(tool => [tool.name, tool])) : definition.tools,
      maxSteps: definition.maxSteps, temperature: definition.temperature, maxTokens: definition.maxTokens,
      reasoning: definition.reasoning, toolExecution: definition.toolExecution, toolApprovalPolicy: definition.toolApprovalPolicy,
      providerOptions: definition.providerOptions, store: definition.store, memory: definition.memory,
      onTelemetryEvent: definition.onTelemetryEvent, hookFailurePolicy: definition.hookFailurePolicy,
      compaction: definition.compaction, executionEnvironment: definition.executionEnvironment
    };
    const merged = { ...defaults, ...Object.fromEntries(Object.entries(request).filter(([, value]) => value !== undefined)),
      policy: { ...definition.policy, ...request.policy }, metadata: { ...definition.metadata, ...request.metadata }
    } as GatewayAgentRequest;
    const binding = JSON.stringify([
      1, merged.agentId ?? null, bindingTarget(request.primary), (request.fallbacks ?? []).map(bindingTarget),
      config.adaptiveRouting?.version ?? "legacy", definition.harness?.fingerprint ?? null
    ]);
    merged.metadata = { ...merged.metadata, gatewayAgentRouteBinding: binding };
    if (request.state && !matchesBinding(request.state.metadata?.gatewayAgentRouteBinding, binding)) throw new ConflictError("Agent state belongs to a different gateway route binding.");
    return merged;
  };

  const prepare = (input: GatewayAgentRequest, streaming: boolean) => {
    if ((input as GatewayRequest).output !== undefined) {
      throw new GatewayError('Agent requests do not accept "output". Set outputSchema on the configured agent.', false);
    }
    const request = prepareAgentHistoryRequest(configuredAgentRequest(input));
    if (request.providerOptions) request.providerOptions = { ...request.providerOptions };
    // Route selection sees inherited redaction so it can bypass the cache.
    const routeRequest = request.redaction === undefined && request.agent?.redaction !== undefined
      ? { ...request, redaction: request.agent.redaction } : request;
    const route = createStandardRoute(routeRequest, {
      defaultIntent: "tool-heavy",
      extraRequiredCapabilities: streaming ? { streaming: true } : undefined,
      getSkipReason: (model) =>
        supportsRequiredAgentCapabilities(model, request.requiredAgentCapabilities)
          ? undefined
          : {
              reasonCode: "agent-capabilities",
              message: "Skipped because agent capabilities do not satisfy the request."
            },
      onWinner: async (candidate, attempts, abortSignal) => {
        await config.onAgentRoute?.({
          provider: candidate.target.provider,
          modelId: candidate.target.modelId,
          routeDecision: route.context.routeDecision,
          attempts,
          targetRank: candidate.targetRank,
          abortSignal
        });
      }
    });
    if (request.state?.metadata?.gatewayPortableHistory === true) route.context.toolHistory = true;
    return { request, route };
  };

  return {
    async runAgent(input: GatewayAgentRequest): Promise<GatewayAgentResponse> {
      const { request, route } = prepare(input, false);
      const { createAgent, runAgent: runCoreAgent } = await loadGatewayAgents();
      const agent = createAgent(gatewayAgentDefinition(request, route));
      const result = await runCoreAgent(agent, createAgentRunInput(request, route.context));

      return enrichAgentResult(route.context, result);
    },

    streamAgent(input: GatewayAgentRequest): GatewayAgentStreamResult {
      const { request, route } = prepare(input, true);
      const pending = loadGatewayAgents().then(({ createAgent, streamAgent: streamCoreAgent }) => {
        const agent = createAgent(gatewayAgentDefinition(request, route));
        return streamCoreAgent(agent, createAgentRunInput(request, route.context,
          resolveStreamBuffer(config.streamBuffer, request.agent?.streamBuffer, request.streamBuffer)));
      });
      void pending.catch(() => undefined);

      return {
        eventStream: deferIterable(() => pending.then((result) => result.eventStream)),
        textStream: deferIterable(() => pending.then((result) => result.textStream)),
        collect: async () => {
          const result = await (await pending).collect();
          return enrichAgentResult(route.context, result);
        }
      };
    }
  };
};
