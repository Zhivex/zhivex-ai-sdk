import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { tool } from "@zhivex-ai/core";
import { createOpenAI } from "../src/index.js";
import { resolveOpenAIModelProfile } from "../src/model-profiles.js";

const messages = [{ role: "user" as const, parts: [{ type: "text" as const, text: "hello" }] }];
const tools = { echo: tool({ name: "echo", schema: z.object({}), execute: () => "ok" }) };

describe("OpenAI model profile policy", () => {
  it("uses conservative metadata and rejects advanced features before network for unknown IDs", async () => {
    const fetcher = vi.fn();
    const model = createOpenAI({ apiKey: "test", fetch: fetcher })("unrecognized-model");
    expect(model.capabilities).toMatchObject({ streaming: true, tools: false, vision: false, structuredOutput: false, reasoning: false });
    for (const input of [{ messages, tools }, { messages, structuredOutput: { mode: "native" as const, schema: z.object({}) } }, { messages, reasoning: { effort: "low" as const }, providerOptions: { apiMode: "responses" as const } }]) {
      await expect(model.generate(input)).rejects.toThrow("no declared");
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("supports explicit migration and nested per-ID declarations without inherited overrides", () => {
    expect(createOpenAI({ apiKey: "test", unknownModelCapabilities: "legacy" })("private-model").capabilities.tools).toBe(true);
    const provider = createOpenAI({ apiKey: "test", modelCapabilities: { "private-model": { tools: true, agentCapabilities: { toolChoiceNone: true } } } });
    expect(provider("private-model").capabilities.agentCapabilities).toMatchObject({ supportTier: "tier-c", toolChoiceNone: true, hostedWebSearch: false });
    expect(provider("constructor").capabilities.tools).toBe(false);
  });

  it("couples family reasoning, sampling and default transport", () => {
    expect(resolveOpenAIModelProfile("gpt-6-astra")).toMatchObject({ defaultApi: "responses", sampling: "unsupported", toolsRequireResponses: "always" });
    expect(resolveOpenAIModelProfile("gpt-6.1-sol")).toMatchObject({
      label: "GPT-6.1 Sol", defaultApi: "responses", sampling: "unsupported", toolsRequireResponses: "always",
      reasoningEfforts: ["low", "medium", "high", "xhigh", "max"]
    });
    expect(resolveOpenAIModelProfile("gpt-6.1-terra")).toMatchObject({
      label: "GPT-6.1 Terra", defaultApi: "responses", sampling: "effort-none", toolsRequireResponses: "always",
      reasoningEfforts: ["none", "low", "medium", "high", "xhigh", "max"]
    });
    expect(resolveOpenAIModelProfile("gpt-6.1-terra-2026-10-26").label).toBe("GPT-6.1 Terra");
    expect(resolveOpenAIModelProfile("gpt-6-sol")).toMatchObject({ defaultApi: "responses", sampling: "effort-none", toolsRequireResponses: "unless-effort-none" });
    const sol61 = createOpenAI({ apiKey: "test" })("gpt-6.1-sol");
    expect(sol61.capabilities).toMatchObject({ tools: true, vision: true, reasoning: true, files: true });
    expect(sol61.capabilities.agentCapabilities).toMatchObject({ multiAgent: false, toolSearch: true, computerUse: true });
    const terra = createOpenAI({ apiKey: "test" })("gpt-6.1-terra");
    expect(terra.capabilities).toMatchObject({
      tools: true, vision: true, reasoning: true, files: true, explicitPromptCaching: true,
      audioInput: false, audioOutput: false, reasoningEfforts: ["none", "low", "medium", "high", "xhigh", "max"]
    });
    expect(terra.capabilities.agentCapabilities).toMatchObject({ multiAgent: false, toolSearch: true, computerUse: true });
    expect(terra.capabilities.videoGeneration).toBeFalsy();
    expect(createOpenAI({ apiKey: "test" })("gpt-6.1-luna").capabilities.tools).toBe(false);
    expect(createOpenAI({ apiKey: "test" })("gpt-4-0613").capabilities.tools).toBe(true);
    expect(createOpenAI({ apiKey: "test" })("gpt-6-astra-2026-01-01-extra").capabilities.tools).toBe(false);
  });

  it("recognizes only the published GPT-6.3 Astra ID", () => {
    const provider = createOpenAI({ apiKey: "test" });
    expect(provider("gpt-6.3-astra").capabilities).toMatchObject({
      streaming: true, tools: true, vision: true, structuredOutput: true, reasoning: true,
      audioInput: true, audioOutput: false, embeddings: false, explicitPromptCaching: true,
      reasoningEfforts: ["low", "medium", "high", "xhigh", "max"], reasoningModes: ["standard"],
      agentCapabilities: { toolSearch: true, computerUse: true, shell: true, applyPatch: true }
    });
    for (const id of ["gpt-6.3", "gpt-6.3-sol", "gpt-6.3-astra-preview", "gpt-6.3-astra-2026-12-11"]) {
      expect(provider(id).capabilities).toMatchObject({ tools: false, reasoning: false, audioInput: false });
    }
  });

  it("advertises GPT-6.2 capabilities for the published model IDs only", () => {
    const provider = createOpenAI({ apiKey: "test" });
    for (const id of ["gpt-6.2-astra", "gpt-6.2-sol"]) {
      expect(provider(id).capabilities).toMatchObject({
        streaming: true, tools: true, vision: true, structuredOutput: true, reasoning: true,
        embeddings: false, audioInput: false, explicitPromptCaching: true,
        reasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
        agentCapabilities: {
          multiAgent: true, toolSearch: true, computerUse: true, shell: true, applyPatch: true,
          skills: true, programmaticToolCalling: true
        }
      });
    }
    for (const id of ["gpt-6.2", "gpt-6.2-terra", "gpt-6.2-astra-preview", "gpt-6.2-sol-2026-11-17"]) {
      expect(provider(id).capabilities).toMatchObject({ tools: false, reasoning: false });
    }
  });
});
