import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  ConflictError, createInMemoryAgentRunStore, createMcpToolSet, IndeterminateToolExecutionError, streamLiveAgent, tool,
  type AgentLiveEvent, type AgentRunState, type AgentRunStore, type AgentTelemetryEvent, type LiveAgentDefinition, type LiveAgentRunInput,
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

const run = (agent: LiveAgentDefinition, input: LiveAgentRunInput = {}) =>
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
