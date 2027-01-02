import { expect, it, vi } from "vitest";
import { generateText, UnsupportedFeatureError } from "@zhivex-ai/core";
import { createAzureOpenAI } from "../src/index.js";

it("validates opaque deployments against the per-call base model", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const fetch = vi.fn(async () => Response.json({
    choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }]
  })) as unknown as typeof globalThis.fetch;
  const azure = createAzureOpenAI({
    apiKey: "test", endpoint: "https://example.openai.azure.com", fetch, unknownModelCapabilities: "conservative",
    deployments: { tuned: { model: "gpt-4o", capabilities: { vision: false } } }
  });
  try {
    expect(azure("tuned").capabilities).toMatchObject({ tools: true, vision: false });
    const model = azure("opaque-policy-test");
    await expect(generateText({ model, prompt: "hi", reasoning: { effort: "low" } })).rejects.toBeInstanceOf(UnsupportedFeatureError);
    expect(fetch).not.toHaveBeenCalled();
    const result = await generateText({ model, prompt: "hi", reasoning: { effort: "low" }, providerOptions: { baseModel: "gpt-5" } });
    expect(result.text).toBe("ok");
  } finally {
    warn.mockRestore();
  }
});
