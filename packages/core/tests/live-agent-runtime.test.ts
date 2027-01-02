import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  ConflictError, createAgent, createInMemoryAgentRunStore, createMcpToolSet, createTextMessage, GuardrailTriggeredError,
  IndeterminateToolExecutionError, runAgent, streamLiveAgent, tool,
  type AgentLiveEvent, type LanguageModel, type AgentRunState, type AgentRunStore, type AgentTelemetryEvent, type LiveAgentDefinition,
  type McpClient, type RealtimeEvent, type RealtimeModel, type ToolDefinition, type ToolExecutionResult
} from "../src/index.js";
import { reportsToolDispatch } from "../src/tool-execution-outcome.js";

const indeterminate = { diagnosticCode: "INDETERMINATE_TOOL_EXECUTION", effectsPossible: true, retryable: false };
const unresolved = {
  status: "needs_reconciliation",
  operations: [{ toolCallId: "call-1", toolName: "pay", idempotencyKey: "run:call-1", diagnosticCode: "INDETERMINATE_TOOL_EXECUTION" }]
};
const call = { id: "call-1", name: "pay", input: {} };
const toolCall: RealtimeEvent = { type: "realtime-tool-call", toolCall: call };
const answer: RealtimeEvent[] = [
  { type: "realtime-text-delta", textDelta: "done" },
  { type: "realtime-response-complete", reason: "turn-complete" }
];
const never = () => new Promise<never>(() => {});

const live = (events: RealtimeEvent[] = [toolCall, ...answer]) => {
  const sent: ToolExecutionResult[] = [];
  const cancellation = new AbortController();
  const base = { provider: "test", modelId: "live", capabilities: { tools: true, audioInput: true, audioOutput: true } };
  const session = {
    ...base, config: {},
    async sendAudio() {}, async sendMedia() {}, async sendText() {}, async update() {}, async close() {},
    async sendToolResult(result: ToolExecutionResult) { sent.push(result); },
    toolCallSignal: () => cancellation.signal,
    eventStream: () => (async function* () { yield* events; })()
  };
  return { sent, cancellation, model: { ...base, connect: async () => session } as unknown as RealtimeModel };
};

const payTool = (overrides: Partial<ToolDefinition> = {}): ToolDefinition =>
  tool({ name: "pay", schema: z.object({}), execute: () => ({ paid: true }), ...overrides });

const mcpTools = (callTool: McpClient["callTool"]) => createMcpToolSet({
  listTools: async () => [{ name: "pay", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }],
  callTool
}, { trustServerToolAnnotations: true });

const hangAfter = (interrupt: () => void) => () => { queueMicrotask(interrupt); return never(); };

const finalState = async (events: AsyncIterable<AgentLiveEvent>): Promise<AgentRunState> => {
  for await (const event of events) if (event.type === "agent-run-finish") return event.state;
  throw new Error("missing agent-run-finish");
};

const stores = [
  ["without a store", () => undefined],
  ["with a store", () => createInMemoryAgentRunStore()]
] as const;

const run = (agent: LiveAgentDefinition, input: { abortSignal?: AbortSignal; timeoutMs?: number; idempotencyKey?: string; scope?: { tenantId: string } } = {}) =>
  streamLiveAgent(agent, { runId: "run", prompt: "go", ...input });

