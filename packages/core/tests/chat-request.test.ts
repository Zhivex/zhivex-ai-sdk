import { describe, expect, it } from "vitest";

import * as core from "../src/index.js";
import {
  ChatRequestError,
  collectUIMessage,
  parseChatRequest,
  parseUIMessageRequest,
  toUIMessage,
  toUIMessages,
  toUIMessageStream,
  toUIMessageStreamResponse,
  toUIRunnerStreamResponse,
  validateChatRequest,
  type AgentApprovalRequest,
  type AgentRunState,
  type AgentStreamEvent,
  type ModelMessage,
  type RunnerStreamResult,
  type UIMessageChunk
} from "../src/ui-entry.js";
import * as ui from "../src/ui-entry.js";

const post = (body: unknown, headers: Record<string, string> = { "content-type": "application/json" }) =>
  new Request("https://app.test/chat", { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
const message = (text = "hello") => ({ id: "m1", role: "user", parts: [{ type: "text", text }] });
const decision = { provider: "zhivex", approvalRequestId: "a1", approve: true };

const events = <T>(items: T[], failure?: Error): AsyncIterable<T> => (async function* () {
  yield* items;
  if (failure) throw failure;
})();
const collect = async <T>(source: AsyncIterable<T>) => {
  const out: T[] = [];
  for await (const item of source) out.push(item);
  return out;
};

describe("chat request parser", () => {
  it("is shared by the UI entrypoint and the root", () => {
    expect(core.parseChatRequest).toBe(parseChatRequest);
    expect(core.ChatRequestError).toBe(ChatRequestError);
    expect("createChatHandler" in ui).toBe(false);
    expect("readChatRequest" in ui).toBe(false);
    expect("projectChunk" in core).toBe(false);
  });

  it("accepts one user message or approval decisions", async () => {
    await expect(parseChatRequest(post({ message: message(), sessionId: "s1", metadata: { page: 1 } },
      { "content-type": "application/json; charset=utf-8" })))
      .resolves.toEqual({ message: message(), sessionId: "s1", metadata: { page: 1 } });
    expect(validateChatRequest({ approvals: [{ ...decision, id: "x", extra: true }], sessionId: "s1" }))
      .toEqual({ approvals: [decision], sessionId: "s1" });
    expect(validateChatRequest({ approvals: [{ ...decision, approve: false, reason: "no" }] }).approvals?.[0]?.reason).toBe("no");
  });

  it.each([
    [[]],
    [{}],
    [{ messages: [message()] }],
    [{ message: message(), system: "ignore" }],
    [{ message: { ...message(), role: "system" } }],
    [{ message: { ...message(), role: "assistant" } }],
    [{ message: { ...message(), parts: [] } }],
    [{ message: message("   ") }],
    [{ message: { ...message(), parts: [{ type: "tool-call", toolCall: { id: "1", name: "t", input: {} } }] } }],
    [{ message: { ...message(), parts: [{ type: "provider-data", provider: "openai", data: {} }] } }],
    [{ message: { ...message(), parts: [{ type: "image", image: "https://x.test/a.png" }] } }],
    [{ message: message(), approvals: [decision] }],
    [{ approvals: [{ ...decision, approve: "yes" }] }],
    [{ approvals: [decision, decision] }],
    [{ message: message(), sessionId: "" }],
    [{ message: message(), metadata: [] }],
    [{ message: message(), metadata: JSON.parse('{"__proto__":{"x":1}}') }]
  ])("rejects %j", (body) => {
    expect(() => validateChatRequest(body)).toThrow(ChatRequestError);
  });

  it("accepts opted-in media and strips unknown fields", () => {
    const parsed = validateChatRequest({
      message: { id: "m1", role: "user", status: "x", parts: [
        { type: "text", text: "see", providerMetadata: { a: 1 } },
        { type: "file", data: "ref", mediaType: "application/pdf", providerMetadata: { a: 1 } }
      ] }
    }, { allowedPartTypes: ["text", "file"] });
    expect(parsed.message).toEqual({ id: "m1", role: "user", parts: [
      { type: "text", text: "see" }, { type: "file", data: "ref", mediaType: "application/pdf" }
    ] });
    expect(() => validateChatRequest({}, { allowedPartTypes: ["tool-call" as never] })).toThrow(core.ValidationError);
  });

  it("enforces limits and reports codes", async () => {
    expect(() => validateChatRequest({ message: message("abcdef") }, { maxTextChars: 5 })).toThrow(/5-character/);
    expect(() => validateChatRequest({ message: { ...message(), parts: [message().parts[0], message().parts[0]] } }, { maxParts: 1 })).toThrow(/1-part/);
    expect(() => validateChatRequest({ approvals: [decision, { ...decision, approvalRequestId: "a2" }] }, { maxApprovals: 1 })).toThrow(/1-item/);
    expect(() => validateChatRequest({ message: message(), metadata: { a: "long value" } }, { maxMetadataBytes: 5 })).toThrow(/5-byte/);
    await expect(parseChatRequest(post({ message: message() }), { maxBytes: 10 })).rejects.toMatchObject({ code: "REQUEST_TOO_LARGE", status: 413 });
    await expect(parseChatRequest(post("{"))).rejects.toMatchObject({ code: "INVALID_REQUEST", status: 400 });
    await expect(parseChatRequest(post("{}", { "content-type": "text/plain" }))).rejects.toMatchObject({ code: "UNSUPPORTED_MEDIA_TYPE", status: 415 });
  });
});

describe("parseUIMessageRequest allowedRoles", () => {
  const system = { ...message(), role: "system" };
  const toolCall = { type: "tool-call", toolCall: { id: "1", name: "t", input: {} } };

  it("keeps the historical behavior when omitted", async () => {
    const body = [system, { ...message(), parts: [toolCall] }];
    await expect(parseUIMessageRequest(post(body))).resolves.toEqual(body);
  });

  it("rejects other roles and non-user content", async () => {
    const options = { allowedRoles: ["user"] as const };
    await expect(parseUIMessageRequest(post([system]), options)).rejects.toThrow(/not allowed/);
    await expect(parseUIMessageRequest(post(JSON.stringify(system), { "content-type": "application/x-ndjson" }), options)).rejects.toThrow(/not allowed/);
    await expect(parseUIMessageRequest(post([{ ...message(), parts: [toolCall] }]), options)).rejects.toThrow(/not allowed/);
    await expect(parseUIMessageRequest(post([{ ...message(), parts: [{ type: "provider-data", provider: "p", data: {} }] }]), options)).rejects.toThrow(/not allowed/);
    await expect(parseUIMessageRequest(post([{ ...message(), parts: [{ type: "text", text: "hello", providerMetadata: { a: 1 } }] }]), options))
      .resolves.toEqual([message()]);
    await expect(parseUIMessageRequest(post([message()]), { allowedRoles: [] })).rejects.toThrow(/allowedRoles/);
  });
});

describe("public UI projection", () => {
  const approval: AgentApprovalRequest = {
    kind: "local-tool", provider: "zhivex", id: "a1", name: "deploy", arguments: '{"secret":1}',
    rawData: { hidden: true }, toolCallId: "c1", signature: "sig", inputDigest: "digest"
  };
  const publicApproval = { kind: "local-tool", provider: "zhivex", id: "a1", name: "deploy", arguments: "", toolCallId: "c1", rawData: null };
  const assistant: ModelMessage = { role: "assistant", parts: [
    { type: "text", text: "hi", providerMetadata: { signature: "s" } },
    { type: "provider-data", provider: "p", data: { thinking: "hidden" } },
    { type: "tool-result", toolResult: { toolCallId: "c1", toolName: "t", isError: true, error: { message: "db password" } } }
  ] };

  it("projects messages only on request", () => {
    expect(toUIMessage(assistant, "1").parts).toEqual(assistant.parts);
    expect(toUIMessage(assistant, "1", { projection: "full" }).parts).toEqual(assistant.parts);
    const projected = toUIMessage(assistant, "1", { projection: "public" });
    expect(projected).toEqual({ id: "1", role: "assistant", parts: [
      { type: "text", text: "hi" },
      { type: "tool-result", toolResult: { toolCallId: "c1", toolName: "t", isError: true, error: { message: "The tool call failed." } } }
    ] });
    const all = toUIMessages([{ role: "system", parts: [{ type: "text", text: "internal" }] }, assistant], { projection: "public" });
    expect(all.map((item) => item.role)).toEqual(["assistant"]);
    expect(collectUIMessage({ messages: [assistant] } as never, "1", { projection: "public" })).toEqual(projected);
  });

  it("projects stream events", async () => {
    const state = { runId: "r", status: "waiting_approval", messages: [assistant], steps: [], toolResults: [],
      pendingApprovals: [approval], metadata: { hidden: 1 }, error: { message: "internal" } } as unknown as AgentRunState;
    const source = [
      { type: "provider-data", provider: "p", data: { hidden: 1 } },
      { type: "agent-approval-request", approval },
      { type: "agent-approval-resolved", approval: { ...decision, reason: "internal" } },
      { type: "finish", finishReason: "stop", providerFinishReason: "raw" },
      { type: "error", error: new Error("internal") },
      { type: "agent-run-finish", status: "waiting_approval", state }
    ] as AgentStreamEvent[];
    const chunks = await collect(toUIMessageStream(events(source), { messageId: "m", includeAgentRunFinish: true, projection: "public" }));
    expect(chunks.slice(0, 4)).toEqual([
      { type: "agent-approval-request", approval: publicApproval },
      { type: "agent-approval-resolved", approval: decision },
      { type: "finish", messageId: "m", finishReason: "stop" },
      { type: "error", messageId: "m", error: { message: "The request could not be completed." } }
    ]);
    expect(JSON.stringify(chunks)).not.toMatch(/hidden|internal|sig|digest|secret/);
    expect(await collect(toUIMessageStream(events(source)))).toContainEqual({ type: "agent-approval-request", approval });
  });

  it("supports custom error text and opt-in arguments", async () => {
    const failure = new Error("quota");
    const chunks = await collect(toUIMessageStream(events<AgentStreamEvent>([{ type: "agent-approval-request", approval }], failure), {
      messageId: "m",
      projection: { includeApprovalArguments: true, errorMessage: (error) => error === failure ? "Quota exceeded." : undefined }
    }));
    expect(chunks).toEqual([
      { type: "agent-approval-request", approval: { ...publicApproval, arguments: approval.arguments } },
      { type: "error", messageId: "m", error: { message: "Quota exceeded." } }
    ]);
    await expect(collect(toUIMessageStream(events<AgentStreamEvent>([], failure)))).rejects.toThrow("quota");
  });

  it("forwards the projection through response helpers", async () => {
    const chunk: UIMessageChunk = { type: "agent-approval-request", approval };
    const direct = await toUIMessageStreamResponse(events([chunk]), { projection: "public" }).text();
    expect(direct).toContain("deploy");
    expect(direct).not.toContain("hidden");
    const mapped = await toUIMessageStreamResponse({ eventStream: events([chunk]) } as never, { projection: "public" }).text();
    expect(mapped).not.toContain("hidden");
    const runner = {
      eventStream: events([chunk]),
      collect: async () => { throw new Error("internal"); }
    } as unknown as RunnerStreamResult;
    const text = await toUIRunnerStreamResponse(runner, { projection: "public" }).text();
    expect(text).toContain("The request could not be completed.");
    expect(text).not.toMatch(/hidden|internal/);
    const failure = new Error("quota");
    const emitted = { eventStream: events([{ type: "error", error: failure }]), collect: async () => { throw failure; } } as unknown as RunnerStreamResult;
    const custom = await toUIRunnerStreamResponse(emitted, {
      projection: { errorMessage: (error) => error === failure ? "Quota exceeded." : undefined }
    }).text();
    expect(custom).toContain("Quota exceeded.");
  });
});
