import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  ConfigurationError, ProviderHTTPError, hostedTool, providerDataPart, tool,
  type ModelCapabilities, type ModelMessage, type StreamEvent
} from "@zhivex-ai/core";
import * as root from "../src/index.js";
import {
  createOpenAIChatCompletionsModel, createResponsesModel, encodeResponsesInput, requiresResponsesAPI,
  type ResponsesModelOptions, type ResponsesPolicy, type TransportRequest
} from "../src/transport/index.js";

const capabilities: ModelCapabilities = {
  streaming: true, tools: true, structuredOutput: true, jsonMode: true, toolChoice: true, parallelToolCalls: true,
  vision: true, files: true, audioInput: true, audioOutput: false, embeddings: false, reasoning: true, webSearch: true,
  agentCapabilities: {
    supportTier: "tier-a", durableAgent: true, toolChoiceNone: true, approvalRequests: true, hostedWebSearch: true,
    hostedFileSearch: true, remoteMcp: true, computerUse: true, codeExecution: true, toolsets: false,
    shell: true, applyPatch: true, programmaticToolCalling: true, multiAgent: true
  }
};
const messages: ModelMessage[] = [{ role: "user", parts: [{ type: "text", text: "hello" }] }];
const usage = { input_tokens: 3, output_tokens: 2, total_tokens: 5 };
const answer = { type: "message", role: "assistant", content: [{ type: "output_text", text: "hi" }] };
const call = { type: "function_call", id: "fc_1", call_id: "call_1", name: "lookup", arguments: "{}" };
const computer = { type: "computer_call", id: "cu_1", call_id: "call_c", actions: [{ type: "wait" }] };
const image = { type: "image_generation_call", id: "ig_1", result: "AQI=" };
const search = { type: "web_search_call", id: "ws_1" };
const reply = (output: unknown[] = [answer], extra: Record<string, unknown> = {}) =>
  Response.json({ id: "resp_1", status: "completed", output, usage, ...extra });
const sse = (...events: unknown[]) =>
  new Response(events.map((event) => `data: ${typeof event === "string" ? event : JSON.stringify(event)}\n\n`).join(""));
const done = (item: unknown) => ({ type: "response.output_item.done", output_index: 0, item });
const terminal = (status: string, extra: Record<string, unknown> = {}) =>
  ({ type: `response.${status}`, response: { id: "resp_1", status, usage, ...extra } });
const lookup = (name = "lookup", metadata?: Record<string, any>) =>
  ({ ...tool({ name, schema: z.object({}), execute: () => ({}) }), ...(metadata ? { metadata } : {}) });

const host = (respond: () => Response = () => reply()) => {
  const requests: TransportRequest[] = [];
  const send = async (request: TransportRequest) => { requests.push(request); return respond(); };
  return { requests, send, body: (index = 0) => JSON.parse(JSON.stringify(requests[index]!.body)) };
};
const model = (send: ResponsesModelOptions["send"], policy?: ResponsesPolicy, extra: Partial<ResponsesModelOptions> = {}) =>
  createResponsesModel({ provider: "acme", modelId: "m-1", capabilities, send, policy, ...extra });
const collect = async (events: AsyncIterable<StreamEvent>) => {
  const seen: StreamEvent[] = [];
  try {
    for await (const event of events) seen.push(event);
    return { seen, error: undefined as any };
  } catch (error) {
    return { seen, error: error as any };
  }
};

afterEach(() => vi.restoreAllMocks());

