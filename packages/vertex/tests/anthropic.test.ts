import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  ConfigurationError, ProviderHTTPError, UnsupportedFeatureError,
  generateObject, generateText, tool, hostedTool, predictRaw,
  type ModelGenerateInput
} from "@zhivex-ai/core";
import { createVertex } from "../src/index.js";

const input: ModelGenerateInput = { messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }], maxRetries: 0 };
const response = (text = "Hello") => Response.json({
  content: [{ type: "text", text }], stop_reason: "end_turn", usage: { input_tokens: 3, output_tokens: 2 }
});
const provider = (fetcher: ReturnType<typeof vi.fn>, extra = {}) => createVertex({
  accessToken: "google-token", projectId: "test-project", location: "us-east5", fetch: fetcher as typeof fetch, ...extra
});
const bodyAt = (fetcher: ReturnType<typeof vi.fn>, index = 0) => JSON.parse(fetcher.mock.calls[index][1].body);

afterEach(() => vi.unstubAllEnvs());

describe("Claude on Vertex", () => {
  it("round-trips browser member calls and native browser results", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ content: [{ type: "tool_use", id: "b1", name: "navigate", toolset_name: "browser", input: { url: "https://example.com" } }], stop_reason: "tool_use" })).mockResolvedValueOnce(response());
    const model = provider(fetcher)("claude-opus-5");
    const tools = { browser: hostedTool({ provider: "vertex", type: "browser_toolset_20260801", name: "browser", config: { configs: { read_page: { enabled: true } } } }) };
    const result = await model.generate({ ...input, tools });
    expect(bodyAt(fetcher).tools).toEqual([{ type: "browser_toolset_20260801", configs: { read_page: { enabled: true } } }]);
    const call = result.messages[0].parts.find((part) => part.type === "tool-call")!;
    expect(call).toMatchObject({ toolCall: { providerMetadata: { toolset_name: "browser" } } });
    const content = [{ type: "text", text: "Navigated" }, { type: "browser_state", tabs: [{ tab_id: "one", title: "Example", url: "https://example.com", active: true }] }];
    await model.generate({ ...input, tools, messages: [...input.messages, ...result.messages, { role: "tool", parts: [{ type: "tool-result", toolResult: { toolCallId: "b1", toolName: "navigate", isError: false, output: content, providerMetadata: { toolset_name: "browser" } } }] }] });
    expect(bodyAt(fetcher, 1).messages[1].content[0].toolset_name).toBe("browser");
    expect(bodyAt(fetcher, 1).messages[2].content[0]).toMatchObject({ toolset_name: "browser", content });
    expect(model.capabilities.agentCapabilities?.toolsets).toBe(true);
  });
  it("preserves browser toolset metadata in streaming calls", async () => {
    const data = [
      ['content_block_start', { index: 0, content_block: { type: 'tool_use', id: 'b1', name: 'read_page', toolset_name: 'browser' } }],
      ['content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: '{}' } }],
      ['content_block_stop', { index: 0 }],
      ['message_delta', { delta: { stop_reason: 'tool_use' } }], ['message_stop', {}]
    ];
    const fetcher = vi.fn(async () => new Response(data.map(([event, body]) => `event: ${event}\ndata: ${JSON.stringify(body)}\n\n`).join('')));
    const events = [];
    for await (const event of await provider(fetcher)("claude-opus-5").stream(input)) events.push(event);
    expect(events).toContainEqual({ type: "tool-call", toolCall: { id: "b1", name: "read_page", input: {}, providerMetadata: { toolset_name: "browser" } } });
  });
  it("rejects browser toolsets on older Claude models", async () => {
    const fetcher = vi.fn(async () => response());
    await expect(provider(fetcher)("claude-sonnet-4-6").generate({ ...input, tools: { browser: hostedTool({ provider: "vertex", type: "browser_toolset_20260801", name: "browser" }) } })).rejects.toThrow("browser toolset");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("preserves automatic compaction blocks when continuing the conversation", async () => {
    const compact = { type: "compaction", content: "Earlier context summary" };
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ content: [compact, { type: "text", text: "Continue" }], stop_reason: "end_turn" })).mockResolvedValueOnce(response());
    const model = provider(fetcher)("claude-sonnet-4-6");
    const result = await model.generate(input);
    await model.generate({ ...input, messages: [...input.messages, ...result.messages, { role: "user", parts: [{ type: "text", text: "Next" }] }] });
    expect(bodyAt(fetcher, 1).messages[1].content).toContainEqual(compact);
  });
  it("maps automatic compaction and context editing betas into the Vertex body", async () => {
    const fetcher = vi.fn(async () => response());
    const context_management = { edits: [{ type: "clear_thinking_20251015", keep: "all" }, { type: "compact_20260112", trigger: { type: "input_tokens", value: 100000 } }] };
    await provider(fetcher)("claude-sonnet-4-6").generate({ ...input, providerOptions: { context_management } });
    expect(bodyAt(fetcher).context_management).toEqual(context_management);
    expect(bodyAt(fetcher).anthropic_beta).toEqual(["context-management-2025-06-27", "compact-2026-01-12"]);
    expect(new Headers(fetcher.mock.calls[0][1].headers).has("anthropic-beta")).toBe(false);
  });
  it("rejects unsupported compaction modes and malformed edit strategies before fetching", async () => {
    const fetcher = vi.fn(async () => response());
    const model = provider(fetcher)("claude-sonnet-4-6");
    await expect(model.generate({ ...input, providerOptions: { compaction: { type: "summarize" } } })).rejects.toThrow("compaction");
    await expect(model.generate({ ...input, providerOptions: { context_management: { edits: [{ type: "unknown" }] } } })).rejects.toThrow("strategy");
    await expect(model.generate({ ...input, providerOptions: { context_management: { edits: [{ type: "compact_20260112", trigger: { type: "input_tokens", value: 1 } }] } } })).rejects.toThrow("50000");
    await expect(provider(fetcher)("claude-haiku-4-5@20251001").generate({ ...input, providerOptions: { context_management: { edits: [{ type: "compact_20260112" }] } } })).rejects.toThrow("does not support automatic");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("sends supported web search with Vertex identity and preserves server results", async () => {
    const fetcher = vi.fn(async () => Response.json({ content: [
      { type: "server_tool_use", id: "search1", name: "web_search", input: { query: "weather" } },
      { type: "web_search_tool_result", tool_use_id: "search1", content: [] },
      { type: "text", text: "Result", citations: [{ type: "web_search_result_location", url: "https://example.com" }] }
    ], stop_reason: "end_turn" }));
    const result = await provider(fetcher)("claude-sonnet-4-6").generate({ ...input,
      tools: { search: hostedTool({ provider: "vertex", type: "web_search_20250305", name: "web_search", config: { max_uses: 1 } }) }
    });
    expect(bodyAt(fetcher).tools).toEqual([{ type: "web_search_20250305", name: "web_search", max_uses: 1 }]);
    expect(result.messages[0].parts).toContainEqual(expect.objectContaining({ type: "provider-data", data: expect.objectContaining({ type: "web_search_tool_result" }) }));
  });

  it("maps computer-use beta into the Vertex body and never sends an Anthropic header", async () => {
    const fetcher = vi.fn(async () => response());
    await provider(fetcher)("claude-sonnet-4-6").generate({ ...input,
      tools: { computer: hostedTool({ provider: "vertex", type: "computer_20250124", name: "computer", config: { display_width_px: 1024, display_height_px: 768 } }) }
    });
    expect(bodyAt(fetcher).anthropic_beta).toEqual(["computer-use-2025-01-24"]);
    expect(new Headers(fetcher.mock.calls[0][1].headers).has("anthropic-beta")).toBe(false);
  });

  it("supports cache TTL and global routing affinity while preserving cache usage", async () => {
    const fetcher = vi.fn(async () => Response.json({ content: [{ type: "text", text: "cached" }], stop_reason: "end_turn",
      usage: { input_tokens: 2, output_tokens: 1, cache_creation_input_tokens: 8, cache_read_input_tokens: 16 } }));
    const result = await provider(fetcher, { location: "global" })("claude-sonnet-4-6").generate({ ...input,
      providerOptions: { sessionId: "session-1", cache_control: { type: "ephemeral", ttl: "1h" } }
    });
    expect(bodyAt(fetcher).cache_control).toEqual({ type: "ephemeral", ttl: "1h" });
    expect(bodyAt(fetcher)).not.toHaveProperty("sessionId");
    expect(new Headers(fetcher.mock.calls[0][1].headers).get("X-Vertex-Ai-Session-Id")).toBe("session-1");
    expect(result.usage).toMatchObject({ inputTokens: 26, cachedInputTokens: 16, cacheWriteTokens: 8 });
  });

  it("forwards anthropic-user-profile-id and keeps it out of the Vertex body", async () => {
    const fetcher = vi.fn(async () => response());
    await provider(fetcher)("claude-sonnet-4-6").generate({
      ...input,
      providerOptions: { userProfileId: "uprof_011CZkZCu8hGbp5mYRQgUmz9" }
    });
    expect(bodyAt(fetcher)).not.toHaveProperty("userProfileId");
    expect(new Headers(fetcher.mock.calls[0][1].headers).get("anthropic-user-profile-id")).toBe("uprof_011CZkZCu8hGbp5mYRQgUmz9");
  });

  it("rejects unsupported source URLs and invalid cache controls locally", async () => {
    const fetcher = vi.fn();
    const model = provider(fetcher)("claude-sonnet-4-6");
    await expect(model.generate({ ...input, messages: [{ role: "user", parts: [{ type: "image", image: "https://example.com/a.png" }] }] } as ModelGenerateInput)).rejects.toThrow("inline");
    await expect(model.generate({ ...input, providerOptions: { cache_control: { type: "ephemeral", ttl: "2h" } } })).rejects.toThrow("TTL");
    await expect(model.generate({ ...input, providerOptions: { sessionId: "a\r\nb" } })).rejects.toThrow("single-line");
    await expect(provider(fetcher)("claude-3-7-sonnet@20250219").generate({ ...input, providerOptions: { cache_control: { type: "ephemeral", ttl: "1h" } } })).rejects.toThrow("1h");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("uses Google credentials and the Anthropic publisher with no direct API environment leakage", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "unrelated-key");
    vi.stubEnv("ANTHROPIC_BASE_URL", "https://unrelated.example/v1");
    vi.stubEnv("ANTHROPIC_WORKSPACE_ID", "unrelated-workspace");
    const fetcher = vi.fn(async () => response());
    const model = provider(fetcher)("claude-sonnet-4-6");
    const result = await generateText({ model, system: "Be brief", prompt: "Hello", maxTokens: 64 });
    expect(model.provider).toBe("vertex");
    expect(result.text).toBe("Hello");
    expect(result.usage).toMatchObject({ inputTokens: 3, outputTokens: 2 });
    expect(fetcher.mock.calls[0][0]).toBe("https://us-east5-aiplatform.googleapis.com/v1/projects/test-project/locations/us-east5/publishers/anthropic/models/claude-sonnet-4-6:rawPredict");
    const init = fetcher.mock.calls[0][1];
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer google-token");
    for (const name of ["x-api-key", "anthropic-version", "anthropic-beta", "anthropic-workspace-id"]) {
      expect(new Headers(init.headers).has(name)).toBe(false);
    }
    expect(init.redirect).toBe("error");
    expect(bodyAt(fetcher)).toMatchObject({ anthropic_version: "vertex-2023-10-16", max_tokens: 64, messages: [{ role: "user", content: [{ type: "text", text: "Hello" }] }] });
    expect(bodyAt(fetcher).model).toBeUndefined();
    expect(bodyAt(fetcher).system).toBeDefined();
  });

  it("refreshes the Google token for each retry and preserves typed HTTP errors", async () => {
    let counter = 0;
    const getAccessToken = vi.fn(async () => `google-token-${++counter}`);
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ error: { message: "busy" } }, { status: 429 })).mockResolvedValueOnce(response());
    const model = provider(fetcher, { accessToken: undefined, getAccessToken })("claude-sonnet-4-6");
    await model.generate({ ...input, maxRetries: 1, retryBackoffMs: 1 });
    expect(getAccessToken).toHaveBeenCalledTimes(2);
    expect(new Headers(fetcher.mock.calls[1][1].headers).get("authorization")).toBe("Bearer google-token-2");
    const forbidden = vi.fn(async () => Response.json({ error: { message: "IAM denied" } }, { status: 403 }));
    await expect(provider(forbidden)("claude-sonnet-4-6").generate(input)).rejects.toBeInstanceOf(ProviderHTTPError);
  });

  it("streams Anthropic SSE from streamRawPredict, including tool calls and usage", async () => {
    const events = [
      ["message_start", { message: { usage: { input_tokens: 3, output_tokens: 0 } } }],
      ["content_block_delta", { delta: { type: "text_delta", text: "Hello" } }],
      ["content_block_start", { index: 1, content_block: { type: "tool_use", id: "call-1", name: "sum" } }],
      ["content_block_delta", { index: 1, delta: { type: "input_json_delta", partial_json: '{"a":2}' } }],
      ["content_block_stop", { index: 1 }],
      ["message_delta", { delta: { stop_reason: "tool_use" }, usage: { output_tokens: 4 } }],
      ["message_stop", {}]
    ].map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");
    const fetcher = vi.fn(async () => new Response(events, { headers: { "content-type": "text/event-stream" } }));
    const stream = await provider(fetcher)("claude-sonnet-4-6").stream!(input);
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    expect(fetcher.mock.calls[0][0]).toMatch(/:streamRawPredict$/);
    expect(bodyAt(fetcher).stream).toBe(true);
    expect(chunks).toContainEqual({ type: "text-delta", textDelta: "Hello" });
    expect(chunks).toContainEqual(expect.objectContaining({ type: "tool-call", toolCall: expect.objectContaining({ name: "sum", input: { a: 2 } }) }));
    expect(chunks.at(-1)).toMatchObject({ type: "finish", finishReason: "tool-calls", usage: { inputTokens: 3, outputTokens: 4 } });
  });

  it("runs a client tool loop and maps its result back into Claude messages", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({
      content: [{ type: "tool_use", id: "call-1", name: "sum", input: { a: 2, b: 3 } }], stop_reason: "tool_use"
    })).mockResolvedValueOnce(response("5"));
    const execute = vi.fn(({ a, b }: { a: number; b: number }) => ({ total: a + b }));
    const result = await generateText({
      model: provider(fetcher)("claude-sonnet-4-6"), prompt: "Sum 2 and 3", maxSteps: 2,
      tools: { sum: tool({ name: "sum", schema: z.object({ a: z.number(), b: z.number() }), execute }) }
    });
    expect(result.text).toBe("5");
    expect(execute).toHaveBeenCalledOnce();
    expect(bodyAt(fetcher).tools[0]).toMatchObject({ name: "sum", input_schema: { type: "object" } });
    expect(bodyAt(fetcher, 1).messages.at(-1).content[0]).toMatchObject({ type: "tool_result", tool_use_id: "call-1" });
  });

  it("maps native structured output and reasoning without claiming Opus 4.1 support", async () => {
    const fetcher = vi.fn(async () => response('{"ok":true}'));
    const vertex = provider(fetcher);
    const result = await generateObject({ model: vertex("claude-sonnet-4-6"), prompt: "Return ok=true", schema: z.object({ ok: z.boolean() }), mode: "native", reasoning: { effort: "low" } });
    expect(result.object).toEqual({ ok: true });
    expect(bodyAt(fetcher).output_config).toMatchObject({ format: { type: "json_schema" }, effort: "low" });
    expect(bodyAt(fetcher).thinking).toMatchObject({ type: "adaptive" });
    expect(vertex("claude-opus-4-1").capabilities.structuredOutput).toBe(false);
  });

  it("rejects API keys, unsafe IDs and Google grounding before fetch", () => {
    const fetcher = vi.fn();
    expect(() => createVertex({ apiKey: "test", fetch: fetcher as typeof fetch })("claude-sonnet-4-6")).toThrow(ConfigurationError);
    expect(() => provider(fetcher)("claude-../../other")).toThrow(ConfigurationError);
    expect(() => provider(fetcher).groundedLanguageModel!("claude-sonnet-4-6")).toThrow(UnsupportedFeatureError);
    expect(() => provider(fetcher).embeddingModel("claude-sonnet-4-6")).toThrow(UnsupportedFeatureError);
    expect(() => provider(fetcher).realtimeModel!("claude-sonnet-4-6")).toThrow(UnsupportedFeatureError);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    { providerOptions: { speed: "fast" } },
    { providerOptions: { stream: true } },
    { providerOptions: { betas: ["test-beta"] } },
    { providerOptions: { mcp_servers: [] } },
    { providerOptions: { fallbacks: "default" } },
    { tools: { search: hostedTool({ provider: "anthropic", type: "web_fetch_20250910", name: "fetch" }) } },
    { messages: [{ role: "user", parts: [{ type: "file", mediaType: "application/pdf", data: "file_abc" }] }] }
  ])("rejects direct-API-only inputs before sending a request: %j", async (extra) => {
    const fetcher = vi.fn();
    const model = provider(fetcher)("claude-sonnet-4-6");
    expect(model.capabilities.webSearch).toBe(true);
    await expect(model.generate({ ...input, ...extra } as ModelGenerateInput)).rejects.toBeInstanceOf(UnsupportedFeatureError);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("preserves global and revision IDs and does not authenticate rawFetch", async () => {
    const fetcher = vi.fn(async () => response());
    const vertex = provider(fetcher, { location: "global" });
    await vertex("claude-3-5-sonnet-v2@20241022").generate(input);
    expect(fetcher.mock.calls[0][0]).toBe("https://aiplatform.googleapis.com/v1/projects/test-project/locations/global/publishers/anthropic/models/claude-3-5-sonnet-v2%4020241022:rawPredict");
    await vertex.rawFetch("https://example.com");
    expect(fetcher.mock.calls[1][1]).toBeUndefined();
  });

  it("routes explicit raw publisher resources without pretending they use Gemini messages", async () => {
    const fetcher = vi.fn(async () => Response.json({ output: "raw" }));
    const vertex = provider(fetcher);
    expect(vertex.predictionModel!("publishers/anthropic/models/claude-sonnet-4-6").capabilities).toMatchObject({ rawPrediction: true, streaming: false, tools: false, webSearch: false });
    await predictRaw({ model: vertex.predictionModel!("publishers/anthropic/models/claude-sonnet-4-6"), body: { anthropic_version: "vertex-2023-10-16", messages: [], max_tokens: 32 }, providerOptions: { action: "rawPredict" } });
    expect(fetcher.mock.calls[0][0]).toMatch(/publishers\/anthropic\/models\/claude-sonnet-4-6:rawPredict$/);
    expect(bodyAt(fetcher)).not.toHaveProperty("instances");
    expect(() => vertex.predictionModel!("publishers/../models/test")).toThrow(ConfigurationError);
    expect(() => vertex.predictionModel!("claude-sonnet-4-6")).toThrow(ConfigurationError);
    expect(() => vertex.predictionModel!("publishers/anthropic/models/a/b")).toThrow(ConfigurationError);
  });
});

