import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import {
  createMockLanguageModel, Output, tool, toolInputJsonSchema,
  type LanguageModel, type ModelGenerateInput, type StandardSchemaV1
} from "@zhivex-ai/core";
import { createGateway, type GatewayRequest } from "../src/index.js";

const base: GatewayRequest = { primary: { provider: "openai", modelId: "m" }, messages: [{ role: "user", content: "hi" }] };
const document = { type: "object", properties: { id: { type: "string" } }, required: ["id"] };
const schema: StandardSchemaV1<{ id: string }> = {
  "~standard": {
    version: 1, vendor: "test",
    validate: async (value) => {
      const id = (value as { id?: unknown }).id;
      return typeof id === "string" ? { value: { id: id.toUpperCase() } } : { issues: [{ message: "bad id" }] };
    }
  }
};

const setup = (structuredOutput: boolean, text = '{"id":"a1"}') => {
  const calls: ModelGenerateInput[] = [];
  const mock = createMockLanguageModel({
    capabilities: { structuredOutput, jsonMode: true },
    responses: [{ text, finishReason: "stop", messages: [{ role: "assistant", parts: [{ type: "text", text }] }] }],
    streamEvents: [[{ type: "text-delta", textDelta: text }, { type: "finish", finishReason: "stop" }]]
  });
  const model: LanguageModel = {
    ...mock,
    generate: (input) => { calls.push(input); return mock.generate(input); },
    stream: (input) => { calls.push(input); return mock.stream!(input); }
  };
  return { calls, gateway: createGateway({ adapters: { openai: { name: "openai", languageModel: () => model } } }) };
};

it("infers gateway output types and keeps existing call sites compiling", async () => {
  const repoRoot = path.resolve(import.meta.dirname, "../../..");
  const project = path.join(import.meta.dirname, "fixtures/generation-api-types/tsconfig.json");
  await expect(promisify(execFile)(path.join(repoRoot, "node_modules/.bin/tsc"), ["--project", project, "--pretty", "false"], { cwd: repoRoot }))
    .resolves.toMatchObject({ stdout: "", stderr: "" });
}, 30_000);

describe.each([true, false])("Standard Schema through the gateway (native: %s)", (native) => {
  const expectSent = (input: ModelGenerateInput) => {
    if (native) expect(toolInputJsonSchema(input.structuredOutput!.schema)).toEqual(document);
    else expect(JSON.stringify(input.messages)).toContain('\\"required\\"');
  };
  const objectMode = native ? "native" : "prompted";

  it("validates output and forwards tools", async () => {
    const output = Output.object({ schema, jsonSchema: document });
    const tools = { lookup: tool({ name: "lookup", schema, jsonSchema: document, execute: ({ id }) => id }) };
    for (const stream of [false, true]) {
      const { gateway, calls } = setup(native);
      const request = { ...base, output, tools };
      const result = stream ? await gateway.streamText(request).collect() : await gateway.generate(request);
      expect(result.output).toEqual({ id: "A1" });
      expectSent(calls[0]!);
      expect(toolInputJsonSchema((calls[0]!.tools!.lookup as typeof tools.lookup).schema)).toEqual(document);
    }
  });

  it("supports generateObject and streamObject", async () => {
    for (const stream of [false, true]) {
      const { gateway, calls } = setup(native);
      const request = { ...base, schema, jsonSchema: document };
      const result = stream ? await gateway.streamObject(request).collect() : await gateway.generateObject(request);
      expect(result).toMatchObject({ object: { id: "A1" }, objectMode });
      expectSent(calls[0]!);
    }
  });

  it("rejects invalid output", async () => {
    await expect(setup(native, "{}").gateway.generateObject({ ...base, schema, jsonSchema: document })).rejects.toThrow(/bad id/);
  });
});
