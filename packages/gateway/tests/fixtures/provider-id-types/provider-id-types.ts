import { expectTypeOf, vi } from "vitest";
import { z } from "zod";
import type { ProviderAdapter } from "@zhivex-ai/core";
import {
  createGateway, createGatewayAdmissionController, createGatewayCircuitBreaker, createGatewayMetrics, createGatewayRoutingPolicy,
  type GatewayAdaptiveRoutingPolicy, type GatewayAgentResponse, type GatewayAttempt, type GatewayConfig, type GatewayModelTarget, type GatewayProviderId,
  type GatewayMetricsStore, type GatewayRequest, type GatewayResponse
} from "../../../src/index.js";

type Closed = "openai" | "xai" | "meta" | "anthropic" | "gemini" | "vertex" | "qwen" | "kimi"
  | "deepseek" | "minimax" | "zai" | "bedrock" | "ollama" | "azure-openai" | "openrouter";

declare const adapter: ProviderAdapter;
declare const labels: Record<Closed, string>;
const messages = [{ role: "user" as const, content: "hello" }];
const schema = z.object({ ok: z.boolean() });

const exhaustive = (provider: GatewayProviderId): number => {
  switch (provider) {
    case "openai": case "xai": case "meta": case "anthropic": case "gemini":
    case "vertex": case "qwen": case "kimi": case "deepseek": case "minimax":
    case "zai": case "bedrock": case "ollama": case "azure-openai": case "openrouter":
      return 1;
    default: {
      const unreachable: never = provider;
      return unreachable;
    }
  }
};

expectTypeOf<GatewayProviderId>().toEqualTypeOf<Closed>();
expectTypeOf<GatewayResponse["providerUsed"]>().toEqualTypeOf<Closed>();
expectTypeOf<GatewayAgentResponse["providerUsed"]>().toEqualTypeOf<Closed>();
expectTypeOf<GatewayAttempt["provider"]>().toEqualTypeOf<Closed>();
expectTypeOf<GatewayModelTarget["provider"]>().toEqualTypeOf<Closed>();
expectTypeOf<Parameters<typeof createGateway>[0]>().toEqualTypeOf<GatewayConfig>();
expectTypeOf<ReturnType<typeof createGatewayMetrics>>().toEqualTypeOf<GatewayMetricsStore>();
expectTypeOf<ReturnType<typeof createGatewayRoutingPolicy>>().toEqualTypeOf<GatewayAdaptiveRoutingPolicy>();
expectTypeOf<Parameters<ReturnType<typeof createGatewayCircuitBreaker>["snapshot"]>[0]["provider"]>().toEqualTypeOf<Closed>();
expectTypeOf<Parameters<ReturnType<typeof createGatewayAdmissionController>["acquire"]>[0]["target"]["provider"]>().toEqualTypeOf<Closed>();
expectTypeOf<Awaited<ReturnType<ReturnType<typeof createGateway>["generate"]>>["providerUsed"]>().toEqualTypeOf<Closed>();

