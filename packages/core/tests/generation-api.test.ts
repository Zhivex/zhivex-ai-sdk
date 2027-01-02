import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  Output,
  ValidationError,
  createCachedGenerateMiddleware,
  createInMemoryGenerateCache,
  createMockLanguageModel,
  dynamicTool,
  generateObject,
  generateText,
  jsonSchema,
  streamObject,
  streamText,
  testToolDefinition,
  tool,
  toolInputJsonSchema,
  wrapLanguageModel,
  type GenerateResult,
  type GenerateTextOptions,
  type LanguageModel,
  type ModelGenerateInput,
  type StandardGenerateObjectOptions,
  type StandardSchemaV1,
  type ToolCall
} from "../src/index.js";
import { isStandardSchema } from "../src/standard-schema.js";

type Order = { id: string };
const document = { type: "object", properties: { id: { type: "string" } }, required: ["id"] };

const validate = (value: unknown) => {
  const id = (value as { id?: unknown } | null)?.id;
  return typeof id === "string"
    ? { value: { id: id.toUpperCase() } }
    : { issues: [{ message: "Expected a string", path: [{ key: "id" }] }] };
};

const orderSchema = (options: { async?: boolean; convert?: ((target: string) => Record<string, unknown>) | false } = {}): StandardSchemaV1<Order> => {
  const convert = options.convert ?? (() => document);
  return {
    "~standard": {
      version: 1,
      vendor: "test",
      validate: options.async ? async (value) => validate(value) : validate,
      ...(convert ? { jsonSchema: { input: ({ target }) => convert(target), output: ({ target }) => convert(target) } } : {})
    }
  };
};

const textResult = (text: string): GenerateResult => ({
  text, finishReason: "stop", messages: [{ role: "assistant", parts: [{ type: "text", text }] }]
});
const callResult = (input: ToolCall["input"]): GenerateResult => ({
  finishReason: "tool-calls",
  messages: [{ role: "assistant", parts: [{ type: "tool-call", toolCall: { id: "c1", name: "lookup", input } }] }]
});

const mock = (responses: GenerateResult[], structuredOutput = true) => {
  const requests: ModelGenerateInput[] = [];
  const base = createMockLanguageModel({
    responses,
    capabilities: { structuredOutput },
    streamEvents: responses.map((response) => [
      ...(response.messages ?? []).flatMap((message) => message.parts.flatMap((part) =>
        part.type === "tool-call" ? [{ type: "tool-call" as const, toolCall: part.toolCall }]
          : part.type === "text" ? [{ type: "text-delta" as const, textDelta: part.text }] : [])),
      { type: "finish" as const, finishReason: response.finishReason ?? "stop" }
    ])
  });
  const model: LanguageModel = {
    ...base,
    generate: (input) => { requests.push(input); return base.generate(input); },
    stream: (input) => { requests.push(input); return base.stream!(input); }
  };
  return { model, requests };
};

const runners = {
  generateText: (options: GenerateTextOptions) => generateText(options),
  streamText: (options: GenerateTextOptions) => streamText(options).collect()
};
const objectRunners = {
  generateObject: (options: StandardGenerateObjectOptions<StandardSchemaV1<Order>>) => generateObject(options),
  streamObject: (options: StandardGenerateObjectOptions<StandardSchemaV1<Order>>) => streamObject(options).collect()
};

it("infers output types and keeps existing call sites compiling", async () => {
  const repoRoot = path.resolve(import.meta.dirname, "../../..");
  const fixture = path.join(import.meta.dirname, "fixtures/generation-api-types/tsconfig.json");
  await expect(promisify(execFile)(path.join(repoRoot, "node_modules/.bin/tsc"), ["--project", fixture], { cwd: repoRoot }))
    .resolves.toMatchObject({ stdout: "", stderr: "" });
}, 30_000);