describe("transport boundary", () => {
  const sourceRoot = fileURLToPath(new URL("../src/", import.meta.url));

  it("loads only transport modules, Core provider helpers, Zod and node:buffer", () => {
    const files = new Set<string>();
    const external = new Set<string>();
    const visit = (file: string) => {
      if (files.has(file)) return;
      files.add(file);
      const source = readFileSync(file, "utf8");
      expect(source).not.toMatch(/\bclass\s+\w+\s+extends/);
      expect(source).not.toMatch(/process\.env|globalThis\.fetch/);
      for (const match of source.matchAll(/(?:from\s+|import\s*\(?\s*)["']([^"']+)["']/g)) {
        const specifier = match[1]!;
        if (specifier.startsWith(".")) visit(path.resolve(path.dirname(file), specifier.replace(/\.js$/, ".ts")));
        else external.add(specifier);
      }
    };
    visit(path.join(sourceRoot, "transport/index.ts"));
    expect([...files].map((file) => path.relative(sourceRoot, file)).filter((file) => !file.startsWith("transport/"))).toEqual([]);
    expect([...external].sort()).toEqual(["@zhivex-ai/core/provider", "node:buffer", "zod"]);
  });

  it("stays out of the provider root", () => {
    expect(root).not.toHaveProperty("createResponsesModel");
    expect(root).not.toHaveProperty("createOpenAIChatCompletionsModel");
    const manifest = JSON.parse(readFileSync(path.join(sourceRoot, "../package.json"), "utf8"));
    expect(manifest.exports["./transport"].import).toBe("./dist/transport/index.js");
  });
});

describe("createResponsesModel", () => {
  it("hands an encoded request to the host and uses its identity", async () => {
    const { requests, send, body } = host();
    const result = await model(send).generate({
      messages, maxRetries: 2, retryBackoffMs: 5,
      providerOptions: { apiMode: "responses", headers: { "x-trace": "1", Authorization: "nope" }, betas: ["b1"], user: "u" }
    });
    expect(body()).toEqual({ user: "u", model: "m-1", input: [{ role: "user", content: [{ type: "input_text", text: "hello" }] }] });
    expect(requests[0]).toMatchObject({ stream: false, headers: { "x-trace": "1", "OpenAI-Beta": "b1" }, retry: { maxRetries: 2, retryBackoffMs: 5 } });
    expect(requests[0]!.retry.abortSignal).toBe(requests[0]!.signal);
    expect(result.messages![0]!.parts.slice(1)).toEqual([
      providerDataPart("acme", { type: "responses_output", items: [answer] }),
      providerDataPart("acme", { responseId: "resp_1" })
    ]);
  });

  it("names the host in errors and keeps diagnostic codes", async () => {
    const failing = model(host(() => reply([{ ...call, arguments: "{" }])).send);
    await expect(failing.generate({ messages })).rejects.toMatchObject({
      provider: "acme", diagnosticCode: "OPENAI_RESPONSES_TOOL_CALL_INVALID", reason: "invalid_json", retryable: true
    });
    const foreign = { t: hostedTool({ provider: "other", type: "web_search", name: "t" }) };
    await expect(failing.generate({ messages, tools: foreign })).rejects.toThrow('Provider "acme" does not support hosted tools');
    const limited = model(host().send, { providerLabel: "Acme" }, { capabilities: { ...capabilities, tools: false } });
    await expect(limited.generate({ messages, tools: foreign })).rejects.toThrow('Acme model "m-1" has no declared tool support.');
    await expect(model(host(() => new Response("no", { status: 400 })).send).generate({ messages }))
      .rejects.toThrow("acme request failed with status 400.");
    const { error } = await collect(await model(host(() => sse({ type: "error", message: "boom" })).send).stream({ messages }));
    expect(error).toBeInstanceOf(ProviderHTTPError);
    expect(error.message).toBe("acme Responses stream failed: boom");
  });

  it("reports invalid retries and cancellation before encoding errors", async () => {
    const tools = { t: hostedTool({ provider: "other", type: "web_search", name: "t" }) };
    const { send, requests } = host();
    await expect(model(send).generate({ messages, tools, maxRetries: -1 })).rejects.toThrow("maxRetries");
    await expect(model(send).generate({ messages, tools, abortSignal: AbortSignal.abort(new Error("stop")) })).rejects.toThrow("stop");
    expect(requests).toHaveLength(0);
  });

  it("accepts configured foreign identities for tools and history separately", async () => {
    const history: ModelMessage[] = [...messages, { role: "assistant", parts: [providerDataPart("openai", { responseId: "r0" })] }, ...messages];
    const tools = { t: hostedTool({ provider: "openai", type: "web_search", name: "t" }) };
    const { send, body } = host();
    await model(send, { acceptedHostedToolProviders: ["openai"] }).generate({ messages: history, tools });
    await model(send, { acceptedHostedToolProviders: ["openai"], acceptedHistoryProviders: ["openai"] }).generate({ messages: history, tools });
    expect(body(0).previous_response_id).toBeUndefined();
    expect(body(1).previous_response_id).toBe("r0");
  });

  it("applies host request preparation, media encoding and encrypted reasoning", async () => {
    const { send, body } = host();
    const audio: ModelMessage[] = [{ role: "user", parts: [{ type: "audio", data: "AQI=", mediaType: "audio/wav" }] }];
    await expect(model(send).generate({ messages: audio })).rejects.toThrow('does not support audio input on Responses');
    await model(send, {
      includeEncryptedReasoning: true,
      prepareRequest: (_input, { baseModel: _base, ...rest }) => ({ ...rest, store: false }),
      encodeMediaInput: () => ({ type: "input_audio" })
    }).generate({ messages: audio, providerOptions: { baseModel: "x" } });
    expect(body()).toEqual({
      store: false, include: ["reasoning.encrypted_content"], model: "m-1",
      input: [{ role: "user", content: [{ type: "input_audio" }] }]
    });
  });

  it("uses per-call capabilities and lets the host own the checks", async () => {
    const { send } = host();
    const none = { ...capabilities, tools: false, agentCapabilities: undefined };
    const tools = { t: hostedTool({ provider: "acme", type: "tool_search", name: "t" }) };
    const perCall = model(send, {}, { capabilities: none, resolveCapabilities: () => capabilities });
    expect(perCall.resolveCapabilities!({})).toBe(capabilities);
    await expect(perCall.generate({ messages, tools: { lookup: lookup() } })).resolves.toMatchObject({ text: "hi" });
    await expect(model(send, { capabilityChecks: "tools" }, { capabilities: none }).generate({ messages, tools })).rejects.toThrow("tool_search");
    await expect(model(send, { capabilityChecks: "none" }, { capabilities: none }).generate({ messages, tools })).resolves.toMatchObject({ text: "hi" });
  });

  it("reads namespaced tool metadata and legacy name-only results", async () => {
    const shell = { type: "shell_call", call_id: "s1", action: { commands: ["ls"] } };
    const { send, body } = host(() => reply([shell]));
    const tools = { run: lookup("run", { "acme.responses_tool_type": "shell", "acme.responses_tool_config": { environment: { type: "local" } } }) };
    expect(requiresResponsesAPI({ tools })).toBe(false);
    expect(requiresResponsesAPI({ tools }, "acme")).toBe(true);
    expect(requiresResponsesAPI({ providerOptions: { multi_agent: { enabled: true } } })).toBe(true);
    const acme = model(send, { toolMetadataNamespace: "acme", inferToolTypeFromName: true });
    const result = await acme.generate({ messages, tools });
    expect(body().tools).toEqual([{ type: "shell", environment: { type: "local" } }]);
    expect(result.messages![0]!.parts[0]).toMatchObject({ toolCall: { name: "run", providerMetadata: { responsesToolType: "shell" } } });
    await acme.generate({ messages: [...messages, { role: "tool", parts: [{ type: "tool-result", toolResult: { toolCallId: "s0", toolName: "shell", output: { stdout: "ok" }, isError: false } }] }] });
    expect(body(1).input[1]).toMatchObject({ type: "shell_call_output", call_id: "s0" });
  });

  it("keeps disabled extensions as provider data or rejects them", async () => {
    const policy: ResponsesPolicy = {
      capabilityChecks: "none",
      extensions: { computerCalls: false, hostedImages: false, programmaticToolCalling: false, multiAgent: false }
    };
    const result = await model(host(() => reply([computer, image])).send, policy).generate({ messages });
    expect(result.finishReason).toBe("stop");
    expect(result.images).toEqual([]);
    expect(result.messages![0]!.parts.slice(0, 2)).toEqual([providerDataPart("acme", computer), providerDataPart("acme", image)]);
    const { seen } = await collect(await model(host(() => sse(done(computer), done(image), terminal("completed"))).send, policy).stream({ messages }));
    expect(seen.map((event) => event.type)).not.toContain("tool-call");
    expect(seen[0]).toEqual({ type: "provider-data", provider: "acme", data: computer });
    const acme = model(host().send, policy);
    await expect(acme.generate({ messages, tools: { p: hostedTool({ provider: "acme", type: "programmatic_tool_calling", name: "p" }) } }))
      .rejects.toThrow("Programmatic Tool Calling");
    await expect(acme.generate({ messages, providerOptions: { multi_agent: { enabled: true } } })).rejects.toThrow("Multi-agent");
  });

  it("tags hosted images with the host and disables retries for programs", async () => {
    const { seen } = await collect(await model(host(() => sse(done(image), terminal("completed"))).send).stream({ messages }));
    expect(seen[0]).toMatchObject({ type: "image-generation", provider: "acme" });
    const { send, requests } = host();
    await model(send).generate({ messages, maxRetries: 3, tools: { p: hostedTool({ provider: "acme", type: "programmatic_tool_calling", name: "p" }) } });
    expect(requests[0]!.retry.maxRetries).toBe(0);
  });

  it("maps usage, incomplete details and diagnostics through policy", async () => {
    const policy: ResponsesPolicy = {
      mapUsage: () => ({ inputTokens: 1, outputTokens: 1, totalTokens: 2 }),
      mapIncompleteDetails: true,
      toolCallDiagnosticCode: (reason) => `ACME_${reason}`,
      retryableToolCallErrors: false
    };
    const incomplete = (reason: string) => ({ status: "incomplete", incomplete_details: { reason } });
    expect(await model(host(() => reply([answer], incomplete("content_filter"))).send, policy).generate({ messages }))
      .toMatchObject({ finishReason: "content-filter", usage: { totalTokens: 2 } });
    const { seen } = await collect(await model(host(() => sse(terminal("incomplete", incomplete("max_output_tokens")))).send, policy).stream({ messages }));
    expect(seen.at(-1)).toMatchObject({ finishReason: "length", usage: { totalTokens: 2 } });
    await expect(model(host(() => reply([{ ...call, arguments: "" }])).send, policy).generate({ messages }))
      .rejects.toMatchObject({ diagnosticCode: "ACME_empty_arguments", retryable: false });
  });

  it("applies a stricter stream failure policy", async () => {
    const policy: ResponsesPolicy = {
      stream: {
        finishBeforeFailure: true,
        hostedItemsImplyEffects: true,
        error: (failure) => Object.assign(new ConfigurationError(failure.kind), { failure })
      }
    };
    const run = async (response: Response) => collect(await model(host(() => response).send, policy).stream({ messages }));

    const failed = await run(sse(done(search), done(call), terminal("failed")));
    expect(failed.seen.at(-1)).toMatchObject({ type: "finish", finishReason: "error" });
    expect(failed.error).toMatchObject({ reason: "response_failed", effectsPossible: true, usage: { totalTokens: 5 } });

    for (const event of [done(image), { type: "response.image_generation_call.partial_image", partial_image_b64: "AQI=", partial_image_index: 0 }]) {
      const afterImage = await run(sse(event, terminal("failed")));
      expect(afterImage.seen[0]).toMatchObject({ type: "image-generation" });
      expect(afterImage.error).toMatchObject({ effectsPossible: true, retryable: false });
    }

    const incomplete = await run(sse(done({ ...call, status: "incomplete" }), terminal("incomplete")));
    expect(incomplete.error).toBeUndefined();
    expect(incomplete.seen.map((event) => event.type)).toEqual(["provider-data", "finish"]);

    expect((await run(sse())).error.failure).toMatchObject({ kind: "truncated", pendingToolCalls: false, effectsPossible: false });
    expect((await run(sse(done(call)))).error.failure).toMatchObject({ kind: "truncated", pendingToolCalls: true });
    expect((await run(sse(done(search), "{"))).error.failure).toMatchObject({ kind: "invalid-json", effectsPossible: true });
    expect((await run(sse({ type: "error", code: "x" }))).error.failure).toMatchObject({ kind: "error-event", event: { code: "x" } });
    const broken = new Response(new ReadableStream({ start: (controller) => controller.error(new Error("reset")) }));
    expect((await run(broken)).error.failure).toMatchObject({ kind: "interrupted" });
  });

  it("encodes input for hosts with stricter item shapes", () => {
    const history: ModelMessage[] = [
      { role: "assistant", parts: [
        { type: "text", text: "a" }, { type: "text", text: "b" },
        { type: "tool-call", toolCall: { id: "s1", name: "shell", input: { action: { commands: ["ls"] }, maxOutputLength: 50 } } },
        { type: "tool-call", toolCall: { id: "p1", name: "apply_patch", input: { operation: { type: "delete_file", path: "x" } } } }
      ] },
      { role: "tool", parts: [{ type: "tool-result", toolResult: {
        toolCallId: "s1", toolName: "shell", isError: false,
        output: { stdout: "", stderr: "", outcome: { type: "timeout", exitCode: 1 }, maxOutputLength: 1024 }
      } }] }
    ];
    const policy: ResponsesPolicy = { inferToolTypeFromName: true, assistantTextFormat: "string", normalizeShellOutput: true };
    expect(encodeResponsesInput(history, { provider: "acme", policy })).toEqual([
      { role: "assistant", content: "ab" },
      { type: "shell_call", call_id: "s1", status: "completed", action: { commands: ["ls"], max_output_length: 50 } },
      { type: "apply_patch_call", call_id: "p1", status: "completed", operation: { type: "delete_file", path: "x" } },
      { type: "shell_call_output", call_id: "s1", max_output_length: 50, output: [{ stdout: "", stderr: "", outcome: { type: "timeout" } }] }
    ]);
    expect(encodeResponsesInput(history, { provider: "acme", policy, tools: { shell: lookup("shell") } }).at(-1))
      .toMatchObject({ type: "function_call_output" });
    expect(encodeResponsesInput(history, { provider: "acme" })[0]).toMatchObject({ content: [{ type: "output_text" }, { type: "output_text" }] });
  });

  it("can stop reading at the terminal event", async () => {
    const cancel = vi.fn();
    const open = new Response(new ReadableStream({
      start: (controller) => controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(terminal("completed"))}\n\n`)),
      cancel
    }));
    const { seen } = await collect(await model(host(() => open).send, { stream: { endAtTerminalEvent: true } }).stream({ messages }));
    expect(seen.at(-1)).toMatchObject({ type: "finish" });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("warns once per instance unless the host handles warnings", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const first = model(host().send);
    await first.generate({ messages, seed: 1 });
    await first.generate({ messages, seed: 1 });
    await model(host().send).generate({ messages, seed: 1 });
    expect(warn).toHaveBeenCalledTimes(2);
    const onWarning = vi.fn();
    await model(host().send, { onWarning }).generate({ messages, stopSequences: ["x"] });
    expect(onWarning).toHaveBeenCalledWith('Provider "acme" does not support stopSequences. The Responses API does not accept stop sequences. The option was ignored.');
  });
});

describe("createOpenAIChatCompletionsModel", () => {
  const chatReply = () => Response.json({ choices: [{ message: { content: "hi" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } });

  it("maps Chat Completions requests with host policy", async () => {
    const { send, body } = host(chatReply);
    const onWarning = vi.fn();
    const chat = createOpenAIChatCompletionsModel({
      provider: "acme", modelId: "m-1", capabilities, send,
      policy: { useMaxCompletionTokens: true, samplingRejection: () => "M1", onWarning }
    });
    const result = await chat.generate({ messages, maxTokens: 10, seed: 4, providerOptions: { prompt_cache_options: { ttl: "12h" } } });
    expect(result).toMatchObject({ text: "hi", finishReason: "stop", usage: { inputTokens: 1 } });
    expect(body()).toEqual({ model: "m-1", messages: [{ role: "user", content: "hello" }], max_completion_tokens: 10, stream: false });
    expect(onWarning.mock.calls.flat()).toEqual([
      'Provider "acme" does not support prompt_cache_options.ttl "12h" on Chat Completions. The option was ignored.',
      'Provider "acme" does not support seed. M1 does not support seed. The option was ignored.'
    ]);
  });

  it("streams and rejects Responses-only requests", async () => {
    const { send, body } = host(() => sse({ choices: [{ delta: { content: "hi" }, finish_reason: "stop" }] }, "[DONE]"));
    const chat = createOpenAIChatCompletionsModel({ provider: "acme", modelId: "m-1", capabilities, send });
    const { seen } = await collect(await chat.stream({ messages }));
    expect(body()).toMatchObject({ stream: true, stream_options: { include_usage: true } });
    expect(seen.at(-1)).toMatchObject({ type: "finish" });
    await expect(chat.generate({ messages, tools: { t: hostedTool({ provider: "acme", type: "web_search", name: "t" }) } }))
      .rejects.toThrow('Provider "acme" cannot use apiMode "chat"');
  });
});
