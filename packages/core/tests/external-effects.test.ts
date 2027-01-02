import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  ConfigurationError, ConflictError, createAgent, createInMemoryAgentRunStore, createTextMessage, generateText,
  GuardrailTriggeredError, IndeterminateToolExecutionError, reconcileAgentToolExecution, runAgent, streamAgent, streamLiveAgent, streamText, tool,
  type AgentRunStore, type LanguageModel, type RealtimeModel, type StreamEvent, type ToolDefinition, type ToolExecutionResult
} from "../src/index.js";
import { unknownToolExecution } from "../src/tool-execution-outcome.js";

const unknownOutcome = { outcome: "unknown", effectsPossible: true, retryable: false };
const indeterminate = { diagnosticCode: "INDETERMINATE_TOOL_EXECUTION", effectsPossible: true, retryable: false };
const computerAlias = { "openai.responses_tool_type": "computer" };
const call = { id: "call-1", name: "pay", input: { amount: 5 } };
const never = () => new Promise<never>(() => {});
const unserializable = () => ({ amount: 1n }) as never;

const model = () => {
  let calls = 0;
  return {
    provider: "fixture", modelId: "fixture", capabilities: { tools: true, streaming: true },
    generate: vi.fn(async () => ++calls === 1
      ? { messages: [{ role: "assistant", parts: [{ type: "tool-call", toolCall: call }] }], finishReason: "tool-calls" }
      : { messages: [createTextMessage("assistant", "done")], text: "done", finishReason: "stop" }),
    stream: vi.fn(async () => {
      const first = ++calls === 1;
      return (async function* (): AsyncGenerator<StreamEvent> {
        if (first) {
          yield { type: "tool-call", toolCall: call };
          yield { type: "finish", finishReason: "tool-calls" };
        } else {
          yield { type: "text-delta", textDelta: "done" };
          yield { type: "finish", finishReason: "stop" };
        }
      })();
    })
  } as unknown as LanguageModel;
};

const payTool = (overrides: Partial<ToolDefinition> = {}): ToolDefinition =>
  tool({ name: "pay", schema: z.object({ amount: z.number() }), execute: () => ({ paid: true }), ...overrides });

const failingJournal = (mode: "reject" | "lost-ack" | "unreadable" = "reject"): AgentRunStore => {
  const store = createInMemoryAgentRunStore();
  let failed = false;
  return {
    ...store,
    async completeToolExecution(entry, options) {
      if (mode === "lost-ack" && entry.status === "completed") {
        await store.completeToolExecution!(entry, options);
        throw new Error("acknowledgement lost");
      }
      if (mode !== "lost-ack" && !failed) {
        failed = true;
        throw new Error("journal unavailable");
      }
      return store.completeToolExecution!(entry, options);
    },
    loadToolExecution(runId, toolCallId, scope) {
      if (mode === "unreadable" && failed) throw new Error("store offline");
      return store.loadToolExecution!(runId, toolCallId, scope);
    }
  };
};

const liveModel = () => {
  const sent: ToolExecutionResult[] = [];
  const base = { provider: "test", modelId: "live", capabilities: { tools: true, audioInput: true, audioOutput: true } };
  const session = {
    ...base, config: {},
    async sendAudio() {}, async sendMedia() {}, async sendText() {}, async update() {}, async close() {},
    async sendToolResult(result: ToolExecutionResult) { sent.push(result); },
    eventStream: () => (async function* () {
      yield { type: "realtime-tool-call", toolCall: call };
      yield { type: "realtime-end", reason: "connection-closed" };
    })()
  };
  return { sent, model: { ...base, connect: async () => session } as unknown as RealtimeModel };
};

