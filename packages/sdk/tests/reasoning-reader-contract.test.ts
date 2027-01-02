import { expect, it } from "vitest";
import * as root from "../src/index.js";
import { createReasoningReader, getReasoning, getReasoningText, readReasoning, redactReasoning, type ReasoningBlock } from "../src/experimental.js";

it("exposes the reasoning helpers only through the experimental entry", () => {
  const part = { type: "provider-data" as const, provider: "anthropic", data: { type: "thinking", thinking: "why", signature: "s" } };
  const message = { role: "assistant" as const, parts: [part] };
  const blocks: ReasoningBlock[] = getReasoning(message);
  expect(blocks).toEqual([{ provider: "anthropic", text: "why", kind: "text", partIndex: 0 }]);
  expect(getReasoningText([message])).toBe("why");
  expect(readReasoning(part)?.text).toBe("why");
  expect(createReasoningReader().read(part)?.text).toBe("why");
  expect(redactReasoning([message])[0]!.parts).toEqual([]);
  for (const name of ["createReasoningReader", "getReasoning", "getReasoningText", "readReasoning", "redactReasoning"]) {
    expect(root).not.toHaveProperty(name);
    expect(root.getApiStability(name)).toMatchObject({ stability: "experimental" });
  }
});
