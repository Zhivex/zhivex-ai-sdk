import { expect, expectTypeOf, it } from "vitest";
import { z } from "zod";
import { Output, createMockLanguageModel, generateObject, generateText, streamText, tool } from "../src/index.js";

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