describe("failures after a journaled tool returned", () => {
  it.each(["generate", "stream"] as const)("leaves the execution indeterminate and reconcilable (%s)", async mode => {
    const store = failingJournal();
    const execute = vi.fn(() => ({ paid: true }));
    const onError = vi.fn(() => ({ paid: false }));
    const agent = createAgent({ store, model: model(), maxSteps: 4, tools: { pay: payTool({ execute, onError }) } });
    const input = { runId: "run", prompt: "go" };
    await expect(mode === "generate" ? runAgent(agent, input) : streamAgent(agent, input).collect()).rejects.toMatchObject(unknownOutcome);
    expect(onError).not.toHaveBeenCalled();

    const state = (await store.load("run"))!;
    expect(state).toMatchObject({ status: "failed", error: indeterminate, taskOutcome: { status: "needs_reconciliation" } });
    const [entry] = await store.listToolCalls!("run");
    expect(entry).toMatchObject({ status: "running" });
    await expect(runAgent(agent, { state })).rejects.toBeInstanceOf(ConflictError);

    const reconciled = await reconcileAgentToolExecution({
      store, verifyEvidence: () => true,
      evidence: {
        operationId: "op", runId: "run", toolCallId: entry!.toolCallId, toolName: "pay", idempotencyKey: entry!.idempotencyKey,
        input: call.input, output: { paid: true }, source: "ledger", proof: { receipt: "r1" }
      }
    });
    const resumed = await runAgent(agent, { state: reconciled, maxSteps: 4 });
    expect(resumed.taskOutcome?.status).toBe("resolved");
    expect(execute).toHaveBeenCalledOnce();
  });

  it.each([
    ["an unserializable output", () => createInMemoryAgentRunStore(), unserializable],
    ["an unreadable journal", () => failingJournal("unreadable"), () => ({ paid: true })]
  ])("treats %s as indeterminate", async (_label, createStore, execute) => {
    const store = createStore();
    const agent = createAgent({ store, model: model(), maxSteps: 2, tools: { pay: payTool({ execute }) } });
    await expect(runAgent(agent, { runId: "run", prompt: "go" })).rejects.toMatchObject(unknownOutcome);
    expect(await store.listToolCalls!("run")).toMatchObject([{ status: "running" }]);
  });

  it.each([false, true])("returns the persisted output after a lost acknowledgement (externalEffects=%s)", async externalEffects => {
    const store = failingJournal("lost-ack");
    const onError = vi.fn(() => ({ paid: false }));
    const agent = createAgent({ store, model: model(), maxSteps: 2, tools: { pay: payTool({ externalEffects, onError }) } });
    const result = await runAgent(agent, { runId: "run", prompt: "go" });
    expect(result.toolResults).toMatchObject([{ isError: false, output: { paid: true } }]);
    expect(onError).not.toHaveBeenCalled();
    expect(await store.listToolCalls!("run")).toMatchObject([{ status: "completed", output: { paid: true } }]);
  });

  it.each([false, true])("journals a missing output as null (externalEffects=%s)", async externalEffects => {
    const store = createInMemoryAgentRunStore();
    const agent = createAgent({ store, model: model(), maxSteps: 2, tools: { pay: payTool({ externalEffects, execute: () => undefined as never }) } });
    const result = await runAgent(agent, { runId: "run", prompt: "go" });
    expect(result.toolResults).toMatchObject([{ isError: false, output: null }]);
    expect(await store.listToolCalls!("run")).toMatchObject([{ status: "completed", output: null }]);
  });

  it("keeps a rejected journal write indeterminate for tools with external effects", async () => {
    const store = failingJournal();
    const agent = createAgent({ store, model: model(), maxSteps: 2, tools: { pay: payTool({ externalEffects: true }) } });
    await expect(runAgent(agent, { runId: "run", prompt: "go" })).rejects.toBeInstanceOf(IndeterminateToolExecutionError);
    expect(await store.listToolCalls!("run")).toMatchObject([{ status: "running" }]);
  });

  it("still records errors thrown by the tool as failures", async () => {
    const store = createInMemoryAgentRunStore();
    const agent = createAgent({ store, model: model(), maxSteps: 2, tools: { pay: payTool({ execute: () => { throw new Error("declined"); } }) } });
    await runAgent(agent, { runId: "run", prompt: "go" });
    expect(await store.listToolCalls!("run")).toMatchObject([{ status: "failed", error: { message: "declined" } }]);
  });

  it("applies the same rule to live agents", async () => {
    const store = failingJournal();
    const live = liveModel();
    await expect(streamLiveAgent({ model: live.model, store, tools: { pay: payTool() } }, { runId: "run", prompt: "go" }).collect())
      .rejects.toMatchObject(unknownOutcome);
    expect(live.sent).toEqual([]);
    expect(await store.listToolCalls!("run")).toMatchObject([{ status: "running" }]);
    expect(await store.load("run")).toMatchObject({ status: "failed", error: indeterminate, taskOutcome: { status: "needs_reconciliation" } });
  });

  it.each([false, true])("applies lost acknowledgement and missing output rules to live agents (externalEffects=%s)", async externalEffects => {
    const run = async (store: AgentRunStore, execute: () => never) => {
      const live = liveModel();
      await streamLiveAgent({ model: live.model, store, tools: { pay: payTool({ externalEffects, execute }) } }, { runId: "run", prompt: "go" })
        .collect().catch(() => undefined);
      return live.sent;
    };
    expect(await run(failingJournal("lost-ack"), () => ({ paid: true }) as never)).toMatchObject([{ isError: false, output: { paid: true } }]);
    const store = createInMemoryAgentRunStore();
    expect(await run(store, () => undefined as never)).toMatchObject([{ isError: false, output: null }]);
    expect(await store.listToolCalls!("run")).toMatchObject([{ status: "completed", output: null }]);
  });
});

