import { beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { ComputerUseExecutionError } from "../src/computer-use.js";
import { EgressDeniedError } from "../src/egress-policy.js";
import * as errors from "../src/errors.js";
import { cancelAgentRun, createAgent, createInMemoryAgentRunStore, createTextMessage, generateText, runAgent, tool, type LanguageModel } from "../src/index.js";
import { ModelResolutionError } from "../src/model-resolver.js";

const load = async () => ({
  ...(await import("../src/errors.js")),
  ComputerUseExecutionError: (await import("../src/computer-use.js")).ComputerUseExecutionError,
  EgressDeniedError: (await import("../src/egress-policy.js")).EgressDeniedError,
  ModelResolutionError: (await import("../src/model-resolver.js")).ModelResolutionError
});
type CoreErrors = Awaited<ReturnType<typeof load>>;
type ErrorName = keyof CoreErrors;

const local: CoreErrors = { ...errors, ComputerUseExecutionError, EgressDeniedError, ModelResolutionError };
let copy: CoreErrors;

const toolCallFailure = { provider: "openai", diagnosticCode: "INVALID", reason: "invalid_json", retryable: true } as const;

const samples: Array<[ErrorName, ErrorName[], (core: CoreErrors) => Error]> = [
  ["ZhivexAIError", [], core => new core.ZhivexAIError("x")],
  ["ConfigurationError", [], core => new core.ConfigurationError("x")],
  ["ProviderHTTPError", [], core => new core.ProviderHTTPError("x", 503)],
  ["ProviderResponseTooLargeError", [], core => new core.ProviderResponseTooLargeError({ maxBytes: 1, receivedBytes: 2 })],
  ["ProviderToolCallError", [], core => new core.ProviderToolCallError(toolCallFailure)],
  ["ValidationError", [], core => new core.ValidationError("x")],
  ["ToolNotRegisteredError", ["ValidationError"], core => new core.ToolNotRegisteredError("hash")],
  ["IndeterminateToolExecutionError", [], core => new core.IndeterminateToolExecutionError()],
  ["ConflictError", [], core => new core.ConflictError("x")],
  ["ParseError", [], core => new core.ParseError("x")],
  ["UnsupportedFeatureError", [], core => new core.UnsupportedFeatureError("x")],
  ["GuardrailTriggeredError", [], core => new core.GuardrailTriggeredError("input", "x")],
  ["ComputerUseExecutionError", ["ValidationError"], core => new core.ComputerUseExecutionError("call", [], new Error("x"))],
  ["EgressDeniedError", [], core => new core.EgressDeniedError({
    schemaVersion: 1, type: "egress_call_audit", id: "1", decision: "denied", provider: "p", modelId: "m", reason: "r", createdAt: 0
  })],
  ["ModelResolutionError", ["ConfigurationError"], core => new core.ModelResolutionError("unknown_model", "x")]
];

const matching = (value: unknown) => samples.map(([name]) => name).filter(name => value instanceof local[name]);

/** Shape of the classes published before the brand existed. */
const legacy = (() => {
  class ZhivexAIError extends Error {
    cause?: unknown;
    constructor(message: string) { super(message); this.name = this.constructor.name; }
  }
  class ValidationError extends ZhivexAIError {}
  class ConflictError extends ZhivexAIError {}
  class ToolNotRegisteredError extends ValidationError { code = "TOOL_NOT_REGISTERED"; }
  class AdapterValidationError extends ValidationError {}
  return { ZhivexAIError, ValidationError, ConflictError, ToolNotRegisteredError, AdapterValidationError };
})();

const named = (name: string, fields: object = {}) => Object.assign(new Error("x"), { name }, fields);

const model = (generate: LanguageModel["generate"]) =>
  ({ provider: "test", modelId: "test", capabilities: { tools: true }, generate }) as unknown as LanguageModel;

beforeAll(async () => {
  vi.resetModules();
  copy = await load();
});

describe("error identity across core copies", () => {
  it("covers every exported error class", () => {
    expect(copy.ZhivexAIError).not.toBe(local.ZhivexAIError);
    expect(Object.keys(errors).every(name => samples.some(([sample]) => sample === name))).toBe(true);
  });

  it.each(samples)("recognizes %s and its ancestors from another copy", (name, ancestors, create) => {
    const error = create(copy);
    // The brand alone identifies the class, even when bundlers rename it.
    error.name = "e";
    expect(Object.getPrototypeOf(error)).not.toBe(local[name].prototype);
    expect(matching(error).sort()).toEqual([...new Set(["ZhivexAIError", name, ...ancestors])].sort());
    expect(create(local) instanceof copy[name]).toBe(true);
  });

  it("keeps the brand out of serialized errors", () => {
    const error = new local.ProviderHTTPError("x", 500);
    expect(Object.getOwnPropertySymbols(error)).toEqual([]);
    expect(Object.keys(error)).not.toContain("constructor");
  });

  it("keeps ordinary instanceof semantics for subclasses defined outside core", () => {
    class LocalAdapterError extends local.ConfigurationError {}
    class ForeignAdapterError extends copy.ConfigurationError {}
    expect(new LocalAdapterError("x")).toBeInstanceOf(LocalAdapterError);
    expect(new ForeignAdapterError("x")).toBeInstanceOf(local.ConfigurationError);
    expect(new ForeignAdapterError("x") instanceof LocalAdapterError).toBe(false);
    expect(new copy.ConfigurationError("x") instanceof LocalAdapterError).toBe(false);
  });

  it("recognizes errors from copies published before the brand", () => {
    expect(matching(new legacy.ConflictError("x"))).toEqual(["ZhivexAIError", "ConflictError"]);
    expect(matching(new legacy.AdapterValidationError("x"))).toEqual(["ZhivexAIError", "ValidationError"]);
    expect(matching(new legacy.ToolNotRegisteredError("x"))).toEqual(["ZhivexAIError", "ValidationError", "ToolNotRegisteredError"]);
    expect(matching(named("ProviderToolCallError", { category: "provider-tool-call", retryable: false, effectsPossible: true })))
      .toEqual(["ZhivexAIError", "ProviderToolCallError"]);
    expect(matching(named("ProviderHTTPError", { status: 429 }))).toEqual(["ZhivexAIError", "ProviderHTTPError"]);
    expect(matching(named("GuardrailTriggeredError", { stage: "output" }))).toEqual(["ZhivexAIError", "GuardrailTriggeredError"]);
  });

  it("ignores unrelated values and errors", () => {
    class ValidationError extends Error { override name = "ValidationError"; }
    const hostile = Object.defineProperty(new Error("x"), "name", { get() { throw new Error("no"); } });
    for (const value of [
      undefined, null, "ValidationError", {}, new Error("x"), new TypeError("x"), hostile,
      new ValidationError("x"), named("ConflictError"), named("ProviderHTTPError"),
      named("ProviderToolCallError", { category: "other" }), named("GuardrailTriggeredError", { stage: "other" }),
      { name: "ProviderHTTPError", status: 500 }
    ]) {
      expect(matching(value)).toEqual([]);
    }
  });

  it("marks possible effects on a provider failure from another copy", async () => {
    let calls = 0;
    await expect(generateText({
      model: model(async () => {
        if (++calls > 1) throw new copy.ProviderToolCallError(toolCallFailure);
        return { messages: [{ role: "assistant", parts: [{ type: "tool-call", toolCall: { id: "c", name: "write", input: {} } }] }], finishReason: "tool-calls" };
      }),
      prompt: "go", maxSteps: 2,
      tools: { write: tool({ name: "write", schema: z.object({}), execute: () => ({}) }) }
    })).rejects.toMatchObject({ retryable: false, effectsPossible: true });
  });

  it("records diagnostics and retries conflicts from another copy", async () => {
    const store = createInMemoryAgentRunStore();
    const failing = createAgent({ store, model: model(async () => { throw new copy.ProviderToolCallError(toolCallFailure); }) });
    await expect(runAgent(failing, { runId: "failed", prompt: "go" })).rejects.toBeInstanceOf(local.ProviderToolCallError);
    const failed = await store.load("failed");
    expect(failed?.error).toMatchObject({ category: "provider-tool-call", diagnosticCode: "INVALID" });

    const done = await runAgent(createAgent({ store, model: model(async () => ({ messages: [createTextMessage("assistant", "ok")], text: "ok", finishReason: "stop" })) }), { runId: "run", prompt: "go" });
    await store.save({ ...done.state, status: "running", revision: (done.state.revision ?? 0) + 1 });
    const save = vi.fn(store.save.bind(store)).mockImplementationOnce(() => { throw new copy.ConflictError("stale"); });
    await expect(cancelAgentRun({ ...store, save }, "run")).resolves.toMatchObject({ status: "cancel_requested" });
    expect(save).toHaveBeenCalledTimes(2);
  });
});
