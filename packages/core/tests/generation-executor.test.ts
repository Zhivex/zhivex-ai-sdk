import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  createMockLanguageModel,
  generateText,
  ParseError,
  ProviderToolCallError,
  streamObject,
  streamText,
  tool,
  ValidationError
} from "../src/index.js";
import { ToolExecutionSuspendedError } from "../src/tool-execution-suspension.js";
import type { AgentApprovalRequest, GenerateTextOptions, LanguageModel, ModelMessage, StreamEvent } from "../src/types.js";

const usage = { inputTokens: 2, outputTokens: 1, totalTokens: 3 };
const delta = (textDelta: string): StreamEvent => ({ type: "text-delta", textDelta });
const toolCall = (id = "call-1") => ({ id, name: "work", input: {} });
const callEvent = (id?: string): StreamEvent => ({ type: "tool-call", toolCall: toolCall(id) });
const finish = (finishReason: "stop" | "tool-calls" = "stop"): StreamEvent => ({ type: "finish", finishReason, usage });

const collect = async (source: AsyncIterable<StreamEvent>) => {
  const events: StreamEvent[] = [];
  for await (const event of source) events.push(event);
  return events;
};
const finishes = (events: StreamEvent[]) => events.filter((event) => event.type === "finish");
const workTools = (execute: () => unknown = () => "ok", extra = {}) => ({
  work: tool({ name: "work", schema: z.object({}), execute: execute as any, ...extra })
});
const pending: ModelMessage[] = [
  { role: "user", parts: [{ type: "text", text: "go" }] },
  { role: "assistant", parts: [{ type: "tool-call", toolCall: toolCall("a") }, { type: "tool-call", toolCall: toolCall("b") }] }
];
const approval = { id: "child", provider: "zhivex", name: "work" } as unknown as AgentApprovalRequest;

describe("finish event scope", () => {
  it.each([false, {}])("marks each step and the whole operation (redaction: %o)", async (redaction) => {
    const model = createMockLanguageModel({ streamEvents: [[callEvent(), finish("tool-calls")], [delta("done"), finish()]] });
    const stream = streamText({ model, prompt: "go", maxSteps: 2, tools: workTools(), redaction });
    expect(finishes(await collect(stream.eventStream))).toEqual([
      { type: "finish", finishReason: "tool-calls", usage, scope: "step" },
      { type: "finish", finishReason: "stop", usage, scope: "step" },
      { type: "finish", finishReason: "stop", usage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 }, scope: "operation" }
    ]);
  });

  it("overrides a scope supplied by the adapter without mutating its event", async () => {
    const event: StreamEvent = { type: "finish", finishReason: "stop", scope: "operation" };
    const stream = streamText({ model: createMockLanguageModel({ streamEvents: [[event]] }), prompt: "go" });
    expect(finishes(await collect(stream.eventStream)).map((item) => item.scope)).toEqual(["step", "operation"]);
    expect(event.scope).toBe("operation");
  });

  it("marks the only finish of a paused recovery as the operation", async () => {
    const tools = workTools(undefined, { requiresApproval: true, approvalMode: "interrupt" });
    const stream = streamText({ model: createMockLanguageModel(), messages: pending, tools });
    expect(finishes(await collect(stream.eventStream))).toEqual([{ type: "finish", finishReason: "tool-calls", scope: "operation" }]);
  });

  it("keeps the scope on streamObject events", async () => {
    const model = createMockLanguageModel({ streamEvents: [[delta("{}"), finish()]] });
    const stream = streamObject({ model, prompt: "go", schema: z.object({}) });
    const events = await collect(stream.eventStream as AsyncIterable<StreamEvent>);
    expect(finishes(events).map((item) => item.scope)).toEqual(["step", "operation"]);
  });
});

