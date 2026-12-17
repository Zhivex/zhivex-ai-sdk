import { describe, expect, it } from "vitest";

import { generateText } from "../src/index.js";
import { integrationLanguageProviders } from "./integration-registry.js";
import { reasoningProbe } from "./integration-text-profile.js";

const reasoningProviders = integrationLanguageProviders.filter((provider) => provider.supports.reasoning);
const describeReasoningIntegration = reasoningProviders.length ? describe : describe.skip;

describeReasoningIntegration("reasoning capability integration", () => {
  for (const provider of reasoningProviders) {
    it(`${provider.name} accepts the common reasoning config`, async () => {
      const { expected, ...request } = reasoningProbe(provider);
      const result = await generateText({
        model: provider.createModel(),
        ...request
      });

      if (provider.name === "deepseek") {
        expect(result.text.trim()).toBe(expected);
        expect(result.finishReason).toBe("stop");
        expect(result.usage?.reasoningTokens).toBeGreaterThan(0);
      } else {
        expect(result.text.toLowerCase()).toContain(expected);
        expect(result.finishReason).toBeDefined();
      }
    });
  }
});