describe("live agent cancellation", () => {
  it.each(stores)("records possible effects when the run is cancelled %s", async (_label, createStore) => {
    const store: AgentRunStore | undefined = createStore();
    const controller = new AbortController();
    const reason = new Error("stop");
    const telemetry: AgentTelemetryEvent[] = [];
    const session = live();
    const stream = run({
      model: session.model, store, onTelemetryEvent: event => { telemetry.push(event); },
      tools: { pay: payTool({ externalEffects: true, execute: hangAfter(() => controller.abort(reason)) }) }
    }, { abortSignal: controller.signal });
    const finished = finalState(stream.eventStream);

    await expect(stream.collect()).rejects.toBe(reason);
    const expected = {
      status: "cancelled", cancellationReason: "stop", error: { message: "stop", ...indeterminate }, taskOutcome: unresolved
    };
    expect(await finished).toMatchObject(expected);
    expect(telemetry.find(event => event.type === "run-finish")).toMatchObject({ state: expected });
    expect(session.sent).toEqual([]);
    if (store) {
      expect(await store.load("run")).toMatchObject(expected);
      expect(await store.listToolCalls!("run")).toMatchObject([{ status: "running" }]);
    }
  });

  it("records possible effects when the run lifetime expires", async () => {
    const store = createInMemoryAgentRunStore();
    const stream = run({ model: live().model, store, tools: { pay: payTool({ externalEffects: true, execute: never }) } }, { timeoutMs: 30 });
    await expect(stream.collect()).rejects.toMatchObject({ name: "LiveAgentTimeoutError" });
    expect(await store.load("run")).toMatchObject({ status: "timed_out", error: indeterminate, taskOutcome: unresolved });
  });

  it.each(stores)("keeps ordinary cancellations unchanged %s", async (_label, createStore) => {
    const store: AgentRunStore | undefined = createStore();
    const controller = new AbortController();
    const reason = new Error("stop");
    const stream = run({
      model: live().model, store, tools: { pay: payTool({ execute: hangAfter(() => controller.abort(reason)) }) }
    }, { abortSignal: controller.signal });
    const finished = finalState(stream.eventStream);
    await expect(stream.collect()).rejects.toBe(reason);
    const state = await finished;
    expect(state).toMatchObject({ status: "cancelled", cancellationReason: "stop" });
    expect(state.error).toEqual({ message: "stop" });
    expect(state.taskOutcome).toEqual(store ? unresolved : { status: "failed", operations: [] });
  });

  it("does not start or implicate a tool cancelled before execution", async () => {
    const base = createInMemoryAgentRunStore();
    const controller = new AbortController();
    const execute = vi.fn(() => ({ paid: true }));
    const store: AgentRunStore = {
      ...base,
      async claimToolExecution(entry) {
        const claim = await base.claimToolExecution!(entry);
        controller.abort(new Error("early"));
        return claim;
      }
    };
    await expect(run({ model: live().model, store, tools: { pay: payTool({ externalEffects: true, execute }) } }, { abortSignal: controller.signal }).collect())
      .rejects.toThrow("early");
    expect(execute).not.toHaveBeenCalled();
    expect((await base.load("run"))?.error).toEqual({ message: "early" });
  });

  it("records a cancellation during the journal commit as unknown", async () => {
    const base = createInMemoryAgentRunStore();
    const controller = new AbortController();
    const store: AgentRunStore = { ...base, completeToolExecution: hangAfter(() => controller.abort(new Error("stop"))) };
    await expect(run({ model: live().model, store, tools: { pay: payTool() } }, { abortSignal: controller.signal }).collect())
      .rejects.toThrow("stop");
    expect(await base.load("run")).toMatchObject({ status: "cancelled", error: indeterminate, taskOutcome: unresolved });
  });

  it.each(stores)("records a provider-cancelled call and continues %s", async (_label, createStore) => {
    const store: AgentRunStore | undefined = createStore();
    const session = live();
    const result = await run({
      model: session.model, store,
      tools: { pay: payTool({ externalEffects: true, execute: hangAfter(() => session.cancellation.abort()) }) }
    }).collect();
    expect(result).toMatchObject({ status: "completed", outputText: "done", toolResults: [] });
    expect(result.state.taskOutcome).toEqual(unresolved);
    expect(session.sent).toEqual([]);
    if (store) expect((await store.load("run"))?.taskOutcome).toEqual(unresolved);
  });

  it("checkpoints a provider-cancelled call before the conversation continues", async () => {
    const store = createInMemoryAgentRunStore();
    const saved: AgentRunState[] = [];
    const session = live();
    await run({
      model: session.model, store, memory: { load: () => [], save: ({ state }) => { saved.push(state); } },
      tools: { pay: payTool({ externalEffects: true, execute: hangAfter(() => session.cancellation.abort()) }) }
    }).collect();
    expect(saved.some(state => state.status === "running" && state.taskOutcome?.status === "needs_reconciliation")).toBe(true);
  });

  it("refuses to repeat an unresolved call without a journal", async () => {
    const session = live([toolCall, toolCall, ...answer]);
    let signal = session.cancellation.signal;
    const connection = await session.model.connect();
    connection.toolCallSignal = () => signal;
    const execute = vi.fn(hangAfter(() => { session.cancellation.abort(); signal = new AbortController().signal; }));
    await expect(run({ model: session.model, tools: { pay: payTool({ externalEffects: true, execute }) } }).collect())
      .rejects.toBeInstanceOf(ConflictError);
    expect(execute).toHaveBeenCalledOnce();
  });
});

