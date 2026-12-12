import { expect, it, vi } from "vitest";
import { createAzureOpenAI } from "../../azure-openai/src/index.js";
import { createBedrock } from "../../bedrock/src/index.js";
import { createGateway } from "../../gateway/src/index.js";
import { generateText } from "../src/index.js";

it("applies the same per-call Azure profile directly and through Gateway", async () => {
  const fetch = vi.fn(async () => Response.json({
    id: "resp_1", status: "completed",
    output: [{ type: "message", content: [{ type: "output_text", text: "ok" }] }]
  }));
  const azure = createAzureOpenAI({
    apiKey: "test", endpoint: "https://example.openai.azure.com", fetch: fetch as typeof globalThis.fetch,
    deployments: { prod: { model: "gpt-4o-mini" } }
  });
  const gateway = createGateway({ adapters: { "azure-openai": azure } });
  const options = { reasoning: { effort: "max" as const }, providerOptions: { baseModel: "gpt-6-astra" } };
  const direct = await generateText({ model: azure("prod"), prompt: "hello", ...options });
  const routed = await gateway.generate({
    primary: { provider: "azure-openai", modelId: "prod" },
    messages: [{ role: "user", content: "hello" }], ...options
  });
  expect(routed).toMatchObject({ text: direct.text, modelUsed: "prod" });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(azure("prod").capabilities.reasoningEfforts).toBeUndefined();
});

it("keeps the Bedrock command, accounting and reported target aligned", async () => {
  const send = vi.fn(async (_command: { input: { modelId: string } }) => ({
    stopReason: "end_turn", output: { message: { content: [{ text: "ok" }] } },
    usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 }
  }));
  const bedrock = createBedrock({ client: { send } as unknown as NonNullable<Parameters<typeof createBedrock>[0]>["client"] });
  const gateway = createGateway({ adapters: { bedrock } });
  const primary = { provider: "bedrock" as const, modelId: "amazon.nova-lite-v1:0" };
  const input = { primary, messages: [{ role: "user" as const, content: "hello" }] };
  await expect(gateway.generate({ ...input, providerOptions: { modelId: "amazon.nova-pro-v1:0" } })).rejects.toThrow(/model/);
  expect(send).not.toHaveBeenCalled();
  const pending = gateway.generate(input);
  primary.modelId = "changed-after-dispatch";
  const result = await pending;
  const modelId = send.mock.calls[0]![0].input.modelId;
  expect(modelId).toBe("amazon.nova-lite-v1:0");
  expect(result.modelUsed).toBe(modelId);
  expect(result.attempts[0]?.modelId).toBe(modelId);
  expect(result.routeDecision.orderedTargets[0]?.modelId).toBe(modelId);
});
