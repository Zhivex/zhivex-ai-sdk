import { expect, it } from "vitest";
import { calculateModelCost, defaultModelCatalog as catalog } from "../src/index.js";
it("captures verified current provider rates and promotion terms without substituting future rates", () => {
  for (const [provider, id, input, cached, output] of [
    ["openai", "gpt-5.6-sol", .005, .0005, .03],
    ["minimax", "MiniMax-M4", .0008, .00005, .0031],
    ["minimax", "MiniMax-M4-Highspeed", .0016, .0001, .0062],
    ["meta", "muse-ember-1.1", .00007, .000002, .00035],
    ["meta", "muse-ember-1.0", .0001, .000004, .0005],
    ["meta", "muse-spark-1.3", .00125, .00015, .00425],
    ["meta", "muse-spark-1.3-contributor", .0001, .000002, .0002],
    ["zai", "glm-5.3", .0014, .00026, .0044],
    ["zai", "glm-5.3-flashx", .00037, .000075, .00125],
    ["zai", "glm-5.3-flashx-legal", .00037, .000075, .00125],
    ["gemini", "gemini-4-argon", .004, .0002, .02],
    ["vertex", "gemini-4-argon", .004, .0002, .02],
    ["gemini", "gemini-3.8-flash", .00075, .000075, .00375]
  ] as const) expect(catalog.find(provider, id)).toMatchObject({ inputCostPer1kTokens: input, cachedInputCostPer1kTokens: cached, outputCostPer1kTokens: output });
  expect(catalog.find("openai", "gpt-5.6-sol")).toMatchObject({ cacheWriteCostPer1kTokens: .00625, pricingTerms: { verifiedAt: "2026-12-03" } });
  expect(catalog.find("openai", "gpt-5.6-sol")?.pricingTerms).not.toHaveProperty("validThrough");
  expect(catalog.find("openai", "gpt-5.6-sol")?.pricingTerms).not.toHaveProperty("guaranteedThrough");
  expect(catalog.find("gemini", "gemini-4-argon")?.lifecycle).toMatchObject({ deprecatedAt: "2026-12-01", retiredAt: "2026-12-15" });
  expect(catalog.find("vertex", "gemini-4-argon")?.lifecycle).toBeUndefined();
  expect(catalog.find("gemini", "gemini-3.8-flash")?.pricingTerms?.validThrough).toBe("2026-12-31");
  for (const model of ["qwen-audio-3.1-tts-flash", "qwen-audio-3.1-tts-plus", "qwen-audio-3.1-tts-next"]) expect(catalog.find("qwen", model)).toBeDefined();
});

it.each([
  ["gemini", "gemini-4-carbon"],
  ["gemini", "gemini-4-argon"],
  ["vertex", "gemini-4-argon"]
] as const)("values cached and uncached usage for %s/%s at standard rates", (provider, modelId) => {
  const result = calculateModelCost({
    catalog, provider, modelId,
    usage: { inputTokens: 2_000, cachedInputTokens: 1_000, cacheWriteTokens: 0, outputTokens: 1_000 }
  });
  expect(result.status).toBe("known");
  expect(result.amount).toBeCloseTo(.0242, 10);
});

it("values the GPT-5.6 alias with both cache write lifetimes", () => {
  const result = calculateModelCost({
    catalog, provider: "openai", modelId: "gpt-5.6",
    usage: {
      inputTokens: 4_000, cachedInputTokens: 1_000, cacheWriteTokens: 2_000, outputTokens: 1_000,
      cacheWriteTokensDetails: { ttl30mTokens: 1_000, ttl12hTokens: 1_000 }
    }
  });
  expect(result.status).toBe("known");
  expect(result.amount).toBeCloseTo(.05425, 10);
  expect(result.cacheWriteDetails?.ttl30m.ratePer1kTokens).toBe(.00625);
  expect(result.cacheWriteDetails?.ttl12h.ratePer1kTokens).toBe(.0125);
});