describe("live agent MCP outcomes", () => {
  it("reports a tool timeout after dispatch as unknown", async () => {
    const store = createInMemoryAgentRunStore();
    await expect(run({ model: live().model, store, toolExecution: { timeoutMs: 10 }, tools: await mcpTools(never) }).collect())
      .rejects.toMatchObject({ outcome: "unknown", cause: { message: "Tool execution timed out after 10ms." } });
    expect(await store.load("run")).toMatchObject({ status: "failed", error: indeterminate, taskOutcome: unresolved });
  });

  it("records cancellation after dispatch as unknown", async () => {
    const controller = new AbortController();
    const tools = await mcpTools(hangAfter(() => controller.abort(new Error("stop"))));
    const stream = run({ model: live().model, tools }, { abortSignal: controller.signal });
    const finished = finalState(stream.eventStream);
    await expect(stream.collect()).rejects.toThrow("stop");
    expect(await finished).toMatchObject({ status: "cancelled", error: indeterminate, taskOutcome: unresolved });
  });

  it("keeps interruptions before dispatch ordinary", async () => {
    const tools = await mcpTools(reportsToolDispatch(never));
    await expect(run({ model: live().model, toolExecution: { timeoutMs: 10 }, tools }).collect())
      .rejects.toThrow("Tool execution timed out after 10ms.");
  });
});

