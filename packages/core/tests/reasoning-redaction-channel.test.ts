import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createAgent, createInMemoryAgentRunStore, createInMemorySessionService, createMockLanguageModel,
  createRedactionPolicy, createRunner, generateObject, generateText, resumeAgent, runAgent, streamAgent,
  streamText, tool, ValidationError
} from "../src/index.js";
import { getReasoningText } from "../src/experimental-entry.js";
import type { AgentRunState, ContentPart, GenerateResult, GenerationRedaction, StreamEvent } from "../src/types.js";

type ProviderPart = Extract<ContentPart, { type: "provider-data" }>;
const think = (value = "hidden-thought"): ProviderPart => ({
  type: "provider-data", provider: "anthropic", data: { type: "thinking", thinking: value, signature: "sig-123" }
});
const call = (name = "look", input: Record<string, string> = {}) =>
  ({ type: "tool-call", toolCall: { id: "c1", name, input } }) as const;

const toolStep = (name?: string, input?: Record<string, string>): GenerateResult => ({
  messages: [{ role: "assistant", parts: [think(), call(name, input)] }],
  finishReason: "tool-calls", rawResponse: { echo: "hidden-thought" }
});
const answer = (value = "done"): GenerateResult => ({
  messages: [{ role: "assistant", parts: [think(), { type: "text", text: value }] }], text: value, finishReason: "stop"
});
const finish: StreamEvent = { type: "finish", finishReason: "stop" };
const toolEvents = (name?: string): StreamEvent[] => [think(), call(name), { type: "finish", finishReason: "tool-calls" }];
const answerEvents: StreamEvent[] = [think(), { type: "text-delta", textDelta: "done" }, finish];

const setup = (responses: GenerateResult[] = [toolStep(), answer()], streamEvents: StreamEvent[][] = [toolEvents(), answerEvents]) => {
  const model = createMockLanguageModel({ capabilities: { tools: true, streaming: true }, responses, streamEvents });
  const seen: string[] = [];
  const generate = model.generate.bind(model);
  const stream = model.stream!.bind(model);
  model.generate = (input) => { seen.push(getReasoningText(input.messages)); return generate(input); };
  model.stream = (input) => { seen.push(getReasoningText(input.messages)); return stream(input); };
  return { model, seen };
};

const tools = { look: tool({ name: "look", schema: z.object({}), execute: () => "ok" }) };
const gated = { look: tool({ name: "look", schema: z.object({}), requiresApproval: true, approvalMode: "interrupt", execute: () => "ok" }) };
const approve = (state: AgentRunState) => state.pendingApprovals.map((approval) => ({
  provider: approval.provider, approvalRequestId: approval.id, approve: true
}));
const hide: GenerationRedaction = { reasoning: "hide" };
const policy = createRedactionPolicy({ rules: [{ pattern: /hunter2/g, replacement: "***" }] });

const collect = async <T>(source: AsyncIterable<T>) => {
  const values: T[] = [];
  for await (const value of source) values.push(value);
  return values;
};
const expectHidden = (value: unknown) => expect(JSON.stringify(value)).not.toMatch(/hidden-thought|sig-123/);