describe("tools with external effects", () => {
  const effectTool = (overrides: Partial<ToolDefinition> = {}) => payTool({ externalEffects: true, ...overrides });

  it.each(["generate", "stream"] as const)("reports a timeout as an unknown outcome (%s)", async mode => {
    const onError = vi.fn(() => ({}));
    const options = { model: model(), prompt: "go", maxSteps: 2, toolExecution: { timeoutMs: 10 }, tools: { pay: effectTool({ execute: never, onError }) } };
    await expect(mode === "generate" ? generateText(options) : streamText(options).collect()).rejects.toMatchObject(unknownOutcome);
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports cancellation after the start as an unknown outcome", async () => {
    const controller = new AbortController();
    const execute = () => { controller.abort(new Error("stop")); return never(); };
    await expect(generateText({ model: model(), prompt: "go", maxSteps: 2, abortSignal: controller.signal, tools: { pay: effectTool({ execute }) } }))
      .rejects.toMatchObject(unknownOutcome);
  });

  it("reports failures after the tool returned as unknown, except guardrail decisions", async () => {
    const run = (overrides: Partial<ToolDefinition>) => generateText({ model: model(), prompt: "go", maxSteps: 2, tools: { pay: effectTool(overrides) } });
    await expect(run({ execute: unserializable })).rejects.toMatchObject(unknownOutcome);
    await expect(run({ outputGuardrails: [() => { throw new Error("guardrail crashed"); }] })).rejects.toMatchObject(unknownOutcome);
    await expect(run({ outputGuardrails: [() => ({ triggered: true, reason: "blocked" })] })).rejects.toBeInstanceOf(GuardrailTriggeredError);
    await expect(run({})).resolves.toMatchObject({ text: "done" });
  });

  it("keeps explicit tool errors and invalid input as ordinary failures", async () => {
    const result = await generateText({ model: model(), prompt: "go", maxSteps: 2, tools: { pay: effectTool({ execute: () => { throw new Error("declined"); } }) } });
    expect(result.toolResults).toMatchObject([{ isError: true, error: { message: "declined" } }]);
    const invalid = await generateText({ model: model(), prompt: "go", maxSteps: 2, toolExecution: { validationErrorMode: "tool-result" }, tools: { pay: effectTool({ schema: z.object({ amount: z.string() }) }) } });
    expect(invalid.toolResults).toMatchObject([{ isError: true }]);
  });

  it("leaves an interrupted journal entry open", async () => {
    const store = createInMemoryAgentRunStore();
    const execute = (context: { abortSignal?: AbortSignal }) => new Promise<never>((_, reject) =>
      context.abortSignal!.addEventListener("abort", () => reject(new Error("aborted"))));
    const agent = createAgent({
      store, model: model(), maxSteps: 2, toolExecution: { timeoutMs: 10 },
      tools: { pay: effectTool({ execute: (_input, context) => execute(context!) }) }
    });
    await expect(runAgent(agent, { runId: "run", prompt: "go" })).rejects.toMatchObject(unknownOutcome);
    await new Promise(resolve => setTimeout(resolve, 5));
    expect(await store.listToolCalls!("run")).toMatchObject([{ status: "running" }]);
    expect(await store.load("run")).toMatchObject({ error: indeterminate });
  });

  it("keeps the OpenAI computer metadata as an alias that cannot be disabled", async () => {
    const store = createInMemoryAgentRunStore();
    const agent = createAgent({
      store, model: model(), maxSteps: 2, toolExecution: { timeoutMs: 10 },
      tools: { pay: payTool({ externalEffects: false, metadata: computerAlias, execute: never }) }
    });
    await expect(runAgent(agent, { runId: "run", prompt: "go" })).rejects.toMatchObject(unknownOutcome);
  });

  it("accepts the public error class and plain errors with the same fields", async () => {
    const cause = new Error("connection reset");
    const typed = new IndeterminateToolExecutionError("Charge outcome unknown", { cause });
    expect(typed).toMatchObject({ ...unknownOutcome, name: "IndeterminateToolExecutionError", message: "Charge outcome unknown", cause });
    expect(new IndeterminateToolExecutionError().message).toContain("reconcile external effects");
    for (const error of [typed, Object.assign(new Error("legacy"), unknownOutcome)]) {
      const store = createInMemoryAgentRunStore();
      const agent = createAgent({ store, model: model(), maxSteps: 2, tools: { pay: payTool({ execute: () => { throw error; } }) } });
      await expect(runAgent(agent, { runId: "run", prompt: "go" })).rejects.toBe(error);
      expect(await store.load("run")).toMatchObject({ error: indeterminate });
      expect(await store.listToolCalls!("run")).toMatchObject([{ status: "running" }]);
    }
  });

  it("does not grant native computer execution", async () => {
    const execute = vi.fn(() => ({}));
    const native = model();
    native.generate = async () => ({
      messages: [{ role: "assistant", parts: [{ type: "tool-call", toolCall: { ...call, providerMetadata: { responsesToolType: "computer" } } }] }],
      finishReason: "tool-calls"
    });
    await expect(generateText({ model: native, prompt: "go", maxSteps: 2, tools: { pay: effectTool({ execute }) } })).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });

  it("applies to live agents", async () => {
    const run = (overrides: Partial<ToolDefinition>) =>
      streamLiveAgent({ model: liveModel().model, toolExecution: { timeoutMs: 10 }, tools: { pay: effectTool(overrides) } }, { prompt: "go" }).collect();
    await expect(run({ execute: never })).rejects.toMatchObject(unknownOutcome);
    await expect(run({ execute: unserializable })).rejects.toMatchObject(unknownOutcome);
    const thrown = unknownToolExecution(new Error("lost"));
    await expect(run({ execute: () => { throw thrown; } })).rejects.toBe(thrown);
  });
});

