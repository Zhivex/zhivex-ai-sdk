import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  Agent, ConflictError, createAgentApprovalQueue, createAgentBudgetCoordinator,
  createAgentControlPlane, createAgentExecutionEnvironmentBinding, createEgressPolicy,
  createInMemoryAgentRunStore, createTextMessage, tool,
  type AgentRunInput, type AgentRunState, type GenerateResult
} from "../src/index.js";
import { createMockLanguageModel } from "../src/testing.js";

const usage = { inputTokens: 8, outputTokens: 2, totalTokens: 10 };
const done = (text = "done"): GenerateResult => ({
  text, messages: [createTextMessage("assistant", text)], finishReason: "stop", usage
});
const call = (id: string, name = "write", input = {}) => ({
  type: "tool-call" as const, toolCall: { id, name, input }
});
const ask = (...parts: ReturnType<typeof call>[]): GenerateResult => ({
  messages: [{ role: "assistant", parts }], finishReason: "tool-calls", usage
});
const model = (...responses: GenerateResult[]) => createMockLanguageModel({
  responses,
  streamEvents: responses.map(response => [
    ...(response.messages![0]!.parts.flatMap(part => part.type === "tool-call" ? [part] : [])),
    ...(response.text ? [{ type: "text-delta" as const, textDelta: response.text }] : []),
    { type: "finish" as const, finishReason: response.finishReason!, usage }
  ])
});
const write = (execute = () => "written") => tool({
  name: "write", schema: z.object({}), requiresApproval: true, approvalMode: "interrupt", execute
});
const approve = (state: AgentRunState) => ({
  state, approvals: state.pendingApprovals.map(request => ({
    provider: request.provider, approvalRequestId: request.id, approve: true
  }))
});
const manifest = {
  schemaVersion: 1, id: "fixture", backend: "custom", assurance: "enforced", isolation: "per-run"
} as const;
const session = {
  manifest, binding: createAgentExecutionEnvironmentBinding(manifest),
  authorize: () => ({ decision: "allow" as const }),
  execute: <T>(_: unknown, invoke: () => T | Promise<T>) => invoke()
};

