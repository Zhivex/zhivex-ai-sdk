import { expect, it, vi } from "vitest";
import { z } from "zod";
import { createMockLanguageModel, generateText, streamText, generateObject, streamObject, Output, UnsupportedFeatureError,
  type GenerateTextOptions, type ModelMessage } from "../src/index.js";

const audio: ModelMessage[] = [{ role: "user", parts: [
  { type: "text", text: "transcribe" }, { type: "audio", mediaType: "audio/wav", data: "UklGRg==" }
] }];

const fixture = (reasoning: boolean) => createMockLanguageModel({
  capabilities: { reasoning },
  responses: [{ text: "ok", messages: [] }],
  streamEvents: [[{ type: "text-delta", textDelta: "ok" }, { type: "finish", finishReason: "stop" }]]
});

it.each([false, true])("validates the selected model and final messages before dispatch (stream=%s)", async streaming => {
  const call = async (options: GenerateTextOptions) =>
    streaming ? streamText(options).collect() : generateText(options);
  const initial = fixture(true);
  const final = fixture(false);
  const dispatch = vi.spyOn(final, streaming ? "stream" : "generate");
  const before = vi.fn();
  await expect(call({ model: initial, prompt: "hi", reasoning: { effort: "low" },
    prepareStep: () => ({ model: final }), onBeforeModelStep: before
  })).rejects.toThrow(UnsupportedFeatureError);
  await expect(call({ model: initial, prompt: "hi", prepareStep: () => ({ model: final, messages: audio }),
    onBeforeModelStep: before
  })).rejects.toThrow(/audio/);
  await expect(call({ model: final, messages: audio })).rejects.toThrow(/audio/);
  expect(dispatch).not.toHaveBeenCalled();
  expect(before).not.toHaveBeenCalled();

  await expect(call({ model: final, messages: audio, reasoning: { effort: "low" },
    prepareStep: () => ({ model: initial, messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] })
  })).resolves.toMatchObject({ text: "ok" });
});

it("resolves per-call capabilities without changing the model", async () => {
  const model = fixture(false);
  model.resolveCapabilities = ({ providerOptions }) => ({
    ...model.capabilities, audioInput: providerOptions?.audio === true, reasoning: true
  });
  await expect(generateText({ model, messages: audio, providerOptions: { audio: true },
    reasoning: { effort: "low" } })).resolves.toMatchObject({ text: "ok" });
  expect(model.capabilities.audioInput).toBe(false);
  await expect(generateText({ model, messages: audio })).rejects.toThrow(/audio/);
});

it.each([false, true])("selects output mode after the model override (stream=%s)", async streaming => {
  const schema = z.object({ ok: z.boolean() });
  const text = '{"ok":true}';
  for (const native of [true, false]) {
    const model = createMockLanguageModel({ capabilities: { structuredOutput: !native } });
    const last = createMockLanguageModel({
      capabilities: { structuredOutput: native },
      responses: [{ text, messages: [] }, { text, messages: [] }],
      streamEvents: [[{ type: "text-delta", textDelta: text }, { type: "finish", finishReason: "stop" }]]
    });
    const request = { model, prompt: "hi", prepareStep: () => ({ model: last }) };
    const result = await (streaming ? streamObject({ ...request, schema }).collect() : generateObject({ ...request, schema }));
    expect(result.objectMode).toBe(native ? "native" : "prompted");
    expect(result.object).toEqual({ ok: true });
    const output = await generateText({ ...request, output: Output.object({ schema }) });
    expect(output.output).toEqual({ ok: true });
    for (const step of [result.steps[0]!, output.steps[0]!]) {
      expect(step.request.structuredOutput?.mode).toBe(native ? "native" : undefined);
      expect(step.request.messages.some(message => message.role === "system")).toBe(!native);
    }
  }
});
