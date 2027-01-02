import { afterEach, expect, it, vi } from "vitest";
import { ProviderHTTPError, type ModelMessage, type RetryOptions } from "@zhivex-ai/core";
import { createDeepSeekClients } from "../src/clients.js";
import { createDeepSeek } from "../src/index.js";

const messages: ModelMessage[] = [{ role: "user", parts: [{ type: "text", text: "hello" }] }];
const limited = () => vi.fn<typeof globalThis.fetch>(async () =>
  new Response("busy", { status: 429, headers: { "retry-after": "2" } }));
const failure = (run: () => Promise<unknown>) => run().then(() => { throw new Error("Expected an HTTP failure."); }, (error: ProviderHTTPError) => error);

type Case = [name: string, label: string, run: (fetch: typeof globalThis.fetch, retry: RetryOptions) => Promise<unknown>];
const model = (fetch: typeof globalThis.fetch) => createDeepSeek({ apiKey: "test", fetch })("deepseek-v4-flash");
const fim = (fetch: typeof globalThis.fetch) => createDeepSeekClients({ apiKey: "test", fetch }).fim;

const cases: Case[] = [
  ["chat generate", "DeepSeek request", (fetch, retry) => model(fetch).generate!({ messages, ...retry })],
  ["chat stream", "DeepSeek request", (fetch, retry) => model(fetch).stream!({ messages, ...retry })],
  ["FIM generate", "DeepSeek FIM request", (fetch, retry) => fim(fetch).generate({ prompt: "def f():", ...retry })],
  ["FIM stream", "DeepSeek FIM request", (fetch, retry) => fim(fetch).stream({ prompt: "def f():", ...retry })],
];

afterEach(() => vi.useRealTimers());

it.each(cases)("%s keeps Retry-After on the HTTP error", async (_name, label, run) => {
  const error = await failure(() => run(limited(), { maxRetries: 0 }));
  expect(error).toBeInstanceOf(ProviderHTTPError);
  expect(error).toMatchObject({ message: `${label} failed with status 429.`, status: 429, responseBody: "busy", retryAfterMs: 2_000 });
});

it.each(cases)("%s waits for Retry-After before retrying", async (_name, _label, run) => {
  vi.useFakeTimers();
  const fetch = limited();
  const pending = failure(() => run(fetch, { maxRetries: 1, retryBackoffMs: 0 }));
  await vi.advanceTimersByTimeAsync(1_999);
  expect(fetch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect((await pending).retryAfterMs).toBe(2_000);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("keeps the redirect error unchanged", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 302 }));
  expect((await failure(() => model(fetch).generate({ messages }))).message).toBe("Credentialed provider request was redirected.");
});
