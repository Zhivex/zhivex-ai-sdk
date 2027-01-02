import { describe, expect, it } from "vitest";
import type { AgentStreamEvent, JsonValue } from "@zhivex-ai/core";
import { collectAgUiEvents, toAgUiEvents, type AgUiEvent } from "../src/index.js";

const options = { threadId: "thread-1", runId: "run-1", now: () => 1 };
const data = (value: JsonValue): AgentStreamEvent => ({ type: "provider-data", provider: "openai", data: value });
const approval = { kind: "local-tool" as const, provider: "zhivex", id: "a1", name: "deploy", arguments: "{\"x\":1}", rawData: { secret: "hidden" } };
const finish = (status: "waiting_approval" | "failed"): AgentStreamEvent => ({
  type: "agent-run-finish",
  status,
  state: {
    schemaVersion: 1, runId: "run-1", provider: "mock", modelId: "m", status,
    messages: [], steps: [], toolResults: [], currentStep: 1, maxSteps: 3, outputText: "",
    pendingApprovals: status === "waiting_approval" ? [approval] : []
  }
} as AgentStreamEvent);

const reasoning: AgentStreamEvent[] = [
  data({ type: "reasoning_summary", reasoningContent: "Let me " }),
  data({ type: "signature_delta", signature: "sig" }),
  data({ type: "reasoning_summary", reasoningContent: "think" }),
  data({ type: "reasoning", id: "r1", summary: [{ type: "summary_text", text: "Let me think" }], encrypted_content: "cipher" }),
  { type: "text-delta", textDelta: "Done" }
];

describe("AG-UI reasoning", () => {
  it("stays off by default", async () => {
    const events: AgUiEvent[] = await collectAgUiEvents(reasoning, options);
    expect(JSON.stringify(events)).not.toContain("think");
    expect(events.filter((event) => event.type === "CUSTOM")).toHaveLength(4);
  });

  it("emits one reasoning span and no opaque data", async () => {
    const events = await collectAgUiEvents(reasoning, { ...options, includeReasoning: true });
    expect(events.map((event) => event.type)).toEqual([
      "RUN_STARTED", "REASONING_START", "REASONING_MESSAGE_START", "REASONING_MESSAGE_CONTENT",
      "REASONING_MESSAGE_CONTENT", "REASONING_MESSAGE_END", "REASONING_END",
      "TEXT_MESSAGE_START", "TEXT_MESSAGE_CONTENT", "TEXT_MESSAGE_END", "RUN_FINISHED"
    ]);
    expect(events[2]).toMatchObject({ role: "reasoning", messageId: "msg_2" });
    expect(events[5]).toMatchObject({ messageId: "msg_2" });
    expect(events[6]).toMatchObject({ messageId: "msg_1" });
    expect(JSON.stringify(events)).not.toMatch(/sig|cipher/);
  });

  it("closes an open span at the end of the stream", async () => {
    const types: string[] = [];
    for await (const event of toAgUiEvents(reasoning.slice(0, 1), { ...options, includeReasoning: true })) types.push(event.type);
    expect(types.slice(-3)).toEqual(["REASONING_MESSAGE_END", "REASONING_END", "RUN_FINISHED"]);
  });
});

describe("AG-UI public projection", () => {
  it("matches the default mapping for ordinary events", async () => {
    const events: AgentStreamEvent[] = [
      { type: "agent-run-start", currentStep: 1, maxSteps: 3 },
      { type: "agent-step-start", stepIndex: 0 },
      { type: "text-delta", textDelta: "Hi" },
      { type: "tool-call", toolCall: { id: "c1", name: "t", input: {} } },
      { type: "tool-result", toolResult: { toolCallId: "c1", toolName: "t", output: 1, isError: false } },
      { type: "agent-step-finish", step: { index: 0, status: "completed", startedAt: 1, finishedAt: 2 } },
      { type: "finish", finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } },
      finish("waiting_approval")
    ];
    const expected = await collectAgUiEvents(events, options);
    expect(await collectAgUiEvents(events, { ...options, projection: "public" })).toEqual(expected);
    expect(await collectAgUiEvents(events, { ...options, projection: "full" })).toEqual(expected);
  });

  it("drops reasoning and replaces errors", async () => {
    const events = await collectAgUiEvents([
      ...reasoning,
      { type: "tool-result", toolResult: { toolCallId: "c1", toolName: "t", error: { message: "db password" }, isError: true } },
      { type: "error", error: new Error("internal host") },
      finish("failed")
    ], { ...options, includeReasoning: true, projection: "public" });
    expect(JSON.stringify(events)).not.toMatch(/think|REASONING|db password|internal host/);
    expect(events.at(-1)).toMatchObject({ type: "RUN_ERROR", message: "The request could not be completed.", code: "failed" });
  });

  it.each([new Error("boom"), "boom"])("turns a thrown failure into RUN_ERROR", async (failure) => {
    async function* source(): AsyncGenerator<AgentStreamEvent> {
      yield { type: "text-delta", textDelta: "Hi" };
      throw failure;
    }
    const events = await collectAgUiEvents(source(), { ...options, projection: { errorMessage: "Unavailable" } });
    expect(events.at(-1)).toMatchObject({ type: "RUN_ERROR", message: "Unavailable" });
  });

  it("includes approval arguments only on request", async () => {
    const events = await collectAgUiEvents([finish("waiting_approval")], { ...options, projection: { includeApprovalArguments: true } });
    expect(events.at(-1)).toMatchObject({ outcome: { interrupts: [{ metadata: { arguments: "{\"x\":1}" } }] } });
    expect(JSON.stringify(events)).not.toContain("hidden");
  });
});
