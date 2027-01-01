import { expect, it, vi } from "vitest";
import { createVertex } from "../src/index.js";

const sdk = vi.hoisted(() => ({
  started: Promise.withResolvers<void>(),
  resume: Promise.withResolvers<void>(),
  load: vi.fn()
}));

vi.mock("@google-cloud/aiplatform", async () => {
  sdk.load();
  sdk.started.resolve();
  await sdk.resume.promise;
  return {};
});

it("keeps REST independent of the gRPC SDK and respects cancellation during its lazy import", async () => {
  const vertex = createVertex({
    projectId: "p",
    accessToken: "token",
    fetch: async () => Response.json({
      candidates: [{ content: { role: "model", parts: [{ text: "ok" }] }, finishReason: "STOP" }]
    })
  });
  const controller = new AbortController();
  const stream = vertex.endpoints.serverStreamingPredict({
    endpoint: "endpoints/e1", inputs: [], abortSignal: controller.signal
  });
  const result = await vertex("gemini-2.0-flash").generate({
    messages: [{ role: "user", parts: [{ type: "text", text: "test" }] }]
  });
  expect(result.text).toBe("ok");
  expect(sdk.load).not.toHaveBeenCalled();

  const pending = stream[Symbol.asyncIterator]().next();
  try {
    await sdk.started.promise;
    const reason = new Error("cancelled during gRPC import");
    controller.abort(reason);
    await expect(pending).rejects.toBe(reason);
  } finally {
    sdk.resume.resolve();
  }
});
