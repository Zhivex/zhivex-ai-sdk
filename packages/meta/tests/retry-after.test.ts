import { afterEach, expect, it, vi } from "vitest";
import { ProviderHTTPError, type ModelMessage, type RetryOptions } from "@zhivex-ai/core";
import { createMeta } from "../src/index.js";

const messages: ModelMessage[] = [{ role: "user", parts: [{ type: "text", text: "hello" }] }];
const limited = () => vi.fn<typeof globalThis.fetch>(async () =>
  new Response("busy", { status: 429, headers: { "retry-after": "2" } }));
const failure = (run: () => Promise<unknown>) => run().then(() => { throw new Error("Expected an HTTP failure."); }, (error: ProviderHTTPError) => error);

type Case = [name: string, label: string, run: (fetch: typeof globalThis.fetch, retry: RetryOptions) => Promise<unknown>];
const provider = (fetch: typeof globalThis.fetch) => createMeta({ apiKey: "test", fetch });

const cases: Case[] = [
  ["chat generate", "Meta request", (fetch, retry) => provider(fetch)("muse-spark-1.2").generate!({ messages, ...retry, providerOptions: { apiMode: "chat" } })],
  ["chat stream", "Meta request", (fetch, retry) => provider(fetch)("muse-spark-1.2").stream!({ messages, ...retry, providerOptions: { apiMode: "chat" } })],
  ["responses generate", "Meta request", (fetch, retry) => provider(fetch)("muse-spark-1.2").generate!({ messages, ...retry, providerOptions: { apiMode: "responses" } })],
  ["responses stream", "Meta request", (fetch, retry) => provider(fetch)("muse-spark-1.2").stream!({ messages, ...retry, providerOptions: { apiMode: "responses" } })],
  ["files", "Meta request", (fetch, retry) => provider(fetch).files!.get({ name: "file-abc123", ...retry })],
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
