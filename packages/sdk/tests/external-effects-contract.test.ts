import { expect, it } from "vitest";
import { z } from "zod";
import { Agent, ConfigurationError, createInMemoryAgentRunStore, createMockLanguageModel, tool, ValidationError } from "../src/index.js";

it("exposes external effects, required leases, and cross-copy errors through the SDK facade", async () => {
  const charge = tool({ name: "charge", externalEffects: true, schema: z.object({}), execute: () => new Promise<null>(() => {}) });
  const model = createMockLanguageModel({ responses: [{
    messages: [{ role: "assistant", parts: [{ type: "tool-call", toolCall: { id: "call", name: "charge", input: {} } }] }],
    finishReason: "tool-calls"
  }] });
  const options = { model, maxSteps: 2, tools: { charge }, toolExecution: { timeoutMs: 10 }, policy: { leaseMode: "required" as const } };

  await expect(new Agent(options).run({ prompt: "go" })).rejects.toBeInstanceOf(ConfigurationError);

  const store = createInMemoryAgentRunStore();
  await expect(new Agent({ ...options, store }).run({ runId: "run", prompt: "go" })).rejects.toMatchObject({ outcome: "unknown" });
  expect(await store.load("run")).toMatchObject({
    error: { diagnosticCode: "INDETERMINATE_TOOL_EXECUTION", effectsPossible: true, retryable: false },
    taskOutcome: { status: "needs_reconciliation" }
  });

  const foreign = Object.assign(new Error("x"), { name: "ToolNotRegisteredError", code: "TOOL_NOT_REGISTERED" });
  expect(foreign).toBeInstanceOf(ValidationError);
});
