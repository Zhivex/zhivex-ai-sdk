import { describe, expect, it } from "vitest";
import { z } from "zod";
import * as core from "../src/index.js";
import {
  createAgent, createMockLanguageModel, createRedactionPolicy, generateText, streamAgent, streamText,
  toUIMessage, toUIMessageStream, tool, ValidationError
} from "../src/index.js";
import {
  createReasoningReader, getReasoning, getReasoningText, readReasoning, redactReasoning
} from "../src/experimental-entry.js";
import type { AgentRunState, ContentPart, JsonValue, ModelMessage, StreamEvent } from "../src/types.js";

type ProviderPart = Extract<ContentPart, { type: "provider-data" }>;
const data = (provider: string, value: unknown): ProviderPart => ({ type: "provider-data", provider, data: value as JsonValue });
const text = (value: string): ContentPart => ({ type: "text", text: value });
const assistant = (...parts: ContentPart[]): ModelMessage => ({ role: "assistant", parts });
const delta = (value: string, provider = "deepseek") => data(provider, { type: "reasoning_content", reasoningContent: value });
const item = (id: string | undefined, value: string) => ({
  type: "reasoning", ...(id ? { id } : {}), summary: [{ type: "summary_text", text: value }], encrypted_content: "cipher"
});

const collect = async <T>(source: AsyncIterable<T>) => {
  const values: T[] = [];
  for await (const value of source) values.push(value);
  return values;
};
async function* iterate<T>(values: T[]) { yield* values; }

const shapes: Array<[string, ProviderPart, string, string]> = [
  ["chat completions", delta("why"), "why", "text"],
  ["qwen summary", data("qwen", { type: "reasoning_summary", reasoningContent: "why" }), "why", "summary"],
  ["qwen encrypted", data("qwen", { type: "encrypted_content", encryptedContent: "cipher" }), "", "redacted"],
  ["ollama", data("ollama", { type: "thinking", thinking: "why" }), "why", "text"],
  ["anthropic", data("anthropic", { type: "thinking", thinking: "why", signature: "sig" }), "why", "text"],
  ["anthropic omitted", data("anthropic", { type: "thinking", thinking: "", signature: "sig" }), "", "redacted"],
  ["anthropic redacted", data("anthropic", { type: "redacted_thinking", data: "cipher" }), "", "redacted"],
  ["bedrock", data("bedrock", { type: "reasoning_content", replay: true, reasoningText: { text: "why", signature: "sig" } }), "why", "text"],
  ["bedrock redacted", data("bedrock", { type: "reasoning_content", replay: true, redactedContent: "cipher" }), "", "redacted"],
  ["bedrock delta", data("bedrock", { type: "reasoning_delta", text: "why" }), "why", "text"],
  ["responses summary", data("openai", item("rs_1", "why")), "why", "summary"],
  ["responses content", data("xai", { type: "reasoning", id: "rs_1", summary: [], content: [{ type: "reasoning_text", text: "why" }] }), "why", "text"],
  ["responses encrypted", data("azure-openai", { type: "reasoning", id: "rs_1", encrypted_content: "cipher" }), "", "redacted"],
  ["responses output", data("openai", { type: "responses_output", items: [item("rs_1", "why")] }), "why", "summary"],
  ["vertex inline", data("vertex", { type: "vertex_inline_thinking", content: "\n<think>\nwhy\n</think>" }), "why", "text"],
  ["interaction step", data("gemini", { event_type: "step.start", step: { type: "thought", summary: [{ type: "text", text: "why" }] } }), "why", "summary"],
  ["interaction delta", data("gemini", { event_type: "step.delta", delta: { type: "thought_summary", content: { type: "text", text: "why" } } }), "why", "summary"],
  ["interaction snapshot", data("vertex", { event_type: "interaction.completed", interaction: { steps: [{ type: "thought", summary: [{ type: "text", text: "why" }] }] } }), "why", "summary"],
  ["legacy interaction", data("gemini", { event_type: "interaction.complete", outputs: [{ type: "thought", summary: "why" }] }), "why", "summary"],
  ["ai sdk part", data("ai-sdk", { type: "ui-part", part: { type: "reasoning", text: "why" } }), "why", "text"],
  ["ai sdk file", data("ai-sdk", { type: "ui-part", part: { type: "reasoning-file", url: "cipher" } }), "", "redacted"]
];

