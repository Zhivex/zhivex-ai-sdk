import { describe, expect, it, vi } from "vitest";
import { createModelCatalog, type StreamEvent } from "@zhivex-ai/core";
import * as workspaceCore from "../../core/src/errors.js";
import { createMockLanguageModel } from "../../core/src/testing.js";
import { decisionFixture, decisionInput } from "../../core/tests/fixtures/decision-contract.js";
import { normalizeError } from "../src/attempt-policy.js";
import { isProviderToolCallError } from "../src/core-errors.js";
import { createGatewayExecutor } from "../src/execution.js";
import { createGateway, GatewayError } from "../src/index.js";

const BRAND = Symbol.for("@zhivex-ai/core/error-class");
const usage = { inputTokens: 10, outputTokens: 10, totalTokens: 20, cachedInputTokens: 0, cacheWriteTokens: 0 };

type ErrorClass = new (message: string) => Error;

/** An independent class hierarchy, as a second installed copy of core would create. */
const foreignCore = (branded: boolean) => {
  const define = (name: string, parent: ErrorClass): ErrorClass => {
    const created = { [name]: class extends parent {} }[name]!;
    if (branded) Object.defineProperty(created.prototype, BRAND, { value: name });
    return created;
  };
  const root = define("ZhivexAIError", Error);
  const classes: Record<string, ErrorClass> = {
    ProviderToolCallError: define("ProviderToolCallError", root),
    ProviderHTTPError: define("ProviderHTTPError", root),
    ValidationError: define("ValidationError", root),
    ConflictError: define("ConflictError", root),
    GuardrailTriggeredError: define("GuardrailTriggeredError", root),
    ParseError: define("ParseError", root)
  };
  classes.AdapterValidationError = class AdapterValidationError extends classes.ValidationError! {};
  return (name: string, fields: object = {}) =>
    // Branded copies must be recognized even when a bundler renames classes.
    Object.assign(new classes[name]!("foreign failure"), { name: branded ? "e" : name }, fields);
};

const toolCallFields = (effectsPossible: boolean) => ({
  category: "provider-tool-call", provider: "openai", diagnosticCode: "INVALID", reason: "invalid_json",
  retryable: !effectsPossible, effectsPossible, usage, confirmedUsage: usage, usageComplete: true
});

const request = {
  primary: { provider: "openai" as const, modelId: "test" },
  fallbacks: [{ provider: "anthropic" as const, modelId: "test" }],
  messages: [{ role: "user" as const, content: "hello" }]
};
const modes = ["generate", "stream-open", "stream-first"] as const;

const failingModel = (error: Error, mode: (typeof modes)[number]) => {
  const model = createMockLanguageModel();
  model.generate = vi.fn(async () => { throw error; });
  model.stream = vi.fn(async () => {
    if (mode === "stream-open") throw error;
    return (async function* (): AsyncGenerator<StreamEvent> { throw error; })();
  });
  return model;
};

const route = (error: Error, mode: (typeof modes)[number]) => {
  const model = failingModel(error, mode);
  const fallback = createMockLanguageModel({
    responses: [{ text: "safe", messages: [], usage }],
    streamEvents: [[{ type: "text-delta", textDelta: "safe" }, { type: "finish", finishReason: "stop", usage }]]
  });
  const fallbackCall = vi.spyOn(fallback, mode === "generate" ? "generate" : "stream");
  const attempts: unknown[] = [];
  const gateway = createGateway({
    maxRetries: 1, retryBackoffMs: 0,
    adapters: {
      openai: { name: "openai", languageModel: () => model },
      anthropic: { name: "anthropic", languageModel: () => fallback }
    },
    onAttempt: attempt => { attempts.push(attempt); }
  });
  const run = () => mode === "generate" ? gateway.generate(request) : gateway.streamText(request).collect();
  return { call: mode === "generate" ? model.generate : model.stream, fallbackCall, attempts, run };
};

