import { describe, expect, it, vi } from "vitest";
import type { ContentPart, JsonValue, RunnerStreamResult } from "@zhivex-ai/core";
import {
  ChatRequestError, createAISDKUIChatTransport, encodeZhivexApprovalId, fromAISDKUIMessage, getChatServerErrorCode,
  parseAISDKChatRequest, parseAISDKUIMessageRequest, toAISDKUIMessage, toAISDKUIMessageStream,
  toAISDKUIMessageStreamResponse, toAISDKUIMessages, toAISDKUIRunnerStreamResponse,
  type AISDKUIMessage, type AISDKUIStreamOptions
} from "../src/compat.js";
import type { ChatStreamChunk } from "../src/types.js";

const thinking = { type: "thinking", thinking: "pondering", signature: "sig-1" };
const legacy = { type: "reasoning_content", reasoningContent: "old" };
const container = { type: "responses_output", items: [{ type: "reasoning", id: "r", summary: [{ type: "summary_text", text: "nested" }] }, { type: "message" }] };
const part = (data: JsonValue, provider = "p"): ContentPart => ({ type: "provider-data", provider, data });
const chunk = (data: JsonValue): ChatStreamChunk => ({ type: "provider-data", messageId: "m", role: "assistant", provider: "p", data });
const text: ChatStreamChunk = { type: "text-delta", messageId: "m", role: "assistant", textDelta: "Answer" };
async function* stream<T>(values: T[]) { yield* values; }
async function* broken(): AsyncGenerator<ChatStreamChunk> { yield text; throw new Error("secret"); }
const collect = async <T>(source: AsyncIterable<T>) => { const out: T[] = []; for await (const v of source) out.push(v); return out; };
const map = (chunks: ChatStreamChunk[], options?: AISDKUIStreamOptions) => collect(toAISDKUIMessageStream(stream(chunks), options));
const convert = (parts: ContentPart[], options?: Parameters<typeof toAISDKUIMessage>[2]) =>
  toAISDKUIMessage({ role: "assistant", parts }, "m", options).parts;
const post = (body: unknown, type = "application/json") =>
  new Request("http://test/chat", { method: "POST", headers: { "content-type": type }, body: typeof body === "string" ? body : JSON.stringify(body) });
const user: AISDKUIMessage = { id: "u1", role: "user", parts: [{ type: "text", text: "Hi" }] };
const send = async (transport: ReturnType<typeof createAISDKUIChatTransport>) => {
  const reader = (await transport.sendMessages({ chatId: "c", trigger: "submit-message", messageId: undefined, messages: [user], abortSignal: undefined })).getReader();
  const out: unknown[] = [];
  for (;;) { const next = await reader.read(); if (next.done) return out; out.push(next.value); }
};
const sse = (chunks: ChatStreamChunk[]) => new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });

describe("compat reasoning", () => {
  const parts = [part(thinking), { type: "text" as const, text: "Answer" }, part(legacy), part(container, "o")];

  it("keeps the legacy default", async () => {
    expect(convert(parts).filter((p) => p.type === "reasoning")).toEqual([{ type: "reasoning", text: "old", state: "done" }]);
    expect((await map([chunk(thinking)])).map((c) => c.type)).toEqual(["start", "data-zhivex-event", "finish"]);
  });

  it("shows every shape", async () => {
    const shown = convert(parts, { reasoning: "show", providerData: "preserve" });
    expect(shown.filter((p) => p.type === "reasoning").map((p) => (p as { text: string }).text)).toEqual(["pondering", "old", "nested"]);
    expect(JSON.stringify(shown)).not.toContain("sig-1");
    const file = { type: "reasoning-file", mediaType: "image/png", url: "https://x/y" };
    expect(convert([part({ type: "ui-part", part: file }, "ai-sdk")], { reasoning: "show" })).toEqual([file]);
    const out = await map([chunk(thinking), chunk({ type: "signature_delta", signature: "s" }), chunk(container), text], { reasoning: "show" });
    expect(out.map((c) => c.type)).toEqual(["start", "reasoning-start", "reasoning-delta", "reasoning-delta", "reasoning-end",
      "data-zhivex-event", "text-start", "text-delta", "text-end", "finish"]);
  });

  it("hides reasoning in both directions", async () => {
    expect(convert(parts, { reasoning: "hide" }).map((p) => p.type)).toEqual(["text", "data-zhivex-provider"]);
    expect((await map([chunk(legacy), text], { reasoning: "hide" })).map((c) => c.type)).toEqual(["start", "text-start", "text-delta", "text-end", "finish"]);
    const source = { id: "a", role: "assistant", parts: [{ type: "reasoning", text: "x" }, { type: "reasoning-file", mediaType: "image/png", url: "u" }] } as AISDKUIMessage;
    expect(fromAISDKUIMessage(source, { reasoning: "hide" }).parts).toEqual([]);
    expect(await (await toAISDKUIMessageStreamResponse(stream([chunk(legacy)]), { reasoning: "hide" })).text()).not.toContain("old");
    const transport = createAISDKUIChatTransport({ reasoning: "show", fetch: async () => sse([chunk(thinking)]) });
    expect(JSON.stringify(await send(transport))).toContain("pondering");
  });
});

