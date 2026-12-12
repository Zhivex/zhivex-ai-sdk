import { describe, expect, it } from "vitest";
import { z } from "zod";

import { embed, generateObject, generateText, streamText, textPart, tool, user } from "@zhivex-ai/core";
import { createOpenAI } from "../src/index.js";
import { requiresChatCompletionTokenLimit, supportsOpenAIModernResponses } from "../src/model-profiles.js";

const apiKey = process.env.OPENAI_API_KEY;
const baseURL = process.env.OPENAI_BASE_URL;
const textModelId = process.env.OPENAI_INTEGRATION_MODEL ?? "gpt-5.6-luna";
const embeddingModelId = process.env.OPENAI_INTEGRATION_EMBEDDING_MODEL ?? "text-embedding-3-small";
const usesModernResponses = supportsOpenAIModernResponses(textModelId);
const deterministicTemperature = usesModernResponses ? {} : { temperature: 0 };
const generationMaxTokens = usesModernResponses ? 128 : 32;

const describeIntegration = apiKey ? describe : describe.skip;

describeIntegration("openai adapter integration", () => {
  const provider = () =>
    createOpenAI({
      apiKey,
      baseURL
    });

  it("generates text against the real OpenAI API", async () => {
    const result = await generateText({
      model: provider()(textModelId),
      prompt: "Reply with exactly: integration-openai-ok",
      ...deterministicTemperature,
      maxTokens: generationMaxTokens
    });

    expect(result.text.toLowerCase()).toContain("integration-openai-ok");
    expect(result.finishReason).toBeDefined();
    expect(result.usage?.totalTokens).toBeGreaterThan(0);
  });

  it.skipIf(!requiresChatCompletionTokenLimit(textModelId))("respects the completion token limit in Chat Completions", async () => {
    const result = await generateText({
      model: provider()(textModelId),
      prompt: "Reply with just OK.",
      maxTokens: generationMaxTokens,
      providerOptions: { apiMode: "chat", store: false }
    });

    expect(result.text.trim()).toBe("OK");
    expect(result.usage?.outputTokens).toBeGreaterThan(0);
    expect(result.usage?.outputTokens).toBeLessThanOrEqual(generationMaxTokens);
  });

  it.skipIf(textModelId !== "gpt-6.3-astra")("accepts a synthetic audio clip in Responses", async () => {
    const pcm = new Uint8Array(16_000);
    const samples = new DataView(pcm.buffer);
    for (let i = 0; i < pcm.length / 2; i++) {
      samples.setInt16(i * 2, Math.round(8000 * Math.sin(2 * Math.PI * 440 * i / 16000)), true);
    }
    const result = await generateText({
      model: provider()(textModelId),
      messages: [user([
        { type: "audio", data: pcm, mediaType: "audio/pcm", providerMetadata: { sampleRate: 16000 } },
        textPart("Does this contain a steady tone or spoken words? Reply with TONE or SPEECH.")
      ])],
      maxTokens: 256,
      reasoning: { effort: "low" },
      providerOptions: { store: false }
    });
    expect(result.text.toUpperCase()).toContain("TONE");
  });

  it("streams text against the real OpenAI API", async () => {
    const result = streamText({
      model: provider()(textModelId),
      prompt: "Reply with exactly: integration-openai-stream-ok",
      ...deterministicTemperature,
      maxTokens: generationMaxTokens
    });

    const chunks: string[] = [];
    for await (const chunk of result.textStream) {
      chunks.push(chunk);
    }

    const final = await result.collect();
    expect(chunks.join("")).not.toHaveLength(0);
    expect(final.text.toLowerCase()).toContain("integration-openai-stream-ok");
    expect(final.finishReason).toBeDefined();
  });

  it("runs a real tool loop against the OpenAI API", async () => {
    const result = await generateText({
      model: provider()(textModelId),
      prompt: "Call the sum tool with a=2 and b=3, then answer with only the numeric result.",
      ...deterministicTemperature,
      maxTokens: usesModernResponses ? 256 : 128,
      maxSteps: 2,
      tools: {
        sum: tool({
          name: "sum",
          description: "Adds two integers and returns the total.",
          schema: z.object({
            a: z.number().int(),
            b: z.number().int()
          }),
          execute: ({ a, b }) => ({ total: a + b })
        })
      },
      toolChoice: "auto"
    });

    expect(result.toolResults[0]?.toolName).toBe("sum");
    expect(result.text).toContain("5");
  });

  it("produces native structured output against the real OpenAI API", async () => {
    const result = await generateObject({
      model: provider()(textModelId),
      prompt: "Return a city-country pair for Buenos Aires, Argentina.",
      ...deterministicTemperature,
      schema: z.object({
        city: z.string(),
        country: z.string()
      }),
      mode: "native"
    });

    expect(result.objectMode).toBe("native");
    expect(result.object.city.toLowerCase()).toContain("buenos");
    expect(result.object.country.toLowerCase()).toContain("argentina");
  });

  it("embeds text against the real OpenAI API", async () => {
    const result = await embed({
      model: provider().embeddingModel(embeddingModelId),
      value: "OpenAI integration test vector"
    });

    expect(result.embeddings).toHaveLength(1);
    expect(result.embeddings[0]?.length ?? 0).toBeGreaterThan(0);
    expect(result.usage?.totalTokens ?? result.usage?.inputTokens ?? 0).toBeGreaterThan(0);
  });
});
