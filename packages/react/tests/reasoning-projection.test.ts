// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContentPart, JsonValue } from "@zhivex-ai/core";
import { ChatRequestError } from "@zhivex-ai/core/ui";
import * as headless from "../src/headless.js";
import {
  Message, MessageList, ReasoningDetails, createFetchChatTransport, createProjectedChatTransport,
  getChatServerErrorCode, getMessageReasoning, getMessageReasoningText, isClosedApprovalError,
  projectChatMessages, useApproval, useZhivexChat, withoutMessageReasoning,
  type ChatMessage, type ChatStreamChunk, type ChatTransport, type UseApprovalResult, type UseZhivexChatResult
} from "../src/index.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const roots: Root[] = [];
afterEach(async () => {
  await act(async () => { for (const root of roots.splice(0)) root.unmount(); });
});

const mount = async <T>(hook: () => T) => {
  const root = createRoot(document.createElement("div"));
  roots.push(root);
  const current = {} as { value: T };
  await act(async () => { root.render(createElement(() => { current.value = hook(); return null; })); });
  return current;
};

const data = (value: JsonValue, provider = "anthropic"): ContentPart => ({ type: "provider-data", provider, data: value });
const message: ChatMessage = {
  id: "m1", role: "assistant", createdAt: 1, status: "complete",
  parts: [
    data({ type: "thinking", thinking: "", signature: "" }),
    data({ type: "thinking_delta", thinking: "pondering" }),
    data({ type: "signature_delta", signature: "sig-1" }),
    { type: "text", text: "Answer" },
    data({ type: "citation" })
  ]
};

async function* stream(chunks: ChatStreamChunk[]) { yield* chunks; }
const collect = async (source: AsyncIterable<ChatStreamChunk>) => {
  const out: ChatStreamChunk[] = [];
  for await (const chunk of source) out.push(chunk);
  return out;
};
const request = { messages: [], signal: new AbortController().signal };
const project = (chunks: ChatStreamChunk[]) => collect(createProjectedChatTransport({ send: () => stream(chunks) }).send(request));

describe("message reasoning", () => {
  it("reads and removes reasoning", () => {
    expect(getMessageReasoning(message)).toEqual([{ provider: "anthropic", text: "pondering", kind: "text", partIndex: 0 }]);
    expect(getMessageReasoningText(message)).toBe("pondering");
    expect(withoutMessageReasoning(message).parts).toEqual(message.parts.slice(3));
    const plain = { parts: [{ type: "text" as const, text: "x" }] };
    expect(withoutMessageReasoning(plain)).toBe(plain);
    const nested = { parts: [data({ type: "responses_output", items: [{ type: "reasoning" }, { type: "message" }] })] };
    expect(withoutMessageReasoning(nested).parts).toEqual([data({ type: "responses_output", items: [{ type: "message" }] })]);
    expect(headless.getMessageReasoning).toBe(getMessageReasoning);
  });

  it("renders reasoning only when asked", () => {
    const render = (props: Partial<Parameters<typeof Message>[0]>) => renderToStaticMarkup(createElement(Message, { message, ...props }));
    expect(render({})).toContain("sig-1");
    const shown = render({ reasoning: "show", reasoningLabel: "Pensando" });
    expect(shown).toContain("Pensando");
    expect(shown).toContain("pondering");
    expect(shown).not.toContain("sig-1");
    expect(shown.indexOf("pondering")).toBeLessThan(shown.indexOf("Answer"));
    const hidden = render({ reasoning: "hide" });
    expect(hidden).not.toMatch(/pondering|sig-1/);
    expect(hidden).toContain("citation");
    const seen: number[] = [];
    render({ reasoning: "show", renderers: { text: ({ partIndex }) => { seen.push(partIndex); return null; } } });
    expect(seen).toEqual([3]);
    expect(render({ reasoning: "show", message: { ...message, parts: [{ type: "text", text: "plain" }] } })).toContain("plain");
    expect(renderToStaticMarkup(createElement(MessageList, { messages: [message], reasoning: "show" }))).toContain('data-slot="reasoning"');
    expect(renderToStaticMarkup(createElement(ReasoningDetails, { reasoning: { provider: "p", text: "", kind: "redacted" } }))).toBe("");
  });
});

