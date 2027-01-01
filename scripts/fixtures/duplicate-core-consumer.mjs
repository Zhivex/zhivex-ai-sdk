import assert from "node:assert/strict";
import * as core from "@zhivex-ai/core";
import { createMockLanguageModel } from "@zhivex-ai/core/testing";
import { createGateway } from "@zhivex-ai/gateway";
// This directory has its own installed copy of core, shared by its adapters.
import * as nested from "./duplicate-core/load.mjs";

const ordinaryInstanceOf = (value, type) => Function.prototype[Symbol.hasInstance].call(type, value);
assert.notEqual(nested.core.ZhivexAIError, core.ZhivexAIError);

const messages = [{ role: "user", content: "hello" }];
const route = (model) => {
  let fallbacks = 0;
  const fallback = createMockLanguageModel();
  fallback.generate = async () => { fallbacks += 1; return { text: "unsafe fallback", messages: [], finishReason: "stop" }; };
  fallback.stream = async () => { fallbacks += 1; throw new Error("unsafe fallback"); };
  const gateway = createGateway({
    maxRetries: 1, retryBackoffMs: 0,
    adapters: {
      qwen: { name: "qwen", languageModel: () => model },
      openai: { name: "openai", languageModel: () => fallback }
    }
  });
  const request = { primary: { provider: "qwen", modelId: "qwen3.8-flash" }, fallbacks: [{ provider: "openai", modelId: "backup" }], messages };
  return { gateway, request, fallbacks: () => fallbacks };
};

// A real adapter failure raised by the nested copy must stop the gateway.
const events = [
  { type: "response.output_item.done", item: { type: "web_search_call", status: "completed" } },
  { type: "response.output_item.done", output_index: 1, item: { type: "function_call", id: "fc_1", call_id: "call_1", name: "fixture", arguments: "{invalid" } },
  { type: "response.completed", response: { status: "completed", usage: { input_tokens: 12, output_tokens: 8, total_tokens: 20 } } }
];
const qwen = nested.qwen.createQwen({
  apiKey: "synthetic",
  fetch: async () => new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n", {
    headers: { "content-type": "text/event-stream" }
  })
})("qwen3.8-flash");
const streamed = route({
  ...createMockLanguageModel(),
  stream: input => qwen.stream({ ...input, providerOptions: { apiMode: "responses" } })
});
const adapterError = await streamed.gateway.streamText(streamed.request).collect().then(() => undefined, error => error);
assert.equal(adapterError?.effectsPossible, true);
assert.equal(ordinaryInstanceOf(adapterError, core.ProviderToolCallError), false);
assert.ok(adapterError instanceof core.ProviderToolCallError);
assert.equal(streamed.fallbacks(), 0);

const failing = (error) => {
  const model = createMockLanguageModel();
  model.generate = async () => { throw error; };
  return route(model);
};
const unsafe = new nested.core.ProviderToolCallError({ provider: "qwen", diagnosticCode: "X", reason: "invalid_json", effectsPossible: true });
const generated = failing(unsafe);
await assert.rejects(generated.gateway.generate(generated.request), error => error === unsafe);
assert.equal(generated.fallbacks(), 0);

const invalid = failing(new nested.core.ValidationError("invalid"));
await assert.rejects(invalid.gateway.generate(invalid.request), /invalid/);
assert.equal(invalid.fallbacks(), 0);

// Subclass relationships hold in both directions.
assert.ok(new nested.core.ToolNotRegisteredError("hash") instanceof core.ValidationError);
assert.ok(new core.ComputerUseExecutionError("call", [], new Error("x")) instanceof nested.core.ValidationError);
assert.ok(!(new nested.core.ConflictError("x") instanceof core.ValidationError));

// Adapter subclasses match their core ancestors and keep exact identity.
const filtered = new nested.azure.AzureOpenAIContentFilterError("filtered");
assert.equal(ordinaryInstanceOf(filtered, core.ProviderHTTPError), false);
assert.ok(filtered instanceof core.ProviderHTTPError);
assert.ok(filtered instanceof nested.azure.AzureOpenAIContentFilterError);
assert.ok(new nested.azure.AzureOpenAIAuthenticationError("denied") instanceof core.ConfigurationError);
assert.ok(!(new nested.core.ConfigurationError("x") instanceof nested.azure.AzureOpenAIAuthenticationError));

// Core records diagnostics raised by the other copy.
const store = core.createInMemoryAgentRunStore();
const model = createMockLanguageModel();
model.generate = async () => { throw unsafe; };
await assert.rejects(core.runAgent(core.createAgent({ model, store }), { runId: "duplicate", prompt: "go" }));
assert.equal((await store.load("duplicate")).error.category, "provider-tool-call");

console.log("INSTALLED_DUPLICATE_CORE_ERRORS_OK");