describe("live agent checkpoints", () => {
  it("records the task outcome and run telemetry", async () => {
    const telemetry: AgentTelemetryEvent[] = [];
    const result = await run({
      name: "cashier", model: live().model, store: createInMemoryAgentRunStore(), tools: { pay: payTool() },
      onTelemetryEvent: event => { telemetry.push(event); }
    }).collect();
    expect(result.state.taskOutcome).toEqual({ status: "resolved", operations: [] });
    expect(telemetry[0]).toMatchObject({ type: "run-start", agentName: "cashier", startedAt: expect.any(Number) });
    expect(telemetry.at(-1)).toMatchObject({ type: "run-finish", agentName: "cashier", finishedAt: expect.any(Number) });
  });

  it("shows output guardrails the final task outcome", async () => {
    const guardrail = vi.fn(() => undefined);
    await run({ model: live().model, tools: { pay: payTool() }, outputGuardrails: [guardrail] }).collect();
    expect(guardrail).toHaveBeenCalledWith(expect.objectContaining({ state: expect.objectContaining({ taskOutcome: { status: "resolved", operations: [] } }) }));
  });

  it("persists the failure after a checkpoint whose acknowledgement was lost", async () => {
    const base = createInMemoryAgentRunStore();
    const store: AgentRunStore = {
      ...base,
      async save(state, options) {
        await base.save(state, options);
        if (state.revision === 3) throw new Error("acknowledgement lost");
      }
    };
    await expect(run({ model: live().model, store, tools: { pay: payTool() } }).collect()).rejects.toThrow("acknowledgement lost");
    expect(await base.load("run")).toMatchObject({ status: "failed", revision: 4, error: { message: "acknowledgement lost" } });
  });

  it.each([
    ["fails", () => { throw new Error("journal offline"); }],
    ["is unavailable", undefined]
  ] as const)("keeps observed operations when the journal listing %s", async (_label, listToolCalls) => {
    const base = createInMemoryAgentRunStore();
    const store: AgentRunStore = { ...base, listToolCalls };
    await expect(run({ model: live().model, store, toolExecution: { timeoutMs: 10 }, tools: { pay: payTool({ execute: never }) } }).collect())
      .rejects.toThrow("Tool execution timed out after 10ms.");
    expect(await base.load("run")).toMatchObject({ status: "failed", taskOutcome: unresolved });
  });

  it("still persists the terminal state when the journal listing hangs", async () => {
    const base = createInMemoryAgentRunStore();
    let hang = false;
    const store: AgentRunStore = { ...base, listToolCalls: (runId, scope) => hang ? never() : base.listToolCalls!(runId, scope) };
    const execute = () => { hang = true; throw new IndeterminateToolExecutionError(); };
    await expect(run({ model: live().model, store, tools: { pay: payTool({ execute }) } }).collect())
      .rejects.toBeInstanceOf(IndeterminateToolExecutionError);
    expect(await base.load("run")).toMatchObject({ status: "failed", error: indeterminate, taskOutcome: unresolved });
  });

  it("replays journaled outcomes and rejects reused ids", async () => {
    const seed = async (entry: { status: "completed" | "failed" | "running"; input?: object }) => {
      const base = createInMemoryAgentRunStore();
      const store: AgentRunStore = {
        ...base,
        async claimToolExecution(candidate) {
          const { entry: claimed } = await base.claimToolExecution!({ ...candidate, input: (entry.input ?? {}) as never });
          if (entry.status !== "running") {
            await base.completeToolExecution!({
              ...claimed, status: entry.status, completedAt: Date.now(),
              ...(entry.status === "completed" ? { output: { paid: "before" } } : { error: { message: "declined before" } })
            }, { expectedRevision: claimed.revision });
          }
          return base.claimToolExecution!(candidate);
        }
      };
      const session = live();
      const execute = vi.fn(() => ({ paid: true }));
      const outcome = await run({ model: session.model, store, tools: { pay: payTool({ execute }) } }).collect().catch((error: unknown) => error);
      expect(execute).not.toHaveBeenCalled();
      return { outcome, sent: session.sent };
    };
    expect((await seed({ status: "completed" })).sent).toMatchObject([{ isError: false, output: { paid: "before" } }]);
    expect((await seed({ status: "failed" })).sent).toMatchObject([{ isError: true, error: { message: "declined before" } }]);
    expect((await seed({ status: "running" })).outcome).toMatchObject({ message: expect.stringContaining("indeterminate durable execution") });
    expect((await seed({ status: "completed", input: { other: 1 } })).outcome).toMatchObject({ message: expect.stringContaining("reused with a different payload") });
  });

  it("keeps live validation messages", async () => {
    await expect(run({ model: live().model }, { scope: { tenantId: "" } }).collect()).rejects.toThrow('Live agent scope "tenantId"');
    await expect(run({ model: live().model }, { idempotencyKey: "k" }).collect()).rejects.toThrow('The live agent "idempotencyKey" option');
    await expect(run({ model: live().model, store: { load: () => undefined, save: () => {} } }, { idempotencyKey: "k" }).collect())
      .rejects.toThrow('The live agent run "store" must implement');
  });
});

