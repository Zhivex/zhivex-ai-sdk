import { expect, it, vi } from "vitest";
import { generateText, UnsupportedFeatureError } from "@zhivex-ai/core";
import { createOllama } from "../src/index.js";

it("applies declared capabilities for a local model", async () => {
  const bodies: any[] = [];
  const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return Response.json({ message: { role: "assistant", content: "ok" }, done: true, done_reason: "stop" });
  }) as unknown as typeof globalThis.fetch;
  const ollama = createOllama({
    fetch, unknownModelCapabilities: "conservative",
    modelCapabilities: { "my-model:7b": { tools: true, reasoning: true } }
  });

  const declared = ollama("my-model:7b");
  expect(declared.capabilities).toMatchObject({ tools: true, reasoning: true, vision: false });
  expect((await generateText({ model: declared, prompt: "hi", reasoning: { effort: "high" } })).text).toBe("ok");
  expect(bodies[0].think).toBe("high");

  await expect(generateText({ model: ollama("other"), prompt: "hi", reasoning: { effort: "high" } }))
    .rejects.toBeInstanceOf(UnsupportedFeatureError);
  expect(bodies).toHaveLength(1);
});
