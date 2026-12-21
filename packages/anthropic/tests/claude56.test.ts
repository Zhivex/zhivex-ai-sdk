import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { generateObject, generateText, hostedTool, streamObject, streamText, tool } from "@zhivex-ai/core";
import { createAnthropic, createAnthropicMessagesModel } from "../src/index.js";

const messages = [{ role: "user" as const, parts: [{ type: "text" as const, text: "hello" }] }];
const call = { type: "tool_use", id: "call_1", name: "lookup", input: {} };
const tools = (execute = vi.fn(async () => "OK")) => ({
  lookup: tool({ name: "lookup", schema: z.object({}), execute })
});
const native = (type: string, config = {}) => ({ native: hostedTool({ provider: "anthropic", name: "native", type, config }) });
const stream = (events: { type: string; [key: string]: unknown }[], reason: string) =>
  new Response([...events, { type: "message_delta", delta: { stop_reason: reason }, usage: { output_tokens: 12 } },
    { type: "message_stop" }].map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""));
const textDelta = (text: string) => ({ type: "content_block_delta", delta: { type: "text_delta", text } });
const toolEvents = [
  { type: "content_block_start", index: 2, content_block: call },
  { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: "{}" } },
  { type: "content_block_stop", index: 2 }
];

describe.each(["claude-opus-5-6", "claude-sonnet-5-6"])("%s", id => {
  it("requires adaptive thinking and rejects forced tools and incompatible controls before transport", async () => {
    const fetch = vi.fn();
    const model = createAnthropic({ apiKey: "test", fetch })(id);
    expect(model.capabilities).toMatchObject({
      reasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
      structuredOutput: true, agentCapabilities: { computerUse: true, toolsets: true }
    });
    for (const options of [
      { reasoning: { effort: "none" } }, { reasoning: { budgetTokens: 2048 } },
      { providerOptions: { thinking: { type: "disabled" } } },
      { providerOptions: { thinking: { type: "between_tools" } } },
      { providerOptions: { thinking: { type: "enabled", budget_tokens: 2048 } } },
      { providerOptions: { speed: "fast" } }, { temperature: 0.2 },
      { toolChoice: "required" }, { toolChoice: { toolName: "lookup" } },
      { providerOptions: { tool_choice: { type: "any" } } },
      { tools: native("computer_20250124") }, { tools: native("computer_20251124") },
      { tools: native("advisor_20260301", { model: "claude-sonnet-5-5" }) }
    ] as const) {
      await expect(model.generate({ messages, ...options })).rejects.toThrow();
      await expect(model.stream({ messages, ...options })).rejects.toThrow();
    }
    await expect(model.generate({ messages, providerOptions: { thinking: { type: "adaptive", display: "titles" } } })).rejects.toThrow("streaming");
    expect(fetch).not.toHaveBeenCalled();
    const send = vi.fn();
    const bedrock = createAnthropicMessagesModel({ modelId: `global.anthropic.${id}`, provider: "bedrock", transport: { send } });
    await expect(bedrock.generate({ messages, tools: native("computer_20251124") })).rejects.toThrow("computer_toolset");
    expect(send).not.toHaveBeenCalled();
  });

  it("leaves defaults to the API and combines native output with bound thinking, effort and fallbacks", async () => {
    const fetch = vi.fn().mockImplementation(async () => Response.json({
      content: [{ type: "text", text: "Looking up" }, { type: "text", text: '{"ok":true}' }], stop_reason: "end_turn"
    }));
    const model = createAnthropic({ apiKey: "test", fetch })(id);
    await model.generate({ messages });
    const first = JSON.parse(fetch.mock.calls[0][1].body);
    expect(first).not.toHaveProperty("thinking");
    expect(first).not.toHaveProperty("output_config");
    const result = await generateObject({ model, messages, schema: z.object({ ok: z.boolean() }), mode: "native",
      reasoning: { effort: "xhigh" }, providerOptions: {
        thinking: { type: "adaptive", display: "updates", block_binding: { prefix_mismatch_behavior: "error" } },
        fallbacks: "default", midConversationToolChanges: true
      } });
    expect(result.object).toEqual({ ok: true });
    const init = fetch.mock.calls[1][1];
    expect(JSON.parse(init.body)).toMatchObject({
      model: id, output_config: { effort: "xhigh", format: { type: "json_schema" } }, fallbacks: "default"
    });
    const betas = new Headers(init.headers).get("anthropic-beta");
    for (const beta of ["thinking-binding-controls", "thinking-display-updates", "server-side-fallback", "mid-conversation-tool-changes"]) {
      expect(betas).toContain(beta);
    }
    await model.generate({ messages, tools: native("computer_toolset_20260801") });
    expect(JSON.parse(fetch.mock.calls[2][1].body).tools).toEqual([{ type: "computer_toolset_20260801" }]);
    await model.generate({ messages, tools: native("advisor_20260301", { model: id }) });
  });

  it("replays signed thinking in order through a streamed tool loop", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(stream([
      { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
      ...["", "Checking.\n"].map(thinking => ({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking } })),
      { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "opaque" } },
      { type: "content_block_stop", index: 0 }, textDelta("Checking now."), ...toolEvents,
      { type: "content_block_start", index: 3, content_block: { type: "thinking", thinking: "", signature: "second" } },
      { type: "content_block_stop", index: 3 }
    ], "tool_use")).mockResolvedValueOnce(stream([textDelta("Done.")], "end_turn"));
    const model = createAnthropic({ apiKey: "test", fetch })(id);
    const result = await streamText({ model, messages, tools: tools(), maxSteps: 2,
      providerOptions: { thinking: { type: "adaptive", display: "titles" } } }).collect();
    expect(result.text).toBe("Checking now.Done.");
    expect(new Headers(fetch.mock.calls[0][1].headers).get("anthropic-beta")).toContain("thinking-display-titles-2026-12-01");
    expect(JSON.parse(fetch.mock.calls[1][1].body).messages[1].content).toEqual([
      { type: "thinking", thinking: "Checking.\n", signature: "opaque" }, { type: "text", text: "Checking now." }, call,
      { type: "thinking", thinking: "", signature: "second" }
    ]);
  });

  it.each(["schema_enforcement_failed", "max_tokens"])("never executes tools after %s", async reason => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ content: [call], stop_reason: reason }))
      .mockResolvedValueOnce(stream(toolEvents, reason));
    const execute = vi.fn(async () => "OK");
    const input = { model: createAnthropic({ apiKey: "test", fetch })(id), messages, tools: tools(execute), maxSteps: 2 };
    const finish = { finishReason: reason === "max_tokens" ? "length" : "error", providerFinishReason: reason };
    expect(await generateText(input)).toMatchObject(finish);
    expect(await streamText(input).collect()).toMatchObject({ ...finish, usage: { outputTokens: 12 } });
    expect(execute).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("streams only the final JSON block after a server tool", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(stream([
      textDelta("Checking now."),
      { type: "content_block_start", index: 1, content_block: { type: "server_tool_use", id: "srv_1" } },
      { type: "content_block_start", index: 2, content_block: { type: "text", text: "" } },
      textDelta('{"ok":true}')
    ], "end_turn"));
    const model = createAnthropic({ apiKey: "test", fetch })(id);
    const output = await streamObject({ model, messages, schema: z.object({ ok: z.boolean() }),
      tools: native("web_search_20250305"), mode: "native" }).collect();
    expect(output.object).toEqual({ ok: true });
  });

  it("rejects a truncated stream before releasing client calls", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response(
      toolEvents.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("")
    ));
    const model = createAnthropic({ apiKey: "test", fetch })(id);
    const execute = vi.fn(async () => "OK");
    await expect(streamText({ model, messages, tools: tools(execute) }).collect()).rejects.toThrow("message_stop");
    expect(execute).not.toHaveBeenCalled();
  });

  it("rejects even parseable JSON on schema enforcement failure", async () => {
    const reason = "schema_enforcement_failed";
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ content: [{ type: "text", text: "{}" }], stop_reason: reason }))
      .mockResolvedValueOnce(stream([textDelta("{}")], reason));
    const input = { model: createAnthropic({ apiKey: "test", fetch })(id), messages, schema: z.object({}), mode: "native" as const };
    await expect(generateObject(input)).rejects.toThrow(reason);
    await expect(streamObject(input).collect()).rejects.toThrow(reason);
  });
});
