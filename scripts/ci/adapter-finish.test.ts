import { describe, expect, it } from "vitest";
import { generateText, ParseError, streamText, type LanguageModel } from "../../packages/core/src/index.js";
import { contractRoutes, type ContractRouteName } from "./adapter-contract/manifest.js";
import { createContractAdapter } from "./adapter-contract/transport.js";

// Lives outside adapter tests because `missingFinishMode` is newer than their minimum core.

const sse = (chunks: unknown[]) => new Response(chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join(""), {
  headers: { "content-type": "text/event-stream" }
});

const serve = (name: ContractRouteName, reply: (url: string) => Response, modelId = contractRoutes[name].modelId) => {
  const urls: string[] = [];
  const fetch = (async (input: string | URL | Request) => {
    urls.push(String(input));
    return reply(String(input));
  }) as typeof globalThis.fetch;
  const adapter = createContractAdapter(name, fetch) as ((id: string) => LanguageModel) & { chatModel?: (id: string) => LanguageModel };
  return { urls, model: name === "vertex" && modelId.includes("/") ? adapter.chatModel!(modelId) : adapter(modelId) };
};

const prompt = "hello";
const chat = { apiMode: "chat" };
const chatRoutes: Array<[string, ContractRouteName, { modelId?: string; providerOptions?: object }]> = [
  ["meta", "meta", {}],
  ["qwen", "qwen", { providerOptions: chat }],
  ["openai", "openai", { modelId: "gpt-4.1", providerOptions: chat }],
  ["xai", "xai", { modelId: "grok-4.3", providerOptions: chat }],
  ["azure-openai", "azure-openai", {}],
  ["openrouter", "openrouter", {}],
  ["deepseek", "deepseek", {}],
  ["minimax", "minimax", {}],
  ["zai", "zai", {}],
  ["kimi", "kimi", {}],
  ["vertex", "vertex", { modelId: "meta/llama-4-maverick-17b-128e-instruct-maas" }]
];

describe.each(chatRoutes)("%s chat stream", (_, name, { modelId, providerOptions }) => {
  const usage = { prompt_tokens: 7, completion_tokens: 5, total_tokens: 12 };
  const partial = { id: "c1", object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: "partial" }, finish_reason: null }], usage };
  const run = (chunks: unknown[]) => {
    const { model, urls } = serve(name, () => sse(chunks), modelId);
    return { urls, result: streamText({ model, prompt, maxRetries: 0, missingFinishMode: "error", ...(providerOptions ? { providerOptions } : {}) }).collect() };
  };

  const usageOnly = { id: "c1", object: "chat.completion.chunk", choices: [], usage };

  it("completes when a finish reason follows early usage", async () => {
    const { urls, result } = run([partial, { id: "c1", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }, usageOnly]);
    expect(await result).toMatchObject({ text: "partial", finishReason: "stop", usage: { totalTokens: 12 } });
    expect(urls[0]).toContain("chat/completions");
  });

  it.each([[[partial]], [[{ ...partial, usage: undefined }, usageOnly]]])("rejects a stream cut after early usage (%#)", async (chunks) => {
    const error = await run(chunks).result.then(() => undefined, (reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    if (name === "meta" || name === "qwen") expect(error).toBeInstanceOf(ParseError);
  });
});

describe.each(["gemini", "vertex"] as const)("%s blocked prompt", (name) => {
  const body = { promptFeedback: { blockReason: "SAFETY" }, usageMetadata: { promptTokenCount: 7, totalTokenCount: 7 } };
  const { model } = serve(name, (url) => url.includes("streamGenerateContent") ? sse([body]) : Response.json(body));

  it("is reported as filtered in every mode", async () => {
    const expected = { finishReason: "content-filter", providerFinishReason: "SAFETY" };
    expect(await generateText({ model, prompt })).toMatchObject(expected);
    expect(await streamText({ model, prompt }).collect()).toMatchObject(expected);
    expect(await streamText({ model, prompt, missingFinishMode: "error" }).collect()).toMatchObject(expected);
  });
});