describe.each([false, true])("Standard Schema (async: %s)", (async) => {
  const schema = orderSchema({ async });

  describe.each(Object.entries(runners))("%s", (_name, run) => {
    it("sends the JSON Schema and returns the validated output", async () => {
      const { model, requests } = mock([textResult('{"id":"a1"}')]);
      const result = await run({ model, prompt: "go", output: Output.object({ schema }) });
      expect(result.output).toEqual({ id: "A1" });
      expect(toolInputJsonSchema(requests[0]!.structuredOutput!.schema)).toEqual(document);
    });

    it.each([undefined, () => undefined])("prompts with the JSON Schema when native output is unavailable", async (prepareStep) => {
      const { model, requests } = mock([textResult('{"id":"a1"}')], false);
      const result = await run({ model, prompt: "go", output: Output.object({ schema }), ...(prepareStep ? { prepareStep } : {}) });
      expect(result.output).toEqual({ id: "A1" });
      expect(requests[0]!.structuredOutput).toBeUndefined();
      expect(JSON.stringify(requests[0]!.messages)).toContain('\\"required\\"');
    });

    it("reports invalid output", async () => {
      const { model } = mock([textResult('{"id":1}')]);
      await expect(run({ model, prompt: "go", output: Output.object({ schema }) }))
        .rejects.toThrow("Structured output validation failed: id: Expected a string");
    });

    it("validates tool input", async () => {
      const execute = vi.fn((input: Order) => input.id);
      const lookup = tool({ name: "lookup", schema, execute });
      const { model, requests } = mock([callResult({ id: "a1" }), textResult("done")]);
      const result = await run({ model, prompt: "go", maxSteps: 2, tools: { lookup } });
      expect(execute.mock.calls[0]![0]).toEqual({ id: "A1" });
      expect(result.toolResults[0]!.output).toBe("A1");
      expect(toolInputJsonSchema((requests[0]!.tools!.lookup as typeof lookup).schema)).toEqual(document);
    });

    it("rejects invalid tool input", async () => {
      const lookup = tool({ name: "lookup", schema, execute: () => "never" });
      await expect(run({ model: mock([callResult({})]).model, prompt: "go", tools: { lookup } }))
        .rejects.toThrow('Invalid input for tool "lookup": id: Expected a string');
      const result = await run({
        model: mock([callResult({})]).model, prompt: "go", tools: { lookup },
        toolExecution: { validationErrorMode: "tool-result" }
      });
      expect(JSON.stringify(result.toolResults[0])).toContain('"issues":[{"code":"custom","path":["id"]}]');
    });
  });

  describe.each(Object.entries(objectRunners))("%s", (_name, run) => {
    it("returns the validated object in both modes", async () => {
      for (const mode of ["native", "prompted"] as const) {
        const { model, requests } = mock([textResult('{"id":"a1"}')]);
        const result = await run({ model, prompt: "go", schema, mode, jsonSchema: document });
        expect(result).toMatchObject({ object: { id: "A1" }, objectMode: mode });
        expect("jsonSchema" in requests[0]!).toBe(false);
      }
    });

    it("reports invalid output", async () => {
      await expect(run({ model: mock([textResult("{}")]).model, prompt: "go", schema })).rejects.toThrow(ValidationError);
    });
  });

  it("works with dynamicTool and testToolDefinition", async () => {
    const lookup = dynamicTool({ name: "lookup", inputSchema: schema, jsonSchema: document, execute: (input) => (input as Order).id });
    expect("jsonSchema" in lookup).toBe(false);
    expect(await testToolDefinition(lookup, { id: "a1" })).toMatchObject({ ok: true });
    expect(await testToolDefinition(lookup, {})).toMatchObject({ ok: false });
  });
});

describe("Standard Schema conversion", () => {
  it("keeps Zod schemas on their existing path", () => {
    const schema = z.object({ id: z.string() });
    expect(isStandardSchema(schema)).toBe(false);
    expect(isStandardSchema({ _def: {}, safeParse() {}, "~standard": orderSchema()["~standard"] })).toBe(false);
    expect(isStandardSchema(null)).toBe(false);
    expect(Output.object({ schema }).schema).toBe(schema);
    expect(tool({ name: "lookup", schema, execute: () => null }).schema).toBe(schema);
    expect(() => Output.object({ schema: jsonSchema({}) as any })).toThrow(/Zod schema or a Standard Schema/);
  });

  it("accepts callable schemas and drops validators attached to the document", () => {
    const props = z.object({ id: z.string() })["~standard"] as unknown as StandardSchemaV1<Order>["~standard"];
    const callable = Object.assign(() => undefined, { "~standard": props });
    const converted = toolInputJsonSchema(Output.object({ schema: callable }).schema);
    expect(converted).toMatchObject({ type: "object", required: ["id"] });
    expect("~standard" in converted).toBe(false);
  });

  it("falls back to draft 2020-12 and reports conversion failures", () => {
    const modern = orderSchema({ convert: (target) => { if (target === "draft-07") throw new Error("unsupported"); return { title: target }; } });
    expect(toolInputJsonSchema(Output.object({ schema: modern }).schema)).toEqual({ title: "draft-2020-12" });
    expect(() => Output.object({ schema: orderSchema({ convert: () => { throw new Error("no"); } }) })).toThrow(/cannot be represented/);
    expect(() => Output.object({ schema: orderSchema({ convert: () => null as any }) })).toThrow(/cannot be represented/);
  });

  it("requires an explicit JSON Schema when the library provides none", async () => {
    const schema = orderSchema({ convert: false });
    expect(() => Output.object({ schema })).toThrow(/does not provide JSON Schema/);
    expect(() => tool({ name: "lookup", schema, execute: () => null })).toThrow(ValidationError);
    await expect(generateObject({ model: mock([]).model, prompt: "go", schema })).rejects.toThrow(ValidationError);
    expect(() => Output.object({ schema, jsonSchema: [] as any })).toThrow(/must be a JSON Schema object/);
    expect(toolInputJsonSchema(Output.object({ schema, jsonSchema: document }).schema)).toEqual(document);
  });

  it("formats issues without a path and refuses async validation in synchronous callers", () => {
    const schema: StandardSchemaV1 = { "~standard": { version: 1, vendor: "test", validate: () => ({ issues: [{ message: "bad" }] }) } };
    expect(Output.object({ schema, jsonSchema: {} }).schema.safeParse(1)).toMatchObject({ success: false, error: { message: "bad" } });
    expect(Output.object({ schema: orderSchema() }).schema.safeParse({ id: "a" })).toEqual({ success: true, data: { id: "A" } });
    expect(() => Output.object({ schema: orderSchema({ async: true }) }).schema.safeParse({})).toThrow(/asynchronously/);
  });

  it("supports default cache keys", async () => {
    const { model, requests } = mock([textResult('{"id":"a1"}')]);
    const cached = wrapLanguageModel(model, [createCachedGenerateMiddleware({ cache: createInMemoryGenerateCache() })]);
    for (let i = 0; i < 2; i += 1) {
      expect((await generateText({ model: cached, prompt: "go", output: Output.object({ schema: orderSchema() }) })).output).toEqual({ id: "A1" });
    }
    expect(requests).toHaveLength(1);
  });
});