describe.each([["branded", true], ["legacy", false]] as const)("%s errors from another core copy", (_label, branded) => {
  const create = foreignCore(branded);

  it.each(modes)("never replays an unsafe %s tool-call failure", async mode => {
    const error = create("ProviderToolCallError", toolCallFields(true));
    const f = route(error, mode);
    await expect(f.run()).rejects.toBe(error);
    expect(f.call).toHaveBeenCalledTimes(1);
    expect(f.fallbackCall).not.toHaveBeenCalled();
    expect(f.attempts).toMatchObject([{ ok: false, usage }]);
  });

  it.each(modes)("keeps retrying a safe %s tool-call failure", async mode => {
    const f = route(create("ProviderToolCallError", toolCallFields(false)), mode);
    await expect(f.run()).resolves.toMatchObject({ text: "safe" });
    expect(f.call).toHaveBeenCalledTimes(2);
  });

  it.each(modes)("settles confirmed usage for a %s failure", async mode => {
    const target = { provider: "openai" as const, modelId: "fixture" };
    const modelCatalog = createModelCatalog([{ ...target, inputCostPer1kTokens: 1, outputCostPer1kTokens: 1 }],
      { snapshotVersion: "test", pricing: { version: "1", currency: "USD", unit: "per_1k_tokens" } });
    const settle = vi.fn();
    const release = vi.fn();
    const executor = createGatewayExecutor({
      adapters: {}, modelCatalog,
      budget: { currency: "USD", reserveAmount: .5, store: { reserve: async () => ({ settle, cancel: vi.fn() }) } },
      admission: { acquire: async () => ({ release }) }
    });
    const error = create("ProviderToolCallError", toolCallFields(true));
    const model = failingModel(error, mode);
    const run = async () => {
      if (mode === "generate") await executor.generate(model, target, { messages: [] }, "tenant");
      else for await (const _ of await executor.stream(model, target, { messages: [] }, "tenant")) { /* consume */ }
    };
    await expect(run()).rejects.toBe(error);
    await executor.flush();
    expect(settle).toHaveBeenCalledWith(.02);
    expect(release).toHaveBeenCalledWith(20);
  });

  it.each(["ValidationError", "AdapterValidationError", "ConflictError", "GuardrailTriggeredError"])("does not fall back after %s", async name => {
    const f = route(create(name, { stage: "input" }), "generate");
    await expect(f.run()).rejects.toBeInstanceOf(GatewayError);
    expect(f.fallbackCall).not.toHaveBeenCalled();
  });

  it("preserves HTTP status and retry delay", async () => {
    expect(normalizeError(create("ProviderHTTPError", { status: 429, retryAfterMs: 1500 })))
      .toMatchObject({ retrySameTarget: true, retryAfterMs: 1500 });
    expect(normalizeError(create("ParseError"))).toMatchObject({ fallbackNextTarget: true });

    const first = decisionFixture("openai");
    const second = decisionFixture("qwen");
    const model = { ...first.model, decide: async () => { throw create("ProviderHTTPError", { status: 503 }); } };
    const gateway = createGateway({ adapters: {}, decisions: { primary: { model }, backup: { model: second.model } } });
    const result = await gateway.decide({ ...decisionInput, primary: "primary", alternatives: ["backup"], maxAttempts: 2, fallbackOn: [503] });
    expect(result.routing.target).toBe("backup");
  });
});

describe("core error guards", () => {
  it("recognizes the workspace core classes", async () => {
    const error = new workspaceCore.ProviderToolCallError({ provider: "openai", diagnosticCode: "INVALID", reason: "invalid_json", effectsPossible: true });
    const f = route(error, "generate");
    await expect(f.run()).rejects.toBe(error);
    expect(f.fallbackCall).not.toHaveBeenCalled();
  });

  it("fails closed on incomplete tool-call metadata", () => {
    const error = Object.assign(new Error("x"), { category: "provider-tool-call", retryable: true });
    expect(normalizeError(error)).toMatchObject({ error, retrySameTarget: false, fallbackNextTarget: false });
  });

  it("ignores unrelated errors that reuse generic names", () => {
    expect(normalizeError(Object.assign(new Error("x"), { name: "ValidationError" }))).toMatchObject({ fallbackNextTarget: true });
    expect(normalizeError(Object.assign(new Error("x"), { name: "ToolNotRegisteredError", code: "TOOL_NOT_REGISTERED" })))
      .toMatchObject({ fallbackNextTarget: false });
    const hostile = Object.defineProperty(new Error("x"), "name", { get() { throw new Error("no"); } });
    expect(isProviderToolCallError(hostile)).toBe(false);
  });
});
