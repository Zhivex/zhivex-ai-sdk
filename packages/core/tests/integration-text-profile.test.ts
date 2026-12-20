import { afterEach, describe, expect, it, vi } from "vitest";
import { generateText, streamText } from "../src/index.js";
import { reasoningProbe, textRequestOptions } from "./integration-text-profile.js";

describe("provider smoke requests", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("isolates DeepSeek copy settings from high-effort reasoning on the wire", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "synthetic");
    vi.stubEnv("DEEPSEEK_BASE_URL", undefined);
    vi.stubEnv("DEEPSEEK_INTEGRATION_MODEL", "deepseek-v4-flash");
    vi.stubEnv("ZHIVEX_INTEGRATION_PROVIDER", "deepseek");
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }))
      .mockResolvedValueOnce(new Response(
        'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
      ))
      .mockResolvedValueOnce(Response.json({
        choices: [{ message: { content: "391" }, finish_reason: "stop" }],
        usage: { completion_tokens_details: { reasoning_tokens: 12 } }
      }));
    vi.stubGlobal("fetch", fetch);
    const { integrationLanguageProviders } = await import("./integration-registry.js");
    const provider = integrationLanguageProviders.find(p => p.name === "deepseek")!;
    const model = provider.createModel();
    const copy = { model, prompt: "Reply with exactly: ok", ...textRequestOptions(provider) };
    await generateText(copy);
    await streamText(copy).collect();
    const { expected, ...request } = reasoningProbe(provider);
    const result = await generateText({ model, ...request });
    expect(result.text).toBe(expected);
    expect(result.usage?.reasoningTokens).toBe(12);

    const bodies = fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(bodies).toHaveLength(3);
    for (const [index, body] of bodies.slice(0, 2).entries()) {
      expect(body).toMatchObject({ stream: index === 1, thinking: { type: "disabled" }, temperature: 0 });
      expect(body).not.toHaveProperty("reasoning_effort");
    }
    expect(bodies[2]).toMatchObject({ thinking: { type: "enabled" }, reasoning_effort: "high", max_tokens: 512 });
    expect(bodies[2]).not.toHaveProperty("temperature");
  });

  it("preserves the other providers' temperature controls, markers and token budgets", () => {
    const provider = {
      name: "example", createModel: vi.fn(), temperature: 0.4, omitTemperatureForReasoning: true,
      supports: { streaming: true, tools: true, embeddings: false, reasoning: { effort: "low" as const } }
    };
    expect(textRequestOptions(provider)).toEqual({ temperature: 0.4, maxTokens: 32 });
    expect(textRequestOptions({ ...provider, omitTemperature: true, textMaxTokens: 128 })).toEqual({ maxTokens: 128 });
    expect(reasoningProbe(provider)).toEqual({
      prompt: "Reply with exactly: integration-example-reasoning-ok",
      expected: "integration-example-reasoning-ok", reasoning: { effort: "low" }, maxTokens: 64
    });
  });
});
