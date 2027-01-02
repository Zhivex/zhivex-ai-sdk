import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  createAgent,
  createAgentApprovalQueue,
  createAgentControlPlane,
  createInMemoryAgentRunStore,
  createMockLanguageModel,
  createTextMessage,
  getAgentApprovalQueueErrorCode,
  migrateAgentApprovalQueueItem,
  normalizeAgentApprovalQueueItem,
  tool,
  ValidationError,
  type AgentControlPlaneApprovalResumeInput
} from "../src/index.js";
import * as controlPlaneEntry from "../src/control-plane-entry.js";

const codeOf = async (operation: () => unknown) => {
  try {
    await operation();
  } catch (error) {
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as Error).name).toBe("ValidationError");
    return getAgentApprovalQueueErrorCode(error);
  }
  throw new Error("Expected a rejection.");
};

describe("approval queue error codes", () => {
  it("classifies malformed queue items", async () => {
    expect(controlPlaneEntry.getAgentApprovalQueueErrorCode).toBe(getAgentApprovalQueueErrorCode);
    expect(await codeOf(() => normalizeAgentApprovalQueueItem({}))).toBe("APPROVAL_QUEUE_ITEM_INVALID");
    expect(await codeOf(() => migrateAgentApprovalQueueItem({}, 99 as never))).toBe("APPROVAL_QUEUE_ITEM_INVALID");
    expect(getAgentApprovalQueueErrorCode(new ValidationError("other"))).toBeUndefined();
    expect(getAgentApprovalQueueErrorCode({ code: "APPROVAL_EXPIRED" })).toBeUndefined();
  });

  it("classifies resume rejections and keeps their messages", async () => {
    const definition = {
      id: "ops",
      maxSteps: 3,
      model: createMockLanguageModel({
        capabilities: { tools: true },
        responses: [
          { messages: [{ role: "assistant" as const, parts: [{ type: "tool-call" as const, toolCall: { id: "c1", name: "deploy", input: {} } }] }], finishReason: "tool-calls" as const },
          { messages: [createTextMessage("assistant", "done")], text: "done", finishReason: "stop" as const }
        ]
      }),
      tools: { deploy: tool({ name: "deploy", schema: z.object({}), requiresApproval: true, approvalMode: "interrupt", execute: () => "ok" }) }
    };
    const plane = createAgentControlPlane({ agent: createAgent({ ...definition, store: createInMemoryAgentRunStore() }) });
    const waiting = await plane.run({ prompt: "deploy" });
    const queueItem = createAgentApprovalQueue(waiting.state, { expiresAt: 1_000 })[0]!;
    const input: AgentControlPlaneApprovalResumeInput = { queueItem, approvalToken: queueItem.approvalToken, approve: true, now: 1 };
    const resume = (patch: Partial<AgentControlPlaneApprovalResumeInput>) => codeOf(() => plane.resumeApproval({ ...input, ...patch }));

    expect(await resume({ queueItem: {} as never })).toBe("APPROVAL_QUEUE_ITEM_INVALID");
    expect(await resume({ approvalToken: "" })).toBe("APPROVAL_TOKEN_INVALID");
    expect(await resume({ approvalToken: "wrong" })).toBe("APPROVAL_TOKEN_INVALID");
    await expect(plane.resumeApproval({ ...input, approvalToken: "wrong" })).rejects.toThrow("Agent approval token is invalid.");
    expect(await resume({ approve: "yes" as never })).toBe("APPROVAL_DECISION_INVALID");
    expect(await resume({ reason: 1 as never })).toBe("APPROVAL_DECISION_INVALID");
    expect(await resume({ now: 1_000 })).toBe("APPROVAL_EXPIRED");
    expect(await codeOf(() => createAgentControlPlane({ agent: createAgent(definition) }).resumeApproval(input))).toBe("APPROVAL_STORE_REQUIRED");
    expect(await resume({ queueItem: { ...queueItem, runId: "missing" } })).toBe("APPROVAL_RUN_NOT_FOUND");
    expect(await resume({ queueItem: { ...queueItem, agentId: "other" } })).toBe("APPROVAL_AGENT_MISMATCH");
    expect(await resume({ queueItem: { ...queueItem, name: "other" } })).toBe("APPROVAL_REQUEST_MISMATCH");
    expect(await resume({ queueItem: { ...queueItem, requestFingerprint: `sha256:${"f".repeat(64)}` } })).toBe("APPROVAL_FINGERPRINT_MISMATCH");
    expect(await resume({ queueItem: { ...queueItem, kind: "subagent" } })).toBe("APPROVAL_KIND_MISMATCH");
    await plane.resumeApproval(input);
    expect(await resume({})).toBe("APPROVAL_ALREADY_CONSUMED");
  });
});
