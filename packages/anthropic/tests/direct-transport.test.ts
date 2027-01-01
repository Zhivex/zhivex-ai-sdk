import { expect, it, vi } from "vitest";
import { createAnthropic } from "../src/index.js";

vi.mock("#anthropic-client", () => ({
  getAnthropicClient: () => { throw new Error("Unexpected native client initialization"); }
}));
vi.mock("@anthropic-ai/sdk/lib/credentials/credential-chain", () => {
  throw new Error("Unexpected credential chain initialization");
});
vi.mock("@anthropic-ai/sdk/lib/credentials/token-cache", () => {
  throw new Error("Unexpected token cache initialization");
});

it.each([{ apiKey: "test" }, { authToken: "test" }])(
  "uses the direct Messages transport with static credentials %o",
  async (credentials) => {
    const provider = createAnthropic({
      ...credentials,
      fetch: async () => Response.json({ content: [{ type: "text", text: "ok" }], stop_reason: "end_turn" })
    });
    const response = await provider("claude-sonnet-4-6").generate({
      messages: [{ role: "user", parts: [{ type: "text", text: "hello" }] }]
    });
    expect(response.text).toBe("ok");
    expect(() => provider.managedAgents).toThrow("Unexpected native client initialization");
  }
);