describe("live agent tool hooks", () => {
  const block = () => ({ triggered: true as const, reason: "blocked" });
  const decline = () => { throw new Error("declined"); };

  it.each(stores)("runs hooks in the same order as runAgent %s", async (_label, createStore) => {
    const order: string[] = [];
    const session = live();
    await run({
      id: "cashier", model: session.model, store: createStore(),
      toolApprovalPolicy: () => { order.push("approval"); return true; },
      tools: { pay: payTool({
        isEnabled: (_input, context) => {
          expect(context).toMatchObject({ runId: "run", agentId: "cashier", idempotencyKey: "run:call-1", toolCall: call });
          order.push("enabled");
          return true;
        },
        inputGuardrails: [() => { order.push("input"); }],
        execute: () => { order.push("execute"); return { paid: true }; },
        outputGuardrails: [({ output }) => { order.push("output"); expect(output).toEqual({ paid: true }); }]
      }) }
    }).collect();
    expect(order).toEqual(["enabled", "input", "approval", "enabled", "execute", "output"]);
    expect(session.sent).toMatchObject([{ isError: false, output: { paid: true } }]);
  });

  it.each([
    ["a disabled tool", { isEnabled: () => false }, 'Tool "pay" is disabled for this execution context.'],
    ["invalid input for a gated tool", { isEnabled: () => true, schema: z.object({ amount: z.number() }) }, 'Invalid input for tool "pay"'],
    ["an input guardrail", { inputGuardrails: [block] }, "blocked"]
  ] as Array<[string, Partial<ToolDefinition>, string]>)("stops before approval on %s", async (_label, overrides, message) => {
    const store = createInMemoryAgentRunStore();
    const execute = vi.fn(() => ({ paid: true }));
    const toolApprovalPolicy = vi.fn(() => true);
    const onError = vi.fn();
    await expect(run({ model: live().model, store, toolApprovalPolicy, tools: { pay: payTool({ execute, onError, ...overrides }) } }).collect())
      .rejects.toThrow(message);
    for (const callback of [execute, toolApprovalPolicy, onError]) expect(callback).not.toHaveBeenCalled();
    expect(await store.load("run")).toMatchObject({ status: "failed", error: { message: expect.stringContaining(message) } });
    expect(await store.listToolCalls!("run")).toEqual([]);
  });

  it("rechecks availability after approval", async () => {
    let enabled = true;
    const execute = vi.fn(() => ({ paid: true }));
    const session = live();
    await run({
      model: session.model, toolApprovalPolicy: () => { enabled = false; return true; },
      tools: { pay: payTool({ execute, isEnabled: () => enabled }) }
    }).collect();
    expect(execute).not.toHaveBeenCalled();
    expect(session.sent).toMatchObject([{ isError: true, error: { message: 'Tool "pay" is disabled for this execution context.' } }]);
  });

  it.each(stores)("withholds output blocked by a guardrail %s", async (_label, createStore) => {
    const store: AgentRunStore | undefined = createStore();
    const session = live();
    const onError = vi.fn();
    const error = await run({
      model: session.model, store, tools: { pay: payTool({ externalEffects: true, outputGuardrails: [block], onError }) }
    }).collect().catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(GuardrailTriggeredError);
    expect(error).toMatchObject({ stage: "tool-output", message: "blocked" });
    expect(session.sent).toEqual([]);
    expect(onError).not.toHaveBeenCalled();
    if (store) expect(await store.listToolCalls!("run")).toMatchObject([{ status: "completed" }]);
  });

  it("treats a crashed output guardrail like runAgent", async () => {
    const crash = () => { throw new Error("guardrail crashed"); };
    const session = live();
    await run({ model: session.model, tools: { pay: payTool({ outputGuardrails: [crash] }) } }).collect();
    expect(session.sent).toMatchObject([{ isError: true, error: { message: "guardrail crashed" } }]);
    await expect(run({ model: live().model, tools: { pay: payTool({ externalEffects: true, outputGuardrails: [crash] }) } }).collect())
      .rejects.toBeInstanceOf(IndeterminateToolExecutionError);
  });

  it.each(stores)("recovers through onError %s", async (_label, createStore) => {
    const store: AgentRunStore | undefined = createStore();
    const session = live();
    const onError = vi.fn(() => ({ paid: false }));
    const guardrail = vi.fn();
    await run({ model: session.model, store, tools: { pay: payTool({ execute: decline, onError, outputGuardrails: [guardrail] }) } }).collect();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "declined" }), expect.objectContaining({ input: {} }));
    expect(guardrail).toHaveBeenCalledWith(expect.objectContaining({ output: { paid: false } }));
    expect(session.sent).toMatchObject([{ isError: false, output: { paid: false } }]);
    if (store) expect(await store.listToolCalls!("run")).toMatchObject([{ status: "failed" }]);
  });

  it("keeps the error when onError declines and guards recovered output", async () => {
    const session = live();
    await run({ model: session.model, tools: { pay: payTool({ execute: decline, onError: () => undefined }) } }).collect();
    expect(session.sent).toMatchObject([{ isError: true, error: { message: "declined" } }]);
    await expect(run({ model: live().model, tools: { pay: payTool({ execute: decline, onError: () => ({}), outputGuardrails: [block] }) } }).collect())
      .rejects.toBeInstanceOf(GuardrailTriggeredError);
  });

  it("never offers interruptions or unknown outcomes to onError", async () => {
    const onError = vi.fn(() => ({}));
    await expect(run({ model: live().model, toolExecution: { timeoutMs: 10 }, tools: { pay: payTool({ execute: never, onError }) } }).collect())
      .rejects.toThrow("Tool execution timed out after 10ms.");
    await expect(run({ model: live().model, tools: { pay: payTool({ execute: () => { throw new IndeterminateToolExecutionError(); }, onError }) } }).collect())
      .rejects.toBeInstanceOf(IndeterminateToolExecutionError);
    expect(onError).not.toHaveBeenCalled();
  });

  it("stops waiting for hooks on cancellation", async () => {
    const before = new AbortController();
    const execute = vi.fn(() => ({ paid: true }));
    const early = run({
      model: live().model,
      tools: { pay: payTool({ externalEffects: true, execute, inputGuardrails: [hangAfter(() => before.abort(new Error("stop")))] }) }
    }, { abortSignal: before.signal });
    const earlyState = finalState(early.eventStream);
    await expect(early.collect()).rejects.toThrow("stop");
    expect(execute).not.toHaveBeenCalled();
    expect((await earlyState).error).toEqual({ message: "stop" });

    const after = new AbortController();
    const late = run({
      model: live().model,
      tools: { pay: payTool({ externalEffects: true, outputGuardrails: [hangAfter(() => after.abort(new Error("stop")))] }) }
    }, { abortSignal: after.signal });
    const lateState = finalState(late.eventStream);
    await expect(late.collect()).rejects.toThrow("stop");
    expect(await lateState).toMatchObject({ error: indeterminate, taskOutcome: unresolved });
  });
});