describe.each([false, true])("durable execution (stream=%s)", streaming => {
  const execute = (agent: Agent, input: AgentRunInput) =>
    streaming ? agent.stream(input).collect() : agent.run(input);

  it("publishes success only after validation and can finish a saved receipt without another model call", async () => {
    const store = createInMemoryAgentRunStore();
    const save = vi.fn();
    let receipt!: AgentRunState;
    const reader = new Agent({ model: model(), store });
    const agent = new Agent({
      store, model: model(done('{"ok":true}')), memory: { load: () => [], save },
      outputGuardrails: [async ({ state }) => {
        receipt = (await store.load(state.runId))!;
        expect(await reader.run({ runId: state.runId })).toMatchObject({ status: "running", outputText: "" });
        expect(save).not.toHaveBeenCalled();
        return { triggered: true, reason: "rejected" };
      }]
    });
    expect((await execute(agent, { prompt: "go" })).status).toBe("failed");
    expect(save).not.toHaveBeenCalled();
    expect(receipt).toMatchObject({ pendingOutputFromStep: 1, currentStep: 1, usage });
    const restored = createInMemoryAgentRunStore();
    await restored.save(receipt);
    const validate = vi.fn();
    const recovered = await execute(new Agent({
      store: restored, model: model(), outputSchema: z.object({ ok: z.boolean() }), outputGuardrails: [validate]
    }), { runId: receipt.runId });
    expect(recovered).toMatchObject({ status: "completed", usage, finalOutput: { ok: true } });
    expect(validate).toHaveBeenCalledOnce();
    expect(recovered.steps).toHaveLength(1);
    expect(recovered.state.pendingOutputFromStep).toBeUndefined();
  });

  it("never saves completed for invalid terminal JSON", async () => {
    const store = createInMemoryAgentRunStore();
    const saves = vi.spyOn(store, "save");
    const agent = new Agent({ store, model: model(done("invalid")), outputSchema: z.object({ ok: z.boolean() }) });
    await expect(execute(agent, { runId: "invalid", prompt: "go" })).rejects.toThrow("not valid JSON");
    expect(saves.mock.calls.some(([state]) => state.status === "completed")).toBe(false);
    expect(await store.load("invalid")).toMatchObject({ status: "failed", usage });
  });

  it("leaves a competing writer's complete state and revision untouched", async () => {
    const store = createInMemoryAgentRunStore();
    let winner!: AgentRunState;
    const agent = new Agent({ store, model: model(done()), outputGuardrails: [async ({ state }) => {
      const current = (await store.load(state.runId))!;
      await store.save({ ...current, metadata: { owner: "other" } }, { expectedRevision: current.revision });
      winner = (await store.load(state.runId))!;
    }] });
    await expect(execute(agent, { prompt: "go" })).rejects.toBeInstanceOf(ConflictError);
    expect(await store.load(winner.runId)).toEqual(winner);
  });

  it("charges recovered calls once and pairs reused IDs with their own steps", async () => {
    const store = createInMemoryAgentRunStore();
    const read = tool({ name: "read", schema: z.object({}), execute: () => "read" });
    const agent = new Agent({ store, maxSteps: 4, policy: { budget: { maxToolCalls: 3 } },
      model: model(ask(call("repeat", "read")), ask(call("repeat")), ask(call("last", "read")), done()),
      tools: { read, write: write() } });
    const waiting = await execute(agent, { prompt: "go" });
    const result = await execute(agent, approve(waiting.state));
    expect(result.status).toBe("completed");
    expect(result.steps.map(step => step.status)).toEqual(Array(4).fill("completed"));
    expect(result.steps.map(step => step.toolResults.map(r => r.toolName))).toEqual([["read"], ["write"], ["read"], []]);
    expect(result.toolResults).toEqual(result.steps.flatMap(step => step.toolResults));
    expect((await store.load(result.state.runId))!.steps).toEqual(result.steps);
  });

  it("still rejects a new call past the limit after a single approved call", async () => {
    const read = vi.fn(() => "read");
    const agent = new Agent({ maxSteps: 3, policy: { budget: { maxToolCalls: 1 } },
      model: model(ask(call("approved")), ask(call("extra", "read"))),
      tools: { write: write(), read: tool({ name: "read", schema: z.object({}), execute: read }) } });
    const waiting = await execute(agent, { prompt: "go" });
    await expect(execute(agent, approve(waiting.state))).rejects.toThrow("maxToolCalls");
    expect(read).not.toHaveBeenCalled();
  });

  it("prepares dynamic tools on resume with journal and environment exactly once", async () => {
    const store = createInMemoryAgentRunStore();
    const authorize = vi.fn(session.authorize);
    const effect = vi.fn(() => "written");
    const prepareStep = () => ({ tools: { write: write(effect) } });
    const agent = new Agent({ store, model: model(ask(call("write-1")), done()), maxSteps: 2,
      executionEnvironment: { manifest, acquire: async () => ({ ...session, authorize }) } });
    const waiting = await execute(agent, { prompt: "go", prepareStep });
    expect(effect).not.toHaveBeenCalled();
    const result = await execute(agent, { ...approve(waiting.state), prepareStep });
    expect(result.status).toBe("completed");
    expect(effect).toHaveBeenCalledOnce();
    expect(authorize).toHaveBeenCalledTimes(3);
    expect(await store.listToolCalls!(result.state.runId)).toMatchObject([{ status: "completed", toolName: "write" }]);
  });

  it("checks invocation limits before admission and permits replay of an existing key", async () => {
    const store = createInMemoryAgentRunStore();
    const agent = new Agent({ model: model(done()), store });
    const oversized = { prompt: "x".repeat(2000), policy: { maxStateBytes: 1000 } };
    await expect(execute(agent, { ...oversized, runId: "large" })).rejects.toThrow("maxStateBytes");
    await expect(execute(agent, { ...oversized, idempotencyKey: "key" })).rejects.toThrow("maxStateBytes");
    expect(await store.load("large")).toBeUndefined();
    expect(await store.findByIdempotencyKey!("key")).toBeUndefined();
    const original = await execute(agent, { prompt: "small", idempotencyKey: "key" });
    const replay = await execute(agent, { ...oversized, idempotencyKey: "key" });
    expect(replay.state.runId).toBe(original.state.runId);
    expect(replay.status).toBe("completed");
  });

  it("releases the worker on cleanup failure and preserves a primary error", async () => {
    const store = createInMemoryAgentRunStore();
    const release = vi.fn(async () => { throw new Error("cleanup"); });
    const agent = new Agent({ store, model: model(done()), executionEnvironment: {
      manifest, acquire: async () => ({ ...session, release })
    } });
    await expect(execute(agent, { runId: "first", prompt: "go" })).rejects.toThrow("cleanup");
    await expect(execute(agent, { runId: "second", prompt: "go" })).rejects.toThrow("no remaining");
    for (const id of ["first", "second"]) {
      expect(await store.acquireLease!(id, { ownerId: "next", ttlMs: 500 })).toBeDefined();
    }
    expect(release).toHaveBeenCalledTimes(2);
  });

  it("times out during acquisition and releases a late session without dispatching", async () => {
    const store = createInMemoryAgentRunStore();
    const late = Promise.withResolvers<void>();
    const release = vi.fn();
    const agent = new Agent({ store, model: model(), policy: { timeoutMs: 10 }, executionEnvironment: {
      manifest, acquire: async () => { await late.promise; return { ...session, release }; }
    } });
    const result = await execute(agent, { runId: "slow", prompt: "go" });
    expect(result.status).toBe("timed_out");
    expect((await store.load("slow"))?.status).toBe("timed_out");
    late.resolve();
    await delay(0);
    expect(release).toHaveBeenCalledExactlyOnceWith({ status: "timed_out" });
  });

  it("reserves no shared tokens for a locally denied request", async () => {
    const store = createInMemoryAgentRunStore();
    const budgetCoordinator = createAgentBudgetCoordinator({ store, budgetId: "test", limits: usage });
    const agent = new Agent({ store, model: model(done()), policy: { budgetCoordinator, modelReservation: usage } });
    await expect(execute(agent, { prompt: "denied", egressPolicy: createEgressPolicy({ allow: [] }) })).rejects.toThrow("Egress denied");
    expect((await execute(agent, { prompt: "allowed" })).status).toBe("completed");
  });
});

