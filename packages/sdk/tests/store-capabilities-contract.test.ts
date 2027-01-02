import { expect, it } from "vitest";
import { createInMemoryAgentRunStore, type AgentRunStoreCapabilities } from "../src/index.js";

it("exposes store capabilities through the SDK facade", async () => {
  const store = createInMemoryAgentRunStore();
  const capabilities: AgentRunStoreCapabilities | undefined = store.capabilities;
  expect(capabilities).toMatchObject({ durable: false, coordination: "process", leases: true, reconciliation: true });
  await store.save({ schemaVersion: 1, runId: "run", provider: "p", modelId: "m", status: "completed", messages: [], steps: [], toolResults: [], currentStep: 0, maxSteps: 1, outputText: "", pendingApprovals: [] });
  expect((await store.list!()).items).toMatchObject([{ runId: "run", revision: 0 }]);
});