export async function existingConsumer() {
  const observe = (attempt: GatewayAttempt) => labels[attempt.provider];
  const config: GatewayConfig = { adapters: { openai: adapter }, onAttempt: (attempt) => { observe(attempt); } };
  createGateway(config);
  expectTypeOf(createGatewayMetrics()).toEqualTypeOf<GatewayMetricsStore>();
  expectTypeOf(createGatewayRoutingPolicy("quality")).toEqualTypeOf<GatewayAdaptiveRoutingPolicy>();
  expectTypeOf(createGatewayCircuitBreaker().snapshot).parameter(0).toEqualTypeOf<GatewayModelTarget>();
  expectTypeOf(createGatewayAdmissionController({ maxConcurrent: 1 }).acquire).parameter(0).toHaveProperty("target").toEqualTypeOf<GatewayModelTarget>();
  const mocked: typeof createGateway = vi.fn(createGateway);
  expectTypeOf(mocked(config)).toEqualTypeOf<ReturnType<typeof createGateway>>();
  const gateway = createGateway({
    adapters: { openai: adapter },
    metrics: createGatewayMetrics(),
    circuitBreaker: createGatewayCircuitBreaker({ onStateChange: ({ target }) => { exhaustive(target.provider); } }),
    admission: createGatewayAdmissionController({ maxConcurrent: 1 }),
    adaptiveRouting: createGatewayRoutingPolicy("interactive"),
    onAttempt: (attempt) => { exhaustive(attempt.provider); },
    onAgentRoute: ({ provider }) => { exhaustive(provider); }
  });
  const primary = { provider: "openai" as const, modelId: "m" };
  const request: GatewayRequest = { primary, messages };
  const result = await gateway.generate(request);
  expectTypeOf(result.providerUsed).toEqualTypeOf<Closed>();
  const used: Closed = result.providerUsed;
  const results = await Promise.all([
    gateway.streamText(request).collect(),
    gateway.generateObject({ ...request, schema }),
    gateway.streamObject({ ...request, schema }).collect(),
    gateway.runAgent({ primary, prompt: "hi" }),
    gateway.streamAgent({ primary, prompt: "hi" }).collect()
  ]);
  for (const item of results) {
    const provider: Closed = item.providerUsed;
    exhaustive(provider);
    exhaustive(item.routeDecision.orderedTargets[0]!.provider);
  }
  const object = await gateway.generateObject({ ...request, schema });
  expectTypeOf(object.object).toEqualTypeOf<{ ok: boolean }>();

  // @ts-expect-error Custom IDs require an explicit type argument.
  createGateway({ adapters: { acme: adapter } });
  // @ts-expect-error Custom IDs require an explicit type argument.
  void gateway.generate({ primary: { provider: "acme", modelId: "m" }, messages });
  return used;
}

export async function optInConsumer() {
  type Provider = GatewayProviderId | "acme";
  const primary: GatewayModelTarget<Provider> = { provider: "acme", modelId: "m" };
  const metrics = createGatewayMetrics<Provider>();
  const gateway = createGateway<Provider>({
    adapters: { openai: adapter, acme: adapter },
    deployments: { eu: { provider: "acme", adapter } },
    providerCostsPer1kTokens: { acme: 0.01 },
    metrics,
    circuitBreaker: createGatewayCircuitBreaker<Provider>(),
    admission: createGatewayAdmissionController<Provider>({ maxConcurrent: 1 }),
    adaptiveRouting: createGatewayRoutingPolicy<Provider>("interactive", {
      qualityProfiles: [{ target: primary, intent: "chat", score: 1, version: "1" }]
    }),
    onAttempt: (attempt) => { expectTypeOf(attempt.provider).toEqualTypeOf<Provider>(); }
  });
  const request: GatewayRequest<Provider> = { primary, messages };
  const result: GatewayResponse<Provider> = await gateway.generate(request);
  expectTypeOf(result.providerUsed).toEqualTypeOf<Provider>();
  expectTypeOf((await gateway.generateObject({ ...request, schema })).providerUsed).toEqualTypeOf<Provider>();
  expectTypeOf((await gateway.runAgent({ primary, prompt: "hi" })).providerUsed).toEqualTypeOf<Provider>();
  expectTypeOf((await gateway.streamText(request).collect()).providerUsed).toEqualTypeOf<Provider>();
  expectTypeOf((await gateway.streamObject({ ...request, schema }).collect()).providerUsed).toEqualTypeOf<Provider>();
  expectTypeOf((await gateway.streamAgent({ primary, prompt: "hi" }).collect()).providerUsed).toEqualTypeOf<Provider>();
  metrics.snapshot(primary);
  // @ts-expect-error Only declared custom IDs are accepted.
  void gateway.generate({ primary: { provider: "other", modelId: "m" }, messages });

  const open = createGateway<GatewayProviderId | (string & {})>({ adapters: { anything: adapter } });
  return open.generate({ primary: { provider: "anything", modelId: "m" }, messages });
}
