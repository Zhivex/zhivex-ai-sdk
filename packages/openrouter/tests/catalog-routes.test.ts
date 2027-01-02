import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { generateText, tool, type ModelCapabilities, type ModelGenerateInput, type StreamEvent } from "@zhivex-ai/core";
import { createOpenRouter, type OpenRouterLanguageModelOptions } from "../src/index.js";

type Effort = NonNullable<ModelCapabilities["reasoningEfforts"]>[number];
type Input = ModelGenerateInput<OpenRouterLanguageModelOptions>;

const efforts: Effort[] = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
const lowToMax: Effort[] = ["low", "medium", "high", "xhigh", "max"];

// https://openrouter.ai/api/v1/models, verified 2027-01-01.
const routes: [string, Effort[]][] = [
  ["openai/gpt-6.1-terra", ["none", ...lowToMax]],
  ["openai/gpt-6.1-sol", lowToMax],
  ["anthropic/claude-sonnet-5.5", lowToMax],
  ["anthropic/claude-haiku-5.5", ["none", ...lowToMax]],
  ["x-ai/grok-4.7", ["low", "medium", "high", "xhigh"]],
  ["meta/muse-wonder", ["minimal", ...lowToMax]],
  ["google/gemini-3.8-flash", ["low", "medium", "high"]]
];

const messages: Input["messages"] = [{ role: "user", parts: [{ type: "text", text: "hello" }] }];
const tools = { echo: tool({ name: "echo", schema: z.object({ text: z.string() }), execute: ({ text }) => text }) };
const reply = () => Response.json({ choices: [{ message: { role: "assistant", content: '{"ok":true}' }, finish_reason: "stop" }] });

const setup = (modelId: string) => {
  const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => reply());
  const model = createOpenRouter({ apiKey: "test", fetch: fetcher as unknown as typeof fetch })(modelId);
  const body = (index = 0) => JSON.parse(String(fetcher.mock.calls[index]?.[1]?.body));
  const rejects = async (input: Partial<Input>, message: string) => {
    await expect(model.generate({ messages, ...input })).rejects.toThrow(message);
    await expect(model.stream({ messages, ...input })).rejects.toThrow(message);
  };
  return { fetcher, model, body, rejects };
};

describe.each(routes)("%s", (modelId, supported) => {
  it("declares the verified capabilities", () => {
    expect(setup(modelId).model.capabilities).toMatchObject({
      streaming: true, tools: true, toolChoice: true, vision: true, reasoning: true,
      structuredOutput: true, jsonMode: true, reasoningEfforts: supported,
      parallelToolCalls: false, files: false, audioInput: false,
      agentCapabilities: { toolChoiceNone: true }
    });
  });

  it("maps tools, images, reasoning and native schemas", async () => {
    const { model, body } = setup(modelId);
    await model.generate({
      messages: [{ role: "user", parts: [{ type: "image", image: "https://example.com/chart.png" }] }],
      tools, toolChoice: "auto", reasoning: { effort: "high" }
    });
    expect(body()).toMatchObject({
      model: modelId, tool_choice: "auto", reasoning: { effort: "high" }, tools: [{ function: { name: "echo" } }],
      messages: [{ content: [{ type: "image_url", image_url: { url: "https://example.com/chart.png" } }] }]
    });
    await model.generate({ messages, structuredOutput: { mode: "native", schema: z.object({ ok: z.boolean() }) } });
    expect(body(1).response_format.type).toBe("json_schema");
  });

  it("accepts only the published reasoning efforts", async () => {
    const { fetcher, model, body, rejects } = setup(modelId);
    for (const [index, effort] of supported.entries()) {
      await generateText({ model, prompt: "hi", reasoning: { effort } });
      expect(body(index).reasoning).toEqual({ effort });
    }
    for (const effort of efforts.filter(effort => !supported.includes(effort))) {
      await rejects({ reasoning: { effort } }, "does not support reasoning effort");
    }
    await rejects({ tools, providerOptions: { parallel_tool_calls: true } }, "parallel tool");
    expect(fetcher).toHaveBeenCalledTimes(supported.length);
  });

  it("streams tool calls", async () => {
    const { fetcher, model, body } = setup(modelId);
    const chunk = { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "echo", arguments: '{"text":"ok"}' } }] }, finish_reason: "tool_calls" }] };
    fetcher.mockImplementationOnce(async () => new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`));
    const events: StreamEvent[] = [];
    for await (const event of await model.stream({ messages, tools, reasoning: { effort: "low" } })) events.push(event);
    expect(body()).toMatchObject({ model: modelId, stream: true, reasoning: { effort: "low" } });
    expect(events).toContainEqual({ type: "tool-call", toolCall: { id: "call_1", name: "echo", input: { text: "ok" } } });
  });
});

describe("Claude 5.5 restrictions on OpenRouter", () => {
  it.each(["anthropic/claude-sonnet-5.5", "anthropic/claude-haiku-5.5"])("rejects reasoning budgets on %s", async modelId => {
    const { fetcher, rejects } = setup(modelId);
    await rejects({ reasoning: { budgetTokens: 2048 } }, "adaptive reasoning");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("limits Sonnet 5.5 to automatic or disabled tool choice", async () => {
    const { fetcher, model, body, rejects } = setup("anthropic/claude-sonnet-5.5");
    await rejects({ tools, toolChoice: "required" }, "tool choice");
    await rejects({ tools, toolChoice: { type: "tool", toolName: "echo" } }, "tool choice");
    await rejects({ tools, providerOptions: { tool_choice: "required" } }, "tool choice");
    await rejects({ tools, providerOptions: { tool_choice: { type: "function", function: { name: "echo" } } } }, "tool choice");
    expect(fetcher).not.toHaveBeenCalled();
    await model.generate({ messages, tools, toolChoice: "none" });
    expect(body().tool_choice).toBe("none");
  });
});