describe("reasoning reader", () => {
  it.each(shapes)("reads %s without exposing opaque data", (_name, part, expected, kind) => {
    const before = structuredClone(part);
    const result = readReasoning(part);
    expect(result).toMatchObject({ provider: part.provider, text: expected, kind });
    expect(JSON.stringify(result)).not.toMatch(/cipher|sig/);
    expect(part).toEqual(before);
  });

  it.each([
    text("hello"),
    data("openai", { responseId: "r1" }),
    data("openai", { type: "responses_output", items: [{ type: "message" }] }),
    data("anthropic", { type: "text", text: "commentary" }),
    data("ai-sdk", { type: "ui-part", part: { type: "data-x" } }),
    data("gemini", { event_type: "step.delta", delta: { type: "text", text: "x" } }),
    data("custom", "plain")
  ])("ignores unrelated content %#", (part) => {
    expect(readReasoning(part)).toBeUndefined();
  });

  it("merges streamed fragments and keeps separate blocks", () => {
    const message = assistant(
      data("anthropic", { type: "thinking", thinking: "", signature: "" }),
      data("anthropic", { type: "thinking_delta", thinking: "one " }),
      data("anthropic", { type: "thinking_delta", thinking: "two" }),
      data("anthropic", { type: "signature_delta", signature: "sig" }),
      data("anthropic", { type: "thinking", thinking: "three", signature: "sig" }),
      text("answer"),
      data("qwen", { type: "encrypted_content", encryptedContent: "c" }),
      data("qwen", { type: "reasoning_summary", reasoningContent: "four" })
    );
    expect(getReasoning(message)).toEqual([
      { provider: "anthropic", text: "one two", kind: "text", partIndex: 0 },
      { provider: "anthropic", text: "three", kind: "text", partIndex: 4 },
      { provider: "qwen", text: "four", kind: "summary", partIndex: 6 }
    ]);
    expect(getReasoningText([message, assistant(delta("five"))])).toBe("one two\n\nthree\n\nfour\n\nfive");
  });

  it("does not repeat reasoning that a provider sends twice", () => {
    expect(getReasoningText(assistant(
      data("openai", item("a", "A")), data("openai", item("b", "B")),
      data("openai", { type: "responses_output", items: [item("a", "A"), item("b", "B")] })
    ))).toBe("A\n\nB");
    expect(readReasoning(data("openai", { type: "responses_output", items: [item("a", "A"), item("b", "B")] }))?.text).toBe("A\n\nB");
    expect(getReasoningText(assistant(
      data("openai", item(undefined, "A")),
      data("openai", { type: "responses_output", items: [{ ...item(undefined, "A"), status: "completed" }] })
    ))).toBe("A");
    expect(getReasoningText(assistant(
      text("answer"), data("qwen", { type: "reasoning_summary", reasoningContent: "A" }),
      data("qwen", item("a", "A")), data("qwen", item("b", "B"))
    ))).toBe("A");
    expect(getReasoningText(assistant(
      data("bedrock", { type: "reasoning_delta", text: "A" }),
      data("bedrock", { type: "reasoning_content", replay: true, reasoningText: { text: "A" } }),
      data("bedrock", { type: "reasoning_content", replay: true, reasoningText: { text: "B" } })
    ))).toBe("A\n\nB");
    expect(getReasoning(assistant(
      data("gemini", { event_type: "step.start", step: { type: "thought" } }),
      data("gemini", { event_type: "step.delta", delta: { type: "thought_summary", content: { type: "text", text: "A" } } }),
      data("gemini", { event_type: "step.delta", delta: { type: "thought_signature", signature: "s" } }),
      data("gemini", { event_type: "interaction.completed", interaction: { steps: [{ type: "thought", summary: [{ text: "A" }] }] } })
    ))).toEqual([{ provider: "gemini", text: "A", kind: "summary", partIndex: 0 }]);
  });

  it("resets duplicate tracking between steps", () => {
    const reader = createReasoningReader();
    expect(reader.read(delta("A", "qwen"))?.text).toBe("A");
    expect(reader.read(data("qwen", item("a", "A")))).toBeUndefined();
    expect(reader.read({ type: "finish" })).toBeUndefined();
    expect(reader.read(data("qwen", item("b", "B")))).toEqual({ provider: "qwen", text: "B", kind: "summary", id: "b" });
  });

  it("stays off the package root", () => {
    expect("readReasoning" in core).toBe(false);
    expect(core.getApiStability("redactReasoning")?.stability).toBe("experimental");
  });
});

