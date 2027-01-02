import { expect, expectTypeOf, it } from "vitest";
import { z } from "zod";
import {
  Output, createAgent, createMockLanguageModel, generateObject, generateText, runAgent, streamText, tool,
  type AdaptedStandardSchema, type InferGenerateOutput, type InferStandardSchemaOutput, type StandardAgentDefinition,
  type StandardGenerateObjectOptions, type StandardSchemaV1
} from "../src/index.js";

const text = '{"id":"a1"}';
const model = () => createMockLanguageModel({
  responses: [{ text, finishReason: "stop", messages: [{ role: "assistant", parts: [{ type: "text", text }] }] }],
  streamEvents: [[{ type: "text-delta", textDelta: text }, { type: "finish", finishReason: "stop" }]]
});
const schema = z.object({ id: z.string() });
const standard = { "~standard": schema["~standard"] };

it("infers output through the SDK facade", async () => {
  const result = await generateText({ model: model(), prompt: "go", output: Output.object({ schema }) });
  expectTypeOf(result.output).toEqualTypeOf<{ id: string } | undefined>();
  expect(result.output?.id).toBe("a1");
  const streamed = await streamText({ model: model(), prompt: "go", output: Output.text() }).collect();
  expectTypeOf(streamed.output).toEqualTypeOf<string | undefined>();
  expect(streamed.output).toBe(text);
});

it("accepts Standard Schema through the SDK facade", async () => {
  const result = await generateText({ model: model(), prompt: "go", output: Output.object({ schema: standard }) });
  expectTypeOf(result.output).toEqualTypeOf<{ id: string } | undefined>();
  expect(result.output).toEqual({ id: "a1" });
  expect((await generateObject({ model: model(), prompt: "go", schema: standard })).object).toEqual({ id: "a1" });
  expect(await tool({ name: "lookup", schema: standard, execute: ({ id }) => id }).execute({ id: "a1" })).toBe("a1");
});

it("exposes the Standard Schema types and agent support through the SDK facade", async () => {
  const validator: StandardSchemaV1<{ id: string }> = standard;
  const definition: StandardAgentDefinition<ReturnType<typeof model>, unknown, { id: string }> = { model: model(), outputSchema: validator };
  const result = await runAgent(createAgent(definition), { prompt: "go" });
  expectTypeOf(result.finalOutput).toEqualTypeOf<InferStandardSchemaOutput<typeof standard> | undefined>();
  expectTypeOf<InferGenerateOutput<{ type: "object"; schema: AdaptedStandardSchema<typeof standard> }>>().toEqualTypeOf<{ id: string }>();
  expectTypeOf<StandardGenerateObjectOptions<typeof standard>["schema"]>().toEqualTypeOf(standard);
  expect(result.finalOutput).toEqual({ id: "a1" });
});