describe("Sonnet 5.5 on Vertex", () => {
  it.each(["claude-sonnet-5-5", "claude-sonnet-5-5@20260928"])("routes %s with between_tools and preserves Google identity", async (id) => {
    const fetcher = vi.fn(async () => response());
    const model = provider(fetcher)(id);
    await model.generate({ ...input, reasoning: { effort: "none" } });
    expect(model.provider).toBe("vertex");
    expect(fetcher.mock.calls[0][0]).toContain(`/publishers/anthropic/models/${encodeURIComponent(id)}:rawPredict`);
    expect(bodyAt(fetcher)).toMatchObject({ thinking: { type: "between_tools" }, anthropic_version: "vertex-2023-10-16" });
    expect(bodyAt(fetcher)).not.toHaveProperty("model");
    expect(bodyAt(fetcher)).not.toHaveProperty("anthropic_beta");
  });

  it("maps thinking betas into the body and serializes the computer toolset", async () => {
    const fetcher = vi.fn(async () => response());
    const model = provider(fetcher)("claude-sonnet-5-5");
    await model.generate({ ...input,
      tools: { computer: hostedTool({ provider: "vertex", type: "computer_toolset_20260801", name: "computer" }) },
      providerOptions: { thinking: { type: "adaptive", display: "updates", block_binding: { prefix_mismatch_behavior: "drop_block" } } }
    });
    expect(model.capabilities.agentCapabilities?.toolsets).toBe(true);
    expect(bodyAt(fetcher).tools).toEqual([{ type: "computer_toolset_20260801" }]);
    expect(bodyAt(fetcher).anthropic_beta).toEqual(["thinking-display-updates-2026-08-18", "thinking-binding-controls-2026-08-01"]);
    expect(new Headers(fetcher.mock.calls[0][1].headers).has("anthropic-beta")).toBe(false);
  });

  it("rejects forced tools and incompatible thinking/computer options before Google fetch", async () => {
    const fetcher = vi.fn();
    const model = provider(fetcher)("claude-sonnet-5-5");
    const invalid: Partial<ModelGenerateInput>[] = [
      { reasoning: { budgetTokens: 1024 } },
      { providerOptions: { thinking: { type: "disabled" } } },
      { providerOptions: { thinking: { type: "between_tools" }, output_config: { effort: "max" } } },
      { toolChoice: "required" },
      { toolChoice: { toolName: "sum" } },
      { tools: { computer: hostedTool({ provider: "vertex", type: "computer_20250124", name: "computer" }) } },
      { tools: { computer: hostedTool({ provider: "vertex", type: "computer_20251124", name: "computer" }) } },
    ];
    for (const options of invalid) {
      await expect(model.generate({ ...input, ...options })).rejects.toThrow();
      await expect(model.stream({ ...input, ...options })).rejects.toThrow();
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("streams with between_tools using streamRawPredict", async () => {
    const data = [
      ["content_block_start", { index: 0, content_block: { type: "thinking", thinking: "", signature: "" } }],
      ["content_block_delta", { index: 0, delta: { type: "thinking_delta", thinking: "Checking." } }],
      ["content_block_delta", { index: 0, delta: { type: "signature_delta", signature: "opaque" } }],
      ["content_block_stop", { index: 0 }],
      ["message_delta", { delta: { stop_reason: "end_turn" } }], ["message_stop", {}],
    ];
    const fetcher = vi.fn(async () => new Response(data.map(([event, body]) => `event: ${event}\ndata: ${JSON.stringify(body)}\n\n`).join("")));
    const received = [];
    for await (const event of await provider(fetcher)("claude-sonnet-5-5").stream({ ...input, reasoning: { effort: "none" } })) received.push(event);
    expect(fetcher.mock.calls[0][0]).toContain(":streamRawPredict");
    expect(bodyAt(fetcher).thinking).toEqual({ type: "between_tools" });
    expect(received).toContainEqual(expect.objectContaining({ type: "provider-data", data: { type: "signature_delta", signature: "opaque" } }));
  });
});

it.each(["claude-fable-5-2", "claude-mythos-5-2", "claude-opus-5-6", "claude-sonnet-5-6"])("supports %s computer toolsets and bound thinking on Vertex", async (id) => {
  const fetcher = vi.fn(async () => response());
  const model = provider(fetcher)(id);
  await model.generate({ ...input,
    tools: { computer: hostedTool({ provider: "anthropic", type: "computer_toolset_20260801", name: "computer" }) },
    providerOptions: { thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } } }
  });
  expect(bodyAt(fetcher, 0)).toMatchObject({
    tools: [{ type: "computer_toolset_20260801" }],
    thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } },
    anthropic_beta: expect.arrayContaining(["thinking-binding-controls-2026-08-01"])
  });
  await expect(model.generate({ ...input, toolChoice: "required" })).rejects.toThrow("automatic or disabled");
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("routes fast mode only to Opus 5.6 and keeps the Google wire contract", async () => {
  const fetcher = vi.fn(async () => response());
  const vertex = provider(fetcher);
  const fast = { ...input, providerOptions: { speed: "fast" as const } };
  await expect(vertex("claude-sonnet-5-6").stream(fast)).rejects.toThrow("speed");
  await vertex("claude-opus-5-6").generate(fast);
  expect(fetcher.mock.calls[0][0]).toContain("publishers/anthropic/models/claude-opus-5-6:rawPredict");
  expect(bodyAt(fetcher)).toMatchObject({ speed: "fast", anthropic_version: "vertex-2023-10-16" });
  expect(bodyAt(fetcher)).not.toHaveProperty("anthropic_beta");
});
