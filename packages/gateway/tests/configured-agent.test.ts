import { expect, it, vi } from "vitest";
import { z } from "zod";
import { createAgent, createInMemoryAgentRunStore, tool, ConflictError } from "@zhivex-ai/core";
import { createMockLanguageModel } from "../../core/src/testing.js";
import { createGateway } from "../src/index.js";
const primary = { provider: "gemini" as const, modelId: "fixture" };
it("preserves configured context, compaction, hooks, store and approval resume", async () => {
  const execute = vi.fn((_input, context) => ({ tenant: context?.context?.tenant }));
  const compactor = vi.fn(() => ({ summary: "Earlier history." }));
  const guardrail = vi.fn(() => undefined), telemetry = vi.fn();
  const model = createMockLanguageModel({ capabilities: { toolHistory: "native" }, responses: [
    { messages: [{ role: "assistant", parts: [{ type: "tool-call", toolCall: { id: "new-call", name: "effect", input: {} } }] }], finishReason: "tool-calls" },
    { text: "done", messages: [{ role: "assistant", parts: [{ type: "text", text: "done" }] }], finishReason: "stop" }
  ] });
  const store = createInMemoryAgentRunStore();
  const agent = createAgent({ id: "configured", model, contextSchema: z.object({ tenant: z.string() }), store,
    tools: { effect: tool({ name: "effect", schema: z.object({}), requiresApproval: true, approvalMode: "interrupt", execute }) }, maxSteps: 3,
    compaction: { maxMessages: 3, keepRecentMessages: 1, compactor }, inputGuardrails: [guardrail], onTelemetryEvent: telemetry
  });
  const gateway = createGateway({ adapters: { gemini: { name: "fixture", languageModel: () => model } } });
  const messages = [
    { role: "user" as const, parts: [{ type: "text" as const, text: "old" }] },
    { role: "assistant" as const, parts: [{ type: "tool-call" as const, toolCall: { id: "old-call", name: "effect", input: {} } }] },
    { role: "tool" as const, parts: [{ type: "tool-result" as const, toolResult: { toolCallId: "old-call", toolName: "effect", output: "already done", isError: false } }] },
    { role: "user" as const, parts: [{ type: "text" as const, text: "continue" }] }
  ];
  const initial = await gateway.runAgent({ primary, agent, messages, context: { tenant: "one" } });
  expect(initial.status).toBe("waiting_approval"); expect(execute).not.toHaveBeenCalled();
  const resumed = await gateway.runAgent({ primary, agent, runId: initial.state.runId, context: { tenant: "one" }, approvals: initial.state.pendingApprovals.map(x => ({ provider: x.provider, approvalRequestId: x.id, approve: true })) });
  expect(resumed.status).toBe("completed"); expect(resumed.state.runId).toBe(initial.state.runId);
  expect(execute).toHaveBeenCalledTimes(1); expect(execute.mock.results[0]!.value).toEqual({ tenant: "one" });
  expect(compactor).toHaveBeenCalled(); expect(guardrail).toHaveBeenCalled(); expect(telemetry).toHaveBeenCalled();
  expect((await store.load(resumed.state.runId))?.status).toBe("completed");
  await expect(gateway.runAgent({ primary: { ...primary, modelId: "different" }, agent, runId: resumed.state.runId, context: { tenant: "one" } })).rejects.toBeInstanceOf(ConflictError);
});
it("validates configured context before provider calls and respects invocation overrides", async () => {
  const model = createMockLanguageModel({ responses: [{ text: "ok", messages: [] }] }); model.generate = vi.fn(model.generate);
  const agent = createAgent({ id: "configured", model, contextSchema: z.object({ tenant: z.string() }), instructions: "default", maxTokens: 100 });
  const gateway = createGateway({ adapters: { gemini: { name: "fixture", languageModel: () => model } } });
  await expect(gateway.runAgent({ primary, agent, prompt: "hello", context: {} })).rejects.toThrow("Invalid agent context");
  expect(model.generate).not.toHaveBeenCalled();
  await gateway.runAgent({ primary, agent, prompt: "hello", context: { tenant: "one" }, maxTokens: 7 });
  expect(model.generate).toHaveBeenCalledWith(expect.objectContaining({ maxTokens: 7 }));
});

it("accepts reordered legacy targets but retains deployment, endpoint and fallback identity", async () => {
  const model = createMockLanguageModel({ responses: [{ text: "ok", messages: [] }] });
  const agent = createAgent({ id: "resume", model, store: createInMemoryAgentRunStore() });
  const gateway = createGateway({ adapters: { gemini: { name: "gemini", languageModel: () => model } } });
  const target = { ...primary, region: "east", endpoint: "example.test" };
  const fallbacks = [{ ...primary, modelId: "a" }, { ...primary, modelId: "b" }];
  const initial = await gateway.runAgent({ primary: target, fallbacks, agent, prompt: "hi" });
  const reordered = { endpoint: target.endpoint, region: target.region, modelId: target.modelId, provider: target.provider };
  const resume = { agent, primary: reordered, fallbacks, runId: initial.state.runId };
  await expect(gateway.runAgent(resume)).resolves.toMatchObject({ status: "completed" });
  const state = structuredClone(initial.state);
  state.metadata!.gatewayAgentRouteBinding = JSON.stringify([1, "resume", reordered, fallbacks, "legacy", null]);
  await expect(gateway.streamAgent({ agent, primary: target, fallbacks, state }).collect()).resolves.toMatchObject({ status: "completed" });
  for (const change of [{ endpoint: "other.test" }, { region: "west" }, { deploymentId: "other" }]) {
    await expect(gateway.runAgent({ ...resume, primary: { ...target, ...change } })).rejects.toThrow(ConflictError);
  }
  await expect(gateway.runAgent({ ...resume, fallbacks: [...fallbacks].reverse() })).rejects.toThrow(ConflictError);
});

it.each([false, true])("persists the fallback winner and preserves it on a read-only resume (stream=%s)", async stream => {
  const store = createInMemoryAgentRunStore();
  const first = createMockLanguageModel();
  const second = createMockLanguageModel({
    responses: [{ text: "done", messages: [] }],
    streamEvents: [[{ type: "text-delta", textDelta: "done" }, { type: "finish", finishReason: "stop" }]]
  });
  const agent = createAgent({ id: "routed", model: first, store });
  const gateway = createGateway({
    maxRetries: 0, scoreTarget: ({ isPrimary }) => isPrimary ? 1 : 0,
    adapters: {
      gemini: { name: "gemini", languageModel: () => first },
      openai: { name: "openai", languageModel: () => second }
    }
  });
  const fallback = { provider: "openai" as const, modelId: "second" };
  const request = { agent, primary, fallbacks: [fallback] };
  const input = { ...request, prompt: "hello" };
  const result = await (stream ? gateway.streamAgent(input).collect() : gateway.runAgent(input));
  expect(result.state).toMatchObject(fallback);
  expect(await store.load(result.state.runId)).toMatchObject(fallback);
  const resumed = await gateway.runAgent({ ...request, runId: result.state.runId });
  expect(resumed).toMatchObject({ attempts: [], providerUsed: "openai", modelUsed: "second", state: fallback });
});