describe("redaction.reasoning", () => {
  it.each<GenerationRedaction>([{}, { output: true }, { reasoning: false }, policy])("is off unless enabled: %o", async (redaction) => {
    const { model } = setup();
    const result = await generateText({ model, prompt: "hi", tools, maxSteps: 3, redaction });
    expect(getReasoningText(result.messages)).toContain("hidden-thought");
    expect(result.steps[0]!.response.rawResponse).toBeDefined();
  });

  it("hides reasoning in generateText output and keeps it for the provider", async () => {
    const { model, seen } = setup();
    const hooked: string[] = [];
    const result = await generateText({
      model, prompt: "hi", tools, maxSteps: 3, redaction: hide,
      onModelStep: ({ response }) => { hooked.push(getReasoningText(response.messages ?? [])); }
    });
    expect(seen).toEqual(["", "hidden-thought"]);
    expect(hooked).toEqual(["hidden-thought", "hidden-thought"]);
    expect(result.text).toBe("done");
    expect(result.steps).toHaveLength(2);
    expectHidden(result);
  });

  it("hides reasoning in stream events and collected output", async () => {
    const { model, seen } = setup();
    const stream = streamText({ model, prompt: "hi", tools, maxSteps: 3, redaction: hide });
    const events = await collect(stream.eventStream);
    expect(seen).toEqual(["", "hidden-thought"]);
    expectHidden(events);
    expectHidden(await stream.collect());
    expect(events.at(-1)).toMatchObject({ type: "finish", scope: "operation" });
  });

  it("masks reasoning with the same policy across fragments", async () => {
    const { model } = setup(
      [{ messages: [{ role: "assistant", parts: [think("pass hunter2")] }], text: "", finishReason: "stop" }],
      [[think("pass hunter"), think("2"), { type: "text-delta", textDelta: "done" }, think("hunter2"), finish]]
    );
    const redaction: GenerationRedaction = { policy, reasoning: "redact" };
    expect(getReasoningText((await generateText({ model, prompt: "hi", redaction })).messages)).toBe("pass ***");
    const stream = streamText({ model, prompt: "hi", redaction });
    const events = await collect(stream.eventStream);
    expect(events.map((event) => event.type)).toEqual(["provider-data", "provider-data", "text-delta", "finish", "finish"]);
    expect(events.filter((event) => event.type === "provider-data").map((event) => getReasoningText({ role: "assistant", parts: [event] })))
      .toEqual(["pass ***", "***"]);
    expect(JSON.stringify(await stream.collect())).not.toMatch(/hunter2|sig-123/);
  });

  it("applies to generateObject", async () => {
    const { model } = setup([answer('{"ok":true}')]);
    const result = await generateObject({ model, prompt: "hi", schema: z.object({ ok: z.boolean() }), mode: "prompted", redaction: hide });
    expect(result.object).toEqual({ ok: true });
    expectHidden(result);
  });

  it("rejects unknown modes before calling the provider", async () => {
    const { model, seen } = setup();
    const redaction = { reasoning: true } as never;
    await expect(generateText({ model, prompt: "hi", redaction })).rejects.toThrow(ValidationError);
    expect(() => streamText({ model, prompt: "hi", redaction })).toThrow(ValidationError);
    await expect(runAgent(createAgent({ model, redaction }), { prompt: "hi" })).rejects.toThrow(ValidationError);
    expect(seen).toEqual([]);
  });

  it("closes the stream when the policy fails on reasoning", async () => {
    const failing = { ...policy, redactText: (value: string) => {
      if (value.includes("hidden")) throw new Error("policy failed");
      return value;
    } };
    const { model } = setup([], [answerEvents]);
    const stream = streamText({ model, prompt: "hi", redaction: { policy: failing, reasoning: "redact" } });
    const events = await collect(stream.eventStream);
    expect(events.at(-1)?.type).toBe("error");
    await expect(stream.collect()).rejects.toThrow("policy failed");
  });

  it.each(["run", "stream"])("keeps stored agent reasoning across approval resume (%s)", async (mode) => {
    const { model, seen } = setup();
    const store = createInMemoryAgentRunStore();
    const agent = createAgent({ model, tools: gated, maxSteps: 3, store, redaction: hide });
    const invoke = async (input: Parameters<typeof runAgent>[1]) => {
      if (mode === "run") return runAgent(agent, input);
      const stream = streamAgent(agent, input);
      expectHidden(await collect(stream.eventStream));
      return stream.collect();
    };
    const waiting = await invoke({ prompt: "hi" });
    expect(waiting.status).toBe("waiting_approval");
    expectHidden(waiting);
    expect(getReasoningText((await store.load(waiting.state.runId))!.messages)).toBe("hidden-thought");

    const resumed = await invoke({ state: JSON.parse(JSON.stringify(waiting.state)), approvals: approve(waiting.state) });
    expect(resumed.status).toBe("completed");
    expect(seen).toEqual(["", "hidden-thought"]);
    expectHidden(resumed);
  });

  it("lets a run override the agent channel", async () => {
    const { model } = setup([answer(), answer()]);
    const agent = createAgent({ model, redaction: hide });
    expectHidden(await runAgent(agent, { prompt: "hi" }));
    expect(getReasoningText((await runAgent(agent, { prompt: "hi", redaction: false })).messages)).toBe("hidden-thought");
  });

  it("keeps subagent reasoning for resume", async () => {
    const parent = setup([toolStep("delegate", { prompt: "go" }), answer()]);
    const child = setup();
    const agent = createAgent({
      model: parent.model, maxSteps: 3, redaction: hide, store: createInMemoryAgentRunStore(),
      subagents: [{ name: "delegate", agent: createAgent({ model: child.model, tools: gated, maxSteps: 3 }) }]
    });
    const waiting = await runAgent(agent, { prompt: "hi" });
    expect(waiting.status).toBe("waiting_approval");
    expectHidden(waiting);
    const resumed = await resumeAgent(agent, { state: waiting.state, approvals: approve(waiting.state) });
    expect(resumed.status).toBe("completed");
    expect(child.seen).toEqual(["", "hidden-thought"]);
    expectHidden(resumed);
  });

  it.each(["run", "stream"])("keeps session reasoning in the Runner (%s)", async (mode) => {
    const { model, seen } = setup();
    const sessionService = createInMemorySessionService();
    const runner = createRunner({
      appName: "app", sessionService, agent: createAgent({ model, tools: gated, maxSteps: 3 }), defaults: { redaction: hide }
    });
    const invoke = async (input: Parameters<typeof runner.run>[0]) => {
      if (mode === "run") return runner.run(input);
      const stream = runner.stream(input);
      expectHidden(await stream.session);
      expectHidden(await collect(stream.eventStream));
      return stream.collect();
    };
    const key = { userId: "u", sessionId: "s" };
    const waiting = await invoke({ ...key, prompt: "hi" });
    expect(waiting.output.status).toBe("waiting_approval");
    expectHidden(waiting);
    const saved = await sessionService.loadSession({ appName: "app", ...key });
    expect(getReasoningText(saved!.lastRunState!.messages)).toBe("hidden-thought");
    const resumed = await invoke({ ...key, approvals: approve(waiting.output.state) });
    expect(resumed.output.status).toBe("completed");
    expect(seen).toEqual(["", "hidden-thought"]);
    expectHidden(resumed);
  });

  it("hides reasoning on the session attached to Runner errors", async () => {
    const { model } = setup([answer()]);
    const runner = createRunner({ appName: "app", sessionService: createInMemorySessionService(), agent: createAgent({ model, redaction: hide }) });
    const key = { userId: "u", sessionId: "s" };
    await runner.run({ ...key, prompt: "hi" });
    model.generate = async () => { throw new Error("boom"); };
    const error = await runner.run({ ...key, prompt: "again" }).catch((caught: unknown) => caught as { session: unknown });
    expect((error as { session: unknown }).session).toBeDefined();
    expectHidden((error as { session: unknown }).session);
  });
});
