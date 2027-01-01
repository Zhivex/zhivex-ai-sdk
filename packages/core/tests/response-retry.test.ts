import { afterEach, expect, it, vi } from "vitest";
import { createChatCompletionsModel, ProviderHTTPError, withResponseRetry } from "../src/index.js";

afterEach(() => vi.useRealTimers());

it.each(["2", "Wed, 01 Jan 2025 00:00:02 GMT"])("honors Retry-After %s and preserves the successful body", async (retryAfter) => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2025-01-01T00:00:00Z"));
  const response = new Response("stream remains unread");
  const operation = vi.fn()
    .mockResolvedValueOnce(new Response("busy", { status: 429, headers: { "retry-after": retryAfter } }))
    .mockResolvedValueOnce(response);
  const pending = withResponseRetry(operation, { maxRetries: 1, retryBackoffMs: 0 }, "Test");
  await vi.advanceTimersByTimeAsync(1_999);
  expect(operation).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(await pending).toBe(response);
  expect(response.bodyUsed).toBe(false);
  expect(await response.text()).toBe("stream remains unread");
});

it("does not retry permanent HTTP failures and retains bounded diagnostics", async () => {
  const operation = vi.fn(async () => new Response("invalid request", { status: 400 }));
  const failure = await withResponseRetry(operation, { maxRetries: 2 }, "Test").catch(error => error);
  expect(failure).toBeInstanceOf(ProviderHTTPError);
  expect(failure.status).toBe(400);
  expect(operation).toHaveBeenCalledTimes(1);
});

it("cancels retry waits without invoking the operation again", async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const operation = vi.fn(async () => new Response("busy", { status: 503, headers: { "retry-after": "60" } }));
  const pending = withResponseRetry(operation, { maxRetries: 1, abortSignal: controller.signal }).catch(error => error);
  await vi.advanceTimersByTimeAsync(1);
  controller.abort(new Error("cancelled"));
  expect((await pending).message).toBe("cancelled");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(operation).toHaveBeenCalledTimes(1);
});

const chatModel = (send: () => Promise<Response>) => createChatCompletionsModel({
  provider: "host", modelId: "model", send,
  capabilities: { streaming: true, tools: false, structuredOutput: false, jsonMode: false, toolChoice: false, parallelToolCalls: false, vision: false, files: false, audioInput: false, audioOutput: false, embeddings: false, reasoning: false, webSearch: false }
});
const chatInput = { messages: [{ role: "user" as const, parts: [{ type: "text" as const, text: "hello" }] }] };

it.each(["generate", "stream"] as const)("exposes Retry-After on Chat Completions %s failures", async (mode) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2025-01-01T00:00:00Z"));
  for (const retryAfter of ["2", "Wed, 01 Jan 2025 00:00:02 GMT"]) {
    const model = chatModel(async () => new Response("busy", { status: 429, headers: { "retry-after": retryAfter } }));
    const failure = await model[mode]!(chatInput).catch(error => error);
    expect(failure).toBeInstanceOf(ProviderHTTPError);
    expect(failure).toMatchObject({ message: "host Chat Completions failed with status 429.", status: 429, responseBody: "busy", retryAfterMs: 2_000 });
  }
  const model = chatModel(async () => new Response("busy", { status: 503 }));
  expect((await model[mode]!(chatInput).catch(error => error)).retryAfterMs).toBeUndefined();
});

it("waits for Retry-After before retrying a Chat Completions request", async () => {
  vi.useFakeTimers();
  const send = vi.fn()
    .mockResolvedValueOnce(new Response("busy", { status: 429, headers: { "retry-after": "2" } }))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }));
  const pending = chatModel(send).generate({ ...chatInput, maxRetries: 1, retryBackoffMs: 0 });
  await vi.advanceTimersByTimeAsync(1_999);
  expect(send).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect((await pending).text).toBe("ok");
});