describe('leaseMode "required"', () => {
  const leaselessStore = () => {
    const { load, save } = createInMemoryAgentRunStore();
    return { load, save: vi.fn(save) } satisfies AgentRunStore;
  };
  const policy = { leaseMode: "required" } as const;

  it("rejects runs without lease support before any work", async () => {
    const store = leaselessStore();
    const provider = model();
    await expect(runAgent(createAgent({ model: provider, policy }), { prompt: "go" })).rejects.toBeInstanceOf(ConfigurationError);
    await expect(runAgent(createAgent({ model: provider, store, policy }), { prompt: "go" })).rejects.toThrow('leaseMode "required"');
    await expect(runAgent(createAgent({ model: provider, store }), { prompt: "go", policy })).rejects.toBeInstanceOf(ConfigurationError);
    await expect(streamAgent(createAgent({ model: provider, store, policy }), { prompt: "go" }).collect()).rejects.toBeInstanceOf(ConfigurationError);
    expect(store.save).not.toHaveBeenCalled();
    expect(provider.generate).not.toHaveBeenCalled();
  });

  it("rejects resuming a running state without leases", async () => {
    const store = leaselessStore();
    const done = await runAgent(createAgent({ model: model(), store, maxSteps: 2, tools: { pay: payTool() } }), { prompt: "go" });
    const state = { ...done.state, status: "running" as const };
    await expect(runAgent(createAgent({ model: model(), store, policy }), { state })).rejects.toBeInstanceOf(ConfigurationError);
    await expect(runAgent(createAgent({ model: model(), store }), { state })).resolves.toMatchObject({ status: "running" });
  });

  it("runs with a lease-capable store and honors a per-run override", async () => {
    const store = createInMemoryAgentRunStore();
    const acquireLease = vi.fn(store.acquireLease!.bind(store));
    const agent = createAgent({ model: model(), store: { ...store, acquireLease }, policy, maxSteps: 2, tools: { pay: payTool() } });
    await expect(runAgent(agent, { prompt: "go" })).resolves.toMatchObject({ status: "completed" });
    expect(acquireLease).toHaveBeenCalled();
    const overridden = createAgent({ model: model(), store: leaselessStore(), policy, maxSteps: 2, tools: { pay: payTool() } });
    await expect(runAgent(overridden, { prompt: "go", policy: { leaseMode: "disabled" } })).resolves.toMatchObject({ status: "completed" });
  });
});