describe("redactReasoning", () => {
  it.each(shapes)("hides %s", (_name, part) => {
    const [message] = redactReasoning([assistant(part, text("ok"))]);
    expect(getReasoning(message!)).toEqual([]);
    expect(JSON.stringify(message)).not.toMatch(/why|cipher|sig/);
    expect(message!.parts.at(-1)).toEqual(text("ok"));
  });

  it("keeps unrelated provider data and strips nested copies", () => {
    const other = data("openai", { responseId: "r1" });
    const [message] = redactReasoning([assistant(
      other,
      data("openai", { type: "responses_output", items: [item("a", "why"), { type: "message" }] }),
      data("deepseek", { type: "logprobs", logprobs: { content: [], reasoning_content: [{ token: "why" }] } })
    )]);
    expect(message!.parts).toEqual([
      other,
      data("openai", { type: "responses_output", items: [{ type: "message" }] }),
      data("deepseek", { type: "logprobs", logprobs: { content: [] } })
    ]);
  });

  it("masks readable reasoning with the policy across fragments", async () => {
    const policy = createRedactionPolicy({ rules: [{ pattern: /hunter2/g, replacement: "***" }] });
    const parts = [delta("pass hunter"), delta("2 ok"), data("qwen", { type: "encrypted_content", encryptedContent: "cipher" })];
    const [message] = redactReasoning([assistant(...parts)], { reasoning: "redact", policy });
    expect(message!.parts).toEqual([delta("pass *** ok")]);
    const events = await collect(redactReasoning(iterate<StreamEvent>([
      ...parts,
      { type: "agent-run-update" } as never,
      delta("hunter2", "kimi"),
      { type: "text-delta", textDelta: "done" },
      delta("tail")
    ]), { reasoning: "redact", policy }));
    expect(events.filter((event) => event.type === "provider-data")).toEqual([
      delta("pass *** ok"), delta("***", "kimi"), delta("tail")
    ]);
  });

  it("honors false and rejects unknown input", () => {
    const messages = [assistant(delta("why"))];
    expect(redactReasoning(messages, { reasoning: false })).toBe(messages);
    expect(() => redactReasoning(messages, { reasoning: "mask" as never })).toThrow(ValidationError);
    expect(() => redactReasoning(null as never)).toThrow(ValidationError);
    expect(() => redactReasoning({ output: {} } as never)).toThrow(ValidationError);
    expect(() => redactReasoning({ session: Promise.resolve(), eventStream: iterate([]), collect: async () => ({}) } as never))
      .toThrow(ValidationError);
    expect(redactReasoning({ message: messages[0], rawResponse: { r: "why" } })).toEqual({ message: assistant() });
  });

  it("cleans generateText output while the provider still receives reasoning", async () => {
    const model = createMockLanguageModel({
      capabilities: { tools: true },
      responses: [
        { messages: [assistant(delta("why"), { type: "tool-call", toolCall: { id: "c1", name: "look", input: {} } })], finishReason: "tool-calls", rawResponse: "why" },
        { messages: [assistant(delta("why"), text("done"))], text: "done", finishReason: "stop" }
      ]
    });
    const seen: string[] = [];
    const generate = model.generate.bind(model);
    model.generate = (input) => { seen.push(getReasoningText(input.messages)); return generate(input); };
    const result = await generateText({
      model, prompt: "hi", maxSteps: 3, redaction: {},
      tools: { look: tool({ name: "look", schema: z.object({}), execute: () => "ok" }) }
    });
    expect(seen).toEqual(["", "why"]);
    const clean = redactReasoning(result);
    expect(JSON.stringify(clean)).not.toContain("why");
    expect(clean.text).toBe("done");
    expect(getReasoningText(result.messages)).toBe("why\n\nwhy");
  });

  it("cleans live and collected streamText output", async () => {
    const model = createMockLanguageModel({
      capabilities: { streaming: true },
      streamEvents: [[delta("why"), { type: "text-delta", textDelta: "done" }, { type: "finish", finishReason: "stop" }]]
    });
    const stream = redactReasoning(streamText({ model, prompt: "hi" }));
    const events = await collect(stream.eventStream);
    expect(events.some((event) => event.type === "provider-data")).toBe(false);
    expect(JSON.stringify(await stream.collect())).not.toContain("why");
    expect(stream.cancel).toBeTypeOf("function");
  });

  it("cleans agent events and nested state", async () => {
    const agent = createAgent({
      model: createMockLanguageModel({
        capabilities: { streaming: true },
        streamEvents: [[delta("why"), { type: "text-delta", textDelta: "done" }, { type: "finish", finishReason: "stop" }]]
      })
    });
    const raw = streamAgent(agent, { prompt: "hi" });
    const stream = redactReasoning(raw);
    const events = await collect(stream.eventStream);
    expect(JSON.stringify(events)).not.toContain("why");
    expect(JSON.stringify(await stream.collect())).not.toContain("why");
    const { state } = await raw.collect();
    expect(getReasoningText(state.messages)).toBe("why");
    const nested = {
      ...state,
      childRuns: [{ runId: "c", childRuns: [{ runId: "d", resumeState: state }] }],
      handoff: { id: "h", contextMessages: state.messages }
    } as unknown as AgentRunState;
    expect(JSON.stringify(redactReasoning(nested))).not.toContain("why");
  });

  it("accepts UI chunks", async () => {
    const chunks = await collect(redactReasoning(toUIMessageStream(iterate<StreamEvent>([delta("why"), { type: "text-delta", textDelta: "ok" }]))));
    expect(chunks.map((chunk) => chunk.type)).toEqual(["text-delta"]);
  });
});

describe("public projection and reasoning", () => {
  it.each(shapes)("omits %s", async (_name, part) => {
    expect(getReasoning(toUIMessage(assistant(part, text("ok")), "m", { projection: "public" }))).toEqual([]);
    const chunks = await collect(toUIMessageStream(iterate<StreamEvent>([part]), { projection: "public" }));
    expect(chunks).toEqual([]);
  });
});
