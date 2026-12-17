import { describe, expect, it } from "vitest";

import { generateText, streamText } from "../src/index.js";
import { integrationLanguageProviders } from "./integration-registry.js";
import { textRequestOptions } from "./integration-text-profile.js";

const textProviders = integrationLanguageProviders;
const streamingProviders = integrationLanguageProviders.filter((provider) => provider.supports.streaming);

const describeTextIntegration = textProviders.length ? describe : describe.skip;
const describeStreamingIntegration = streamingProviders.length ? describe : describe.skip;

describeTextIntegration("generateText capability integration", () => {
  for (const provider of textProviders) {
    it(`${provider.name} generates text with the common SDK contract`, async () => {
      const result = await generateText({
        model: provider.createModel(),
        prompt: "Reply with exactly: zx-text-cert-7f3k-ok",
        ...textRequestOptions(provider)
      });

      expect(result.text.toLowerCase()).toContain("zx-text-cert-7f3k-ok");
      if (provider.name === "deepseek") expect(result.finishReason).toBe("stop");
      else expect(result.finishReason).toBeDefined();
      expect(result.usage?.totalTokens ?? result.usage?.inputTokens ?? 0).toBeGreaterThan(0);
    });
  }
});


describeStreamingIntegration("streamText capability integration", () => {
  for (const provider of streamingProviders) {
    it(`${provider.name} streams text with the common SDK contract`, async () => {
      const result = streamText({
        model: provider.createModel(),
        prompt: "Reply with exactly: zx-stream-cert-7f3k-ok",
        ...textRequestOptions(provider)
      });

      const chunks: string[] = [];
      for await (const chunk of result.textStream) {
        chunks.push(chunk);
      }

      const final = await result.collect();
      expect(chunks.join("")).not.toHaveLength(0);
      expect(final.text.toLowerCase()).toContain("zx-stream-cert-7f3k-ok");
      if (provider.name === "deepseek") {
        expect(chunks.join("")).toBe(final.text);
        expect(final.finishReason).toBe("stop");
      } else {
        expect(final.finishReason).toBeDefined();
      }
    });
  }
});
