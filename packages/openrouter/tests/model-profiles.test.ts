import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { tool } from "@zhivex-ai/core";
import { createOpenRouter } from "../src/index.js";

const messages = [{ role: "user" as const, parts: [{ type: "text" as const, text: "hello" }] }];

describe("OpenRouter model capabilities", () => {
  it("rejects unverified advanced features in generate and stream before network", async () => {
    const fetcher = vi.fn();
    const model = createOpenRouter({ apiKey: "test", fetch: fetcher })("vendor/unrecognized");
    expect(model.capabilities).toMatchObject({ streaming: true, tools: false, vision: false, structuredOutput: false });
    const inputs = [
      { messages, tools: { echo: tool({ name: "echo", schema: z.object({}), execute: () => "ok" }) } },
      { messages: [{ role: "user" as const, parts: [{ type: "image" as const, url: "https://example.com/image.png" }] }] },
      { messages, structuredOutput: { mode: "native" as const, schema: z.object({}) } },
      { messages, providerOptions: { response_format: { type: "json_schema" } } },
    ];
    for (const input of inputs) {
      await expect(model.generate(input)).rejects.toThrow("no declared");
      await expect(model.stream(input)).rejects.toThrow("no declared");
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("preserves registered host routes and explicit overrides", () => {
    const provider = createOpenRouter({ apiKey: "test", modelCapabilities: { "vendor/private": { tools: true, agentCapabilities: { toolChoiceNone: true } } } });
    for (const id of ["openai/gpt-4o-mini", "meta/muse-spark-1.2", "meta/muse-glimmer-30b", "meta/muse-spark-open"]) expect(provider(id).capabilities.tools).toBe(true);
    expect(provider("vendor/private").capabilities).toMatchObject({ tools: true, vision: false, agentCapabilities: { toolChoiceNone: true, hostedWebSearch: true } });
    expect(provider("constructor").capabilities.tools).toBe(false);
    expect(createOpenRouter({ apiKey: "test", unknownModelCapabilities: "legacy" })("vendor/private").capabilities.tools).toBe(true);
  });

  it("accepts evidenced Muse Spark Open tools, vision, and reasoning efforts", async () => {
    const fetcher = vi.fn(async () => Response.json({
      choices: [{ message: { role: "assistant", content: "ready" }, finish_reason: "stop" }]
    }));
    const model = createOpenRouter({ apiKey: "test", fetch: fetcher as typeof fetch })("meta/muse-spark-open");
    expect(model.capabilities).toMatchObject({
      streaming: true,
      tools: true,
      toolChoice: true,
      structuredOutput: true,
      jsonMode: true,
      vision: true,
      reasoning: true,
      parallelToolCalls: false,
      files: false,
      audioInput: false,
      reasoningEfforts: ["low", "medium", "high", "xhigh"]
    });
    await model.generate({
      messages,
      tools: { echo: tool({ name: "echo", schema: z.object({}), execute: () => "ok" }) },
      reasoning: { effort: "xhigh" }
    });
    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
    expect(body.model).toBe("meta/muse-spark-open");
    expect(body.tools[0].function.name).toBe("echo");
    expect(body.reasoning).toEqual({ effort: "xhigh" });
    await model.generate({
      messages: [{ role: "user", parts: [{ type: "image", image: "https://example.com/chart.png" }] }]
    });
    const visionBody = JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body));
    expect(visionBody.messages[0].content).toEqual([
      { type: "image_url", image_url: { url: "https://example.com/chart.png" } }
    ]);
    await expect(model.generate({ messages, reasoning: { effort: "none" } })).rejects.toThrow('does not support reasoning effort "none"');
    await expect(model.generate({ messages, reasoning: { effort: "max" } })).rejects.toThrow('does not support reasoning effort "max"');
    await expect(model.generate({ messages, providerOptions: { parallel_tool_calls: true } })).rejects.toThrow("parallel tool");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe("new OpenRouter routes", () => {
  it.each([
    ["z-ai/glm-5.4", ["low", "high", "max"], true],
    ["stepfun/step-5", ["low", "medium", "high", "xhigh", "max"], false],
    ["openai/gpt-6.2-sol", ["low", "medium", "high", "xhigh", "max"], true]
  ] as const)("maps tools, images and reasoning for %s", async (modelId, reasoningEfforts, toolChoice) => {
    const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({
      choices: [{ message: {
        tool_calls: [{ id: "call_echo", function: { name: "echo", arguments: '{"text":"ok"}' } }]
      }, finish_reason: "tool_calls" }]
    }));
    const model = createOpenRouter({ apiKey: "test", fetch: fetcher as typeof fetch })(modelId);
    expect(model.capabilities).toMatchObject({
      tools: true, vision: true, reasoning: true, reasoningEfforts, toolChoice, parallelToolCalls: false, files: false
    });
    const input = {
      messages: [{ role: "user" as const, parts: [{ type: "image" as const, image: "https://example.com/chart.png" }] }],
      tools: { echo: tool({ name: "echo", schema: z.object({ text: z.string() }), execute: ({ text }) => text }) }
    };
    await expect(model.generate({ ...input, reasoning: { effort: "max" } })).resolves.toMatchObject({
      finishReason: "tool-calls", messages: [{ parts: [{ type: "tool-call", toolCall: { name: "echo", input: { text: "ok" } } }] }]
    });
    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
    expect(body).toMatchObject({
      model: modelId, reasoning: { effort: "max" }, tools: [{ function: { name: "echo" } }],
      messages: [{ content: [{ type: "image_url", image_url: { url: "https://example.com/chart.png" } }] }]
    });
    await expect(model.generate({ ...input, reasoning: { effort: "none" } })).rejects.toThrow("does not support reasoning effort");
    if (!toolChoice) await expect(model.generate({ ...input, toolChoice: "required" })).rejects.toThrow("no declared tool choice support");
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
