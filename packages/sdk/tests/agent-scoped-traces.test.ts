import { expect, it } from "vitest";
import {
  createAgentControlPlane, createAgentRunTreeSnapshot, createInMemoryAgentRunStore, createTextMessage
} from "../src/index.js";
import { createMockLanguageModel } from "../../core/src/testing.js";

it("reads each tenant's root and descendants through the SDK control plane", async () => {
  const store = createInMemoryAgentRunStore();
  const scopes = [{ tenantId: "one" }, { tenantId: "two" }];
  for (const scope of scopes) {
    const id = scope.tenantId;
    const model = createMockLanguageModel({ responses: ["root", "child"].map(text => ({
      messages: [createTextMessage("assistant", text)], text, finishReason: "stop" as const
    })) });
    const plane = createAgentControlPlane({ agent: { id, store, model } });
    await plane.run({ runId: "root", prompt: "start", scope });
    await plane.run({ runId: "child", parentRunId: "root", prompt: "continue", scope });
  }
  const reader = createAgentControlPlane({ agent: { store, model: createMockLanguageModel() } });
  expect(await reader.getRun("root")).toBeUndefined();
  for (const scope of scopes) {
    const agentId = scope.tenantId;
    expect(await reader.getRun("root", scope)).toMatchObject({ agentId, scope });
    expect(await reader.getTrace("root", scope)).toMatchObject({ agentId });
    expect(await reader.getRunTree("root", scope)).toMatchObject({
      totalRuns: 2, root: { trace: { agentId }, children: [{ trace: { agentId } }] }
    });
    expect(await createAgentRunTreeSnapshot(store, "root", scope)).toMatchObject({
      totalRuns: 2, root: { agentId, children: [{ agentId }] }
    });
  }
});
