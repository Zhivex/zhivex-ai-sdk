import { afterEach, expect, it, vi } from "vitest";
import { ProviderHTTPError, type ModelMessage, type RetryOptions } from "@zhivex-ai/core";
import { createVertex } from "../src/index.js";

const messages: ModelMessage[] = [{ role: "user", parts: [{ type: "text", text: "hello" }] }];
const limited = () => vi.fn<typeof globalThis.fetch>(async () =>
  new Response("busy", { status: 429, headers: { "retry-after": "2" } }));
const failure = (run: () => Promise<unknown>) => run().then(() => { throw new Error("Expected an HTTP failure."); }, (error: ProviderHTTPError) => error);

type Case = [name: string, label: string, run: (fetch: typeof globalThis.fetch, retry: RetryOptions) => Promise<unknown>];
const vertex = (fetch: typeof globalThis.fetch, location = "global") => createVertex({ projectId: "p", location, accessToken: "test", fetch });
const regional = (fetch: typeof globalThis.fetch) => vertex(fetch, "us-central1");

const cases: Case[] = [
  ["Gemini generate", "Vertex request", (fetch, retry) => vertex(fetch)("gemini-3.5-flash").generate!({ messages, ...retry })],
  ["Gemini stream", "Vertex request", (fetch, retry) => vertex(fetch)("gemini-3.5-flash").stream!({ messages, ...retry })],
  ["Claude generate", "Vertex Claude request", (fetch, retry) => vertex(fetch, "us-east5")("claude-opus-5").generate!({ messages, ...retry })],
  ["Claude stream", "Vertex Claude request", (fetch, retry) => vertex(fetch, "us-east5")("claude-opus-5").stream!({ messages, ...retry })],
  ["Responses generate", "Vertex Responses request", (fetch, retry) => vertex(fetch).responsesModel("xai/grok-4.20-reasoning").generate!({ messages, ...retry })],
  ["Responses stream", "Vertex Responses request", (fetch, retry) => vertex(fetch).responsesModel("xai/grok-4.20-reasoning").stream!({ messages, ...retry })],
  ["Chat Completions generate", "vertex Chat Completions", (fetch, retry) => vertex(fetch)("mistralai/codestral-2").generate({ messages, ...retry })],
  ["Chat Completions stream", "vertex Chat Completions", (fetch, retry) => vertex(fetch)("mistralai/codestral-2").stream!({ messages, ...retry })],
  ["FIM", "vertex Chat Completions", (fetch, retry) => regional(fetch).fim.generate({ modelId: "codestral-2", prompt: "code", ...retry })],
  ["cache get", "Vertex request", (fetch, retry) => vertex(fetch).caches!.get({ name: "cachedContents/c", ...retry })],
  ["cache delete", "Vertex request", (fetch, retry) => vertex(fetch).caches!.delete({ name: "cachedContents/c", ...retry })],
  ["batches", "Vertex request", (fetch, retry) => vertex(fetch).batches!.get({ name: "batchPredictionJobs/job", ...retry })],
  ["speech stream", "Vertex request", (fetch, retry) => vertex(fetch).speechModel!("gemini-3.1-flash-tts-preview").streamSpeech!({ input: "hello", ...retry })],
  ["endpoints", "Vertex request", (fetch, retry) => regional(fetch).endpoints.rawPredict({ endpoint: "endpoints/e1", body: "{}", contentType: "application/json", ...retry })],
  ["Gemini token counting", "Vertex request", (fetch, retry) => vertex(fetch).gemini.countTokens({ modelId: "gemini-2.5-flash", messages, ...retry })],
  ["Claude token counting", "Vertex Claude token counting", (fetch, retry) => vertex(fetch).claude.countTokens({ modelId: "claude-sonnet-4-6", messages: [{ role: "user", content: "hello" }], ...retry })],
  ["embeddings", "Vertex embeddings", (fetch, retry) => regional(fetch).embeddingModel("text-embedding-005").embed({ values: ["a"], ...retry })],
  ["E5 embeddings", "Vertex E5 embeddings", (fetch, retry) => regional(fetch).embeddingModel("intfloat/multilingual-e5-small-maas").embed({ values: ["a"], ...retry })],
  ["multimodal embeddings", "Vertex multimodal embeddings", (fetch, retry) => regional(fetch).multimodalEmbeddings.embed({ text: "road", ...retry })],
  ["Interactions", "Vertex Interactions", (fetch, retry) => vertex(fetch).interactions.get({ id: "music", ...retry })],
  ["OCR", "Vertex OCR", (fetch, retry) => regional(fetch).ocr.process({ modelId: "mistral-ocr-2505", document: { uri: "https://example.com/a.pdf", mediaType: "application/pdf" }, ...retry })],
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

it("keeps errors thrown by the fetcher and the bounded error body unchanged", async () => {
  const thrown = new ProviderHTTPError("Fetcher failed.", 400);
  const count = (fetch: typeof globalThis.fetch) => failure(() =>
    vertex(fetch).claude.countTokens({ modelId: "claude-sonnet-4-6", messages: [{ role: "user", content: "hello" }] }));
  expect(await count(vi.fn<typeof globalThis.fetch>().mockRejectedValue(thrown))).toBe(thrown);

  const large = vi.fn<typeof globalThis.fetch>(async () => new Response("x".repeat(70_000), { status: 400 }));
  const expected = await failure(() => vertex(large)("gemini-3.5-flash").generate({ messages }));
  expect((await count(large)).responseBody).toBe(expected.responseBody);
});