it.each([false, true])("consumes each queue decision once across reviewers (concurrent=%s)", async concurrent => {
  const store = createInMemoryAgentRunStore();
  const effect = vi.fn(() => "written");
  const agent = new Agent({ store, id: "review", model: model(ask(call("a"), call("b")), done()),
    tools: { write: write(effect) }, maxSteps: 2 });
  const plane = createAgentControlPlane({ agent });
  const { state } = await plane.run({ prompt: "go" });
  const queue = createAgentApprovalQueue(state);
  const decide = (index: number) => createAgentControlPlane({ agent }).resumeApproval({
    queueItem: queue[index]!, approvalToken: queue[index]!.approvalToken, approve: index === 0
  });
  if (concurrent) await Promise.all([decide(0), decide(1)]);
  else {
    await decide(1);
    expect((await store.load(state.runId))!.pendingApprovals).toHaveLength(1);
    await expect(decide(1)).rejects.toThrow("no longer pending");
    expect(effect).not.toHaveBeenCalled();
    await decide(0);
  }
  const saved = (await store.load(state.runId))!;
  expect(saved.status).toBe("completed");
  expect(saved.pendingApprovals).toHaveLength(0);
  expect(saved.approvalHistory).toHaveLength(2);
  expect(effect).toHaveBeenCalledOnce();
});

it("emits matching step events and keeps collect available to late callers", async () => {
  const read = tool({ name: "read", schema: z.object({}), execute: () => "read" });
  const agent = new Agent({ tools: { read }, maxSteps: 2, model: model(ask(call("id", "read")), done()) });
  const stream = agent.stream({ prompt: "go" });
  const events = await Array.fromAsync(stream.eventStream);
  expect(events.flatMap(e => e.type === "agent-step-start" ? [e.stepIndex] : [])).toEqual([1, 2]);
  expect(events.flatMap(e => e.type === "agent-step-finish" ? [e.step.index] : [])).toEqual([1, 2]);
  expect((await stream.collect()).status).toBe("completed");

  const failure = new Error("provider failure");
  const failed = new Agent({ model: createMockLanguageModel({ streamEvents: [[{ type: "error", error: failure }]] }) }).stream({ prompt: "go" });
  expect((await Array.fromAsync(failed.eventStream)).at(-1)).toMatchObject({ type: "agent-run-finish", status: "failed" });
  await delay(5);
  await expect(failed.collect()).rejects.toBe(failure);
});

it("bounds descendant lookups while retaining all child usage", async () => {
  const count = 12;
  const store = createInMemoryAgentRunStore();
  const find = vi.spyOn(store, "findByParentRunId");
  const child = new Agent({ id: "child", model: model(...Array.from({ length: count }, () => done())) });
  const parent = new Agent({ store, maxSteps: count + 1, subagents: [{ name: "delegate", agent: child }],
    model: model(...Array.from({ length: count }, (_, i) => ask(call(String(i), "delegate", { prompt: "task" }))), done()) });
  const { state } = await parent.run({ prompt: "go" });
  expect(state.childRuns).toHaveLength(count);
  expect(state.childRuns!.every(c => c.status === "completed" && c.usage?.totalTokens === 10)).toBe(true);
  expect(find.mock.calls.length).toBeLessThan(4 * count);
});