describe("missingFinishMode", () => {
  const truncated = () => createMockLanguageModel({ streamEvents: [[delta("partial")]] });

  it.each([undefined, "ignore" as const])("keeps reporting stop by default (%s)", async (missingFinishMode) => {
    const stream = streamText({ model: truncated(), prompt: "go", missingFinishMode });
    expect(finishes(await collect(stream.eventStream)).map((item) => item.scope)).toEqual(["operation"]);
    expect(await stream.collect()).toMatchObject({ text: "partial", finishReason: "stop" });
  });

  it.each([false, {}])("fails a truncated stream in error mode (redaction: %o)", async (redaction) => {
    const onModelStep = vi.fn();
    const stream = streamText({ model: truncated(), prompt: "go", missingFinishMode: "error", redaction, onModelStep });
    const events = await collect(stream.eventStream);
    expect(finishes(events)).toEqual([]);
    expect(events.at(-1)).toMatchObject({ type: "error", error: expect.any(ParseError) });
    await expect(stream.collect()).rejects.toThrow(/mock\/mock-model.*without a finish event at step 1/);
    expect(onModelStep).not.toHaveBeenCalled();
  });

  it("does not run tools from a truncated later step", async () => {
    const execute = vi.fn(() => "ok");
    const model = createMockLanguageModel({ streamEvents: [[callEvent("a"), finish("tool-calls")], [callEvent("b")]] });
    const stream = streamText({ model, prompt: "go", maxSteps: 3, tools: workTools(execute), missingFinishMode: "error" });
    await expect(stream.collect()).rejects.toThrow(/step 2/);
    expect(execute).toHaveBeenCalledOnce();
  });

  it("accepts complete streams, including events after finish", async () => {
    const model = createMockLanguageModel({ streamEvents: [[delta("a"), finish(), delta("b")]] });
    expect((await streamText({ model, prompt: "go", missingFinishMode: "error" }).collect()).text).toBe("ab");
  });

  it("reports cancellation when an aborted stream ends early", async () => {
    const controller = new AbortController();
    const reason = new Error("cancelled");
    const model: LanguageModel = {
      ...createMockLanguageModel(),
      stream: async () => (async function* () { yield delta("a"); controller.abort(reason); })()
    };
    await expect(streamText({ model, prompt: "go", abortSignal: controller.signal, missingFinishMode: "error" }).collect()).rejects.toBe(reason);
  });

  it.each([undefined, () => undefined])("applies to streamObject (prepareStep: %s)", async (prepareStep) => {
    const model = createMockLanguageModel({ streamEvents: [[delta("{}")]] });
    const stream = streamObject({ model, prompt: "go", schema: z.object({}), missingFinishMode: "error", prepareStep });
    await expect(stream.collect()).rejects.toThrow(/without a finish event/);
  });

  it("rejects unknown values and leaves generateText unaffected", async () => {
    expect(() => streamText({ model: truncated(), prompt: "go", missingFinishMode: "throw" as any })).toThrow(ValidationError);
    const model = createMockLanguageModel({ responses: [{ text: "ok" }] });
    expect((await generateText({ model, prompt: "go", missingFinishMode: "error" })).text).toBe("ok");
  });
});

describe.each(["generate", "stream"] as const)("shared executor (%s)", (mode) => {
  const run = (model: LanguageModel, options: object) => {
    const input = { ...options, model } as GenerateTextOptions;
    return mode === "generate" ? generateText(input) : streamText(input).collect();
  };
  const batch: ModelMessage[] = [pending[1]!];
  const model = () => createMockLanguageModel({
    responses: [{ messages: batch, finishReason: "tool-calls" }],
    streamEvents: [[callEvent("a"), callEvent("b"), finish("tool-calls")]]
  });
  const suspending = (completed: number) => {
    let count = 0;
    return workTools(() => {
      if (count++ < completed) return "ok";
      throw new ToolExecutionSuspendedError([approval]);
    });
  };

  it.each([
    ["a new step", { prompt: "go" }, 1],
    ["a new step", { prompt: "go" }, 0],
    ["recovery", { messages: pending }, 1],
    ["recovery", { messages: pending }, 0]
  ])("pauses %s on suspension (%#)", async (_name, source, completed) => {
    const onToolExecutionComplete = vi.fn();
    const output = await run(model(), { ...source, maxSteps: 2, tools: suspending(completed), onToolExecutionComplete });
    expect(output.finishReason).toBe("tool-calls");
    expect(output.approvalRequests).toEqual([approval]);
    expect(output.toolResults).toHaveLength(completed);
    expect(output.messages.filter((message) => message.role === "tool")).toHaveLength(completed);
    expect(onToolExecutionComplete).toHaveBeenCalledTimes(completed);
  });

  it("marks provider tool-call errors after tool effects", async () => {
    const error = new ProviderToolCallError({ provider: "mock", diagnosticCode: "X", reason: "invalid_json", retryable: true });
    const failing: LanguageModel = {
      ...createMockLanguageModel(),
      generate: async () => { throw error; },
      stream: async () => { throw error; }
    };
    await expect(run(failing, { messages: pending, tools: workTools() })).rejects.toMatchObject({ effectsPossible: true, retryable: false });
    await expect(run(failing, { prompt: "go" })).rejects.toMatchObject({ effectsPossible: false });
  });
});