describe("compat projection", () => {
  const failure: ChatStreamChunk = { type: "tool-result", messageId: "m", role: "tool", toolResult: { toolCallId: "c", toolName: "t", error: { message: "secret" }, isError: true } };

  it("projects messages", () => {
    const out = toAISDKUIMessages([
      { role: "system", parts: [{ type: "text", text: "secret" }] },
      { role: "assistant", parts: [part(legacy), { type: "text", text: "Answer" }] }
    ], { projection: "public", reasoning: "show" });
    expect(out).toEqual([{ id: "zhivex-message-2", role: "assistant", parts: [{ type: "text", text: "Answer" }] }]);
  });

  it("projects streams", async () => {
    const out = await map([
      { ...chunk(legacy), replay: { streamId: "r", sequence: 1 } }, failure,
      { type: "agent-approval-request", approval: { provider: "p", id: "a", name: "n", arguments: "secret", rawData: {} } },
      { type: "mystery" },
      { type: "error", messageId: "m", error: { message: "secret" } }
    ], { projection: "public", unknownEvents: "error" });
    expect(JSON.stringify(out)).not.toMatch(/secret|old|mystery/);
    expect(out).toContainEqual(expect.objectContaining({ toolCallId: "approval:p:a", input: null }));
    expect(out.at(-1)).toEqual({ type: "error", errorText: "The request could not be completed." });
  });

  it("projects thrown failures and lets formatStreamError win", async () => {
    const run = (options: AISDKUIStreamOptions) => collect(toAISDKUIMessageStream(broken(), options));
    expect((await run({ projection: { errorMessage: "Safe" } })).at(-1)).toEqual({ type: "error", errorText: "Safe" });
    expect((await run({ projection: "public", formatStreamError: (e) => `f:${(e as Error).message}` })).at(-1))
      .toEqual({ type: "error", errorText: "f:secret" });
  });

  it("forwards the projection through responses and transports", async () => {
    const events = [{ type: "provider-data", provider: "p", data: legacy }, { type: "text-delta", textDelta: "Answer" }];
    const runner = { eventStream: stream(events), collect: async () => ({ session: { sessionId: "s" }, output: { status: "completed" } }) } as unknown as RunnerStreamResult;
    const body = await toAISDKUIRunnerStreamResponse(runner, { projection: "public" }).text();
    expect(body).toContain("Answer");
    expect(body).not.toContain("old");
    const transport = createAISDKUIChatTransport({ projection: "public", fetch: async () => sse([chunk(legacy), text]) });
    expect(JSON.stringify(await send(transport))).not.toContain("old");
  });
});

describe("compat error codes", () => {
  it("reports transport codes", async () => {
    const onTransportError = vi.fn(() => { throw new Error("observer"); });
    const transport = createAISDKUIChatTransport({ onTransportError, fetch: async () => Response.json({ error: "x", code: "SESSION_BUSY" }, { status: 409 }) });
    expect((await send(transport)).at(-1)).toEqual({ type: "error", errorText: "Chat request failed." });
    expect(onTransportError.mock.calls[0]).toEqual([expect.objectContaining({ serverCode: "SESSION_BUSY" }), "SESSION_BUSY"]);
  });

  it("maps compatibility errors", async () => {
    const code = (promise: Promise<unknown>) => promise.catch(getChatServerErrorCode);
    expect(await code(parseAISDKUIMessageRequest(post({}, "text/plain")))).toBe("UNSUPPORTED_MEDIA_TYPE");
    expect(await code(parseAISDKUIMessageRequest(post({ messages: [] }), { maxBytes: 2 }))).toBe("REQUEST_TOO_LARGE");
    expect(await code(parseAISDKUIMessageRequest(post({})))).toBe("INVALID_REQUEST");
  });

  it("parses a validated chat request", async () => {
    const history = { id: "h", role: "assistant", parts: [{ type: "tool-x" }] };
    expect(await parseAISDKChatRequest(post({ id: "c", messages: [history, user] }))).toEqual({ sessionId: "c", message: user });
    const decided = { id: "a", role: "assistant", parts: [{ type: "dynamic-tool", state: "approval-responded", approval: { id: encodeZhivexApprovalId("p", "r"), approved: true } }] };
    expect(await parseAISDKChatRequest(post({ messages: [decided] }))).toEqual({ approvals: [{ provider: "p", approvalRequestId: "r", approve: true }] });
  });

  it.each([
    [() => post({}, "text/plain"), "UNSUPPORTED_MEDIA_TYPE"],
    [() => post("{"), "INVALID_REQUEST"],
    [() => post({}), "INVALID_REQUEST"],
    [() => post({ messages: [] }), "INVALID_REQUEST"],
    [() => post({ messages: [{}] }), "INVALID_REQUEST"],
    [() => post({ messages: [{ ...user, role: "system" }] }), "INVALID_REQUEST"],
    [() => post({ messages: [{ ...user, parts: [{ type: "reasoning", text: "x" }] }] }), "INVALID_REQUEST"]
  ] as const)("rejects invalid chat requests %#", async (make, code) => {
    const error = await parseAISDKChatRequest(make()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ChatRequestError);
    expect(error).toMatchObject({ code });
  });

  it("applies the size limit", async () => {
    await expect(parseAISDKChatRequest(post({ messages: [user] }), { maxBytes: 5 })).rejects.toMatchObject({ code: "REQUEST_TOO_LARGE", status: 413 });
  });
});