describe("chat projection", () => {
  it("projects history", () => {
    const system = { ...message, id: "s", role: "system" as const };
    expect(projectChatMessages([system, message])).toEqual([{ ...message, parts: [{ type: "text", text: "Answer" }] }]);
    expect(projectChatMessages([system], "full")).toEqual([system]);
  });

  it("projects chunks and keeps their UI shape", async () => {
    const image: ChatStreamChunk = { type: "image-generation", messageId: "m", role: "assistant", provider: "p", partial: false, image: { data: "aGk=", encoding: "base64", mediaType: "image/png" } };
    const step: ChatStreamChunk = { type: "agent-step-finish", step: { index: 0, status: "completed", usage: { totalTokens: 3 } } };
    const out = await project([
      { type: "provider-data", messageId: "m", role: "assistant", provider: "p", data: {} },
      { type: "text-delta", messageId: "m", role: "assistant", textDelta: "hi" },
      image, step,
      { type: "error", messageId: "m", error: { message: "secret" } },
      { type: "session-finish", sessionId: "s", status: "completed" },
      { type: "mystery" }
    ]);
    expect(out).toEqual([
      { type: "text-delta", messageId: "m", role: "assistant", textDelta: "hi" },
      image, step,
      { type: "error", messageId: "m", error: { message: "The request could not be completed." } },
      { type: "session-finish", sessionId: "s", status: "completed" }
    ]);
  });

  it("keeps replay cursors contiguous", async () => {
    const replay = (sequence: number) => ({ streamId: "r", sequence });
    const out = await project([
      { type: "stream-start", replay: replay(1) },
      { type: "provider-data", messageId: "m", role: "assistant", provider: "p", data: {}, replay: replay(2) },
      { type: "stream-end", replay: replay(3) }
    ]);
    const state = out.reduce((acc, chunk) => headless.applyUIMessageChunk(acc, chunk), headless.createInitialChatState());
    expect(state).toMatchObject({ checkpoint: replay(3), replayComplete: true });
  });

  it("forwards transport capabilities", async () => {
    const cancel = vi.fn(async () => {});
    const inner: ChatTransport = {
      supportsReload: true, supportsReconnect: true,
      send: () => stream([{ type: "mystery" }]),
      reconnect: () => stream([{ type: "stream-end" }]),
      cancel,
      requestCancellation: async () => ({ status: "confirmed" })
    };
    const wrapped = createProjectedChatTransport(inner, "full");
    const reconnect = { ...request, checkpoint: { streamId: "r", sequence: 1 } };
    expect(wrapped).toMatchObject({ supportsReload: true, supportsReconnect: true });
    expect(await collect(wrapped.send(request))).toEqual([{ type: "mystery" }]);
    expect(await collect(wrapped.reconnect!(reconnect))).toEqual([{ type: "stream-end" }]);
    await wrapped.cancel!(reconnect);
    expect(cancel).toHaveBeenCalled();
    expect(await wrapped.requestCancellation!(reconnect)).toEqual({ status: "confirmed" });
  });
});

describe("server error codes", () => {
  const failing = (body: string, formatError?: (context: { serverCode?: string }) => string) =>
    collect(createFetchChatTransport({ endpoint: "http://test/chat", formatError, fetch: async () => new Response(body, { status: 409 }) }).send(request))
      .catch((error: unknown) => error);

  it("exposes known codes from HTTP errors", async () => {
    const format = vi.fn(() => "Busy");
    const error = await failing(JSON.stringify({ error: "x", code: "SESSION_BUSY" }), format);
    expect(error).toMatchObject({ code: "http_error", serverCode: "SESSION_BUSY", message: "Busy" });
    expect(format.mock.calls[0]![0]).toMatchObject({ serverCode: "SESSION_BUSY" });
    expect(getChatServerErrorCode(error)).toBe("SESSION_BUSY");
    for (const body of ["nope", "{bad", '{"code":"toString"}']) {
      expect(getChatServerErrorCode(await failing(body))).toBeUndefined();
    }
    expect(getChatServerErrorCode(new ChatRequestError("x", "FORBIDDEN"))).toBe("FORBIDDEN");
    expect(getChatServerErrorCode(null)).toBeUndefined();
    expect(isClosedApprovalError("APPROVAL_EXPIRED")).toBe(true);
    expect(isClosedApprovalError(error)).toBe(false);
  });

  it.each([["APPROVAL_NOT_PENDING", 0], ["SESSION_BUSY", 1]] as const)("handles %s in useZhivexChat", async (code, left) => {
    const transport: ChatTransport = {
      async *send(sent) {
        if (sent.approvals?.length) throw new ChatRequestError("no", code);
        yield { type: "agent-approval-request", approval: { provider: "t", id: "a", name: "n", arguments: "{}", rawData: {} } };
        yield { type: "session-finish", sessionId: "s", status: "waiting_approval" };
      }
    };
    const chat = await mount<UseZhivexChatResult>(() => useZhivexChat({ transport, streamBatchMs: 0 }));
    await act(async () => { await chat.value.send("go"); });
    await act(async () => { await chat.value.resolveApproval("a", true); });
    expect(getChatServerErrorCode(chat.value.error)).toBe(code);
    expect(chat.value.pendingApprovals).toHaveLength(left);
  });

  it("handles queue codes in useApproval", async () => {
    const hook = await mount<UseApprovalResult>(() => useApproval({ fetch: async () => Response.json({ error: "x", code: "APPROVAL_EXPIRED" }, { status: 410 }) }));
    await act(async () => {
      hook.value.receiveEvent({ type: "RUN_FINISHED", runId: "r", outcome: { type: "interrupt", interrupts: [{
        metadata: { provider: "p", approvalRequestId: "a", approvalToken: "t", arguments: "{}" }
      }] } });
    });
    expect(hook.value.pending[0]?.arguments).toBe("{}");
    await act(async () => { await hook.value.approve("a"); });
    expect(getChatServerErrorCode(hook.value.error)).toBe("APPROVAL_EXPIRED");
    expect(hook.value.pending).toEqual([]);
  });
});