describe("task outcome of a healthy run", () => {
  const recordingStore = () => {
    const base = createInMemoryAgentRunStore();
    const outcomes: Array<string | undefined> = [];
    const store: AgentRunStore = {
      ...base,
      save(state, options) { outcomes.push(state.taskOutcome?.status); return base.save(state, options); }
    };
    return { store, outcomes };
  };
  const slowTool = () => payTool({ execute: async () => { await new Promise(resolve => setTimeout(resolve, 5)); return { paid: true }; } });

  it("stays in progress around in-flight tools in both runtimes", async () => {
    const liveRun = recordingStore();
    await run({ model: live().model, store: liveRun.store, tools: { pay: slowTool() } }).collect();

    const textRun = recordingStore();
    let calls = 0;
    const model = {
      provider: "fixture", modelId: "fixture", capabilities: { tools: true },
      generate: async () => ++calls === 1
        ? { messages: [{ role: "assistant", parts: [{ type: "tool-call", toolCall: call }] }], finishReason: "tool-calls" }
        : { messages: [createTextMessage("assistant", "done")], text: "done", finishReason: "stop" }
    } as unknown as LanguageModel;
    await runAgent(createAgent({ model, store: textRun.store, maxSteps: 3, tools: { pay: slowTool() } }), { prompt: "go" });

    for (const { outcomes } of [liveRun, textRun]) {
      expect(outcomes).toContain("in_progress");
      expect(outcomes).not.toContain("needs_reconciliation");
      expect(outcomes.at(-1)).toBe("resolved");
    }
  });
});
