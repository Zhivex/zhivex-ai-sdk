import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  ConfigurationError, createTextMessage, generateText, hostedTool, providerDataPart, streamText, tool,
  type JsonValue, type ModelGenerateInput, type ModelMessage, type StreamEvent
} from "@zhivex-ai/core";
import {
  AzureOpenAIAuthenticationError, azureOpenAIApplyPatchTool, azureOpenAIShellTool, createAzureOpenAI
} from "../src/index.js";

const messages = [createTextMessage("user", "hello")];
const answer = { type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text: "hi", annotations: [] }] };
const call = { type: "function_call", id: "fc_1", call_id: "call_1", name: "lookup", arguments: "{}", status: "completed" };
const reasoning = { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "opaque" };
const usage = { input_tokens: 3, output_tokens: 2, total_tokens: 5 };
const reply = (output: unknown[] = [answer], extra: Record<string, unknown> = {}) =>
  Response.json({ id: "resp_1", status: "completed", output, usage, ...extra });
const frames = (...events: unknown[]) =>
  events.map((event) => `data: ${typeof event === "string" ? event : JSON.stringify(event)}\n\n`).join("");
const sse = (...events: unknown[]) => new Response(frames(...events));
const done = (item: unknown, output_index = 0) => ({ type: "response.output_item.done", output_index, item });
const terminal = (status = "completed", output: unknown[] = []) =>
  ({ type: `response.${status}`, response: { id: "resp_1", status, output, usage } });
const lookup = (name = "lookup") => tool({ name, schema: z.object({}), execute: () => ({ ok: true }) });
const data = (value: unknown) => providerDataPart("azure-openai", value as JsonValue);
const toolCall = (id: string, name: string, input: JsonValue = {}) => ({ type: "tool-call" as const, toolCall: { id, name, input } });
const toolResult = (id: string, name: string, output: JsonValue = { ok: true }) =>
  ({ type: "tool-result" as const, toolResult: { toolCallId: id, toolName: name, output, isError: false } });

const setup = (...replies: Response[]) => {
  const fetcher = vi.fn(async (_url: unknown, _init?: RequestInit) => replies.shift() ?? reply());
  const provider = createAzureOpenAI({ apiKey: "test", endpoint: "https://example.openai.azure.com", fetch: fetcher as unknown as typeof fetch });
  const body = (index = 0) => JSON.parse(String(fetcher.mock.calls[index]![1]!.body));
  const headers = (index = 0) => fetcher.mock.calls[index]![1]!.headers as Record<string, string>;
  const model = (id = "gpt-5.4") => provider(id);
  const send = async (input: Partial<ModelGenerateInput> = {}, id?: string) => {
    await model(id).generate({ messages, ...input, providerOptions: { apiMode: "responses", ...input.providerOptions } });
    return body(fetcher.mock.calls.length - 1);
  };
  return { fetcher, provider, body, headers, model, send };
};
const collect = async (events: Promise<AsyncIterable<StreamEvent>>) => {
  const seen: StreamEvent[] = [];
  try {
    for await (const event of await events) seen.push(event);
    return { seen, error: undefined as any };
  } catch (error) {
    return { seen, error: error as any };
  }
};

afterEach(() => vi.restoreAllMocks());

describe("Azure OpenAI on the shared Responses transport", () => {
  it("encodes rebuilt history with top-level function calls", async () => {
    const { send } = setup();
    const body = await send({
      messages: [
        ...messages,
        { role: "assistant", parts: [{ type: "text", text: "Checking." }, toolCall("call_1", "lookup")] },
        { role: "tool", parts: [toolResult("call_1", "lookup")] }
      ]
    });
    expect(body.input).toEqual([
      { role: "user", content: [{ type: "input_text", text: "hello" }] },
      { role: "assistant", content: "Checking." },
      { type: "function_call", call_id: "call_1", name: "lookup", arguments: "{}" },
      { type: "function_call_output", call_id: "call_1", output: '{"ok":true}' }
    ]);
  });

  it("replays output items when responses are not stored", async () => {
    const providerOptions = { apiMode: "responses" as const, store: false };
    const tools = { lookup: lookup() };
    const generated = setup(reply([reasoning, call]));
    await generateText({ model: generated.model(), prompt: "hello", tools, maxSteps: 2, providerOptions });
    const streamed = setup(
      sse(done(reasoning), done(call, 1), terminal("completed", [reasoning, call])),
      sse({ type: "response.output_text.delta", delta: "hi" }, done(answer), terminal("completed", [answer]))
    );
    await streamText({ model: streamed.model(), prompt: "hello", tools, maxSteps: 2, providerOptions }).collect();
    for (const { body } of [generated, streamed]) {
      expect(body(1).previous_response_id).toBeUndefined();
      expect(body(1).input.slice(1)).toEqual([reasoning, call, { type: "function_call_output", call_id: "call_1", output: '{"ok":true}' }]);
    }
  });

  it("replays only encrypted reasoning from history stored by earlier releases", async () => {
    const { send } = setup();
    const history = (item: unknown): ModelMessage[] => [
      ...messages,
      { role: "assistant", parts: [data(item), toolCall("call_1", "lookup")] },
      { role: "tool", parts: [toolResult("call_1", "lookup")] }
    ];
    expect((await send({ messages: history(reasoning) })).input[1]).toEqual(reasoning);
    expect((await send({ messages: history({ ...reasoning, encrypted_content: null }) })).input[1].type).toBe("function_call");
  });

  it("honors raw text and tool choice options, topP and reasoning_effort", async () => {
    const { send, model } = setup();
    const body = await send({
      topP: 0.8,
      providerOptions: {
        text: { verbosity: "low" },
        tool_choice: { type: "function", function: { name: "lookup" } },
        reasoning_effort: "low",
        reasoning: { summary: "auto" },
        max_completion_tokens: 10,
        baseModel: "gpt-5.4"
      }
    });
    expect(body).toMatchObject({
      top_p: 0.8, text: { verbosity: "low" }, tool_choice: { type: "function", name: "lookup" },
      reasoning: { effort: "low", summary: "auto" }
    });
    for (const key of ["apiMode", "baseModel", "reasoning_effort", "max_completion_tokens"]) expect(body).not.toHaveProperty(key);
    expect((await send({ reasoning: { effort: "high" }, providerOptions: { reasoning_effort: "low" } })).reasoning).toEqual({ effort: "high" });
    expect(model().resolveCapabilities!({ providerOptions: { apiMode: "responses" } }).sampling).toEqual({ topP: true });
    expect(model().resolveCapabilities!({}).sampling).toBeUndefined();
    await expect(model("gpt-6-astra").generate({ messages, topP: 0.5 })).rejects.toThrow("does not support temperature or top_p");
  });

  it("sends per-call headers without replacing credentials", async () => {
    const { send, headers } = setup();
    const body = await send({ providerOptions: { headers: { "x-ms-oai-image-generation-deployment": "img", "API-Key": "other", authorization: "x" } } });
    expect(body).not.toHaveProperty("headers");
    expect(headers()).toEqual({ "x-ms-oai-image-generation-deployment": "img", "content-type": "application/json", "api-key": "test" });
  });

  it("exposes refusals and keeps Azure usage and typed HTTP errors", async () => {
    const { model } = setup(
      reply([{ ...answer, content: [{ type: "refusal", refusal: "No." }] }]),
      new Response("denied", { status: 401 })
    );
    const result = await model("gpt-6-astra").generate({ messages });
    expect(result).toMatchObject({ text: "No.", finishReason: "refusal" });
    expect(result.usage).toEqual({ inputTokens: 3, outputTokens: 2, totalTokens: 5 });
    await expect(model("gpt-6-astra").generate({ messages })).rejects.toBeInstanceOf(AzureOpenAIAuthenticationError);
  });

  it("rejects unusable tool calls with Azure diagnostic codes", async () => {
    const { model } = setup(
      reply([call], { status: "incomplete" }),
      reply([call], { status: "failed" }),
      reply([{ ...call, arguments: "{" }])
    );
    const fail = () => model("gpt-6-astra").generate({ messages });
    await expect(fail()).rejects.toMatchObject({ provider: "azure-openai", diagnosticCode: "AZURE_OPENAI_MALFORMED_TOOL_USE", reason: "response_incomplete", retryable: false });
    await expect(fail()).rejects.toMatchObject({ diagnosticCode: "AZURE_OPENAI_RESPONSE_FAILED", reason: "response_failed" });
    await expect(fail()).rejects.toMatchObject({ diagnosticCode: "AZURE_OPENAI_MALFORMED_TOOL_USE", reason: "invalid_json" });
  });

  it("keeps Azure stream failures", async () => {
    const search = { type: "web_search_call", id: "ws_1", status: "completed" };
    const broken = new Response(new ReadableStream({ start: (controller) => controller.error(new Error("reset")) }));
    const { model } = setup(sse("{"), sse({ type: "error" }), sse(done(call)), sse(done(search)), sse(done(search), terminal("failed")), broken);
    const run = () => collect(model("gpt-6-astra").stream!({ messages }));
    expect((await run()).error).toMatchObject({ name: "ConfigurationError", message: "Azure OpenAI response stream event was not valid JSON." });
    expect((await run()).error).toMatchObject({ message: "Azure OpenAI reported a response stream error." });
    expect((await run()).error).toBeInstanceOf(ConfigurationError);
    expect((await run()).error).toMatchObject({ diagnosticCode: "AZURE_OPENAI_STREAM_INTERRUPTED", effectsPossible: true, retryable: false });
    const failed = await run();
    expect(failed.seen.at(-1)).toMatchObject({ type: "finish", finishReason: "error" });
    expect(failed.error).toMatchObject({ diagnosticCode: "AZURE_OPENAI_RESPONSE_FAILED", effectsPossible: true, usage: { totalTokens: 5 } });
    expect((await run()).error).toMatchObject({ message: "reset" });
  });

  it("releases the connection after the terminal event", async () => {
    const cancel = vi.fn();
    const open = new Response(new ReadableStream({
      start: (controller) => controller.enqueue(new TextEncoder().encode(frames(terminal()))),
      cancel
    }));
    const { model } = setup(open);
    const { seen } = await collect(model("gpt-6-astra").stream!({ messages }));
    expect(seen.at(-1)).toMatchObject({ type: "finish", finishReason: "stop" });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("leaves computer calls as provider data and rejects unsupported extensions", async () => {
    const computer = { type: "computer_call", id: "cu_1", call_id: "call_c", actions: [{ type: "wait" }] };
    const { model } = setup(reply([computer]));
    const astra = model("gpt-6-astra");
    expect((await astra.generate({ messages })).messages![0]!.parts[0]).toEqual(data(computer));
    await expect(astra.generate({ messages, providerOptions: { multi_agent: { enabled: true } } })).rejects.toThrow("Multi-agent");
    await expect(astra.generate({ messages, tools: { p: hostedTool({ provider: "openai", type: "programmatic_tool_calling", name: "p" }) } }))
      .rejects.toThrow("Programmatic Tool Calling");
  });

  it("runs shell and apply patch calls in the documented shape", async () => {
    const shell = { type: "shell_call", id: "sh_1", call_id: "call_s", status: "completed", action: { commands: ["echo one", "echo two"], timeout_ms: null, max_output_length: 500 } };
    const slow = { ...shell, id: "sh_2", call_id: "call_t", action: { commands: ["sleep 5"], timeout_ms: 50, max_output_length: null } };
    const patch = { type: "apply_patch_call", id: "ap_1", call_id: "call_p", status: "completed", operation: { type: "delete_file", path: "a.txt" } };
    const { model, body } = setup(reply([shell, slow, patch]));
    await generateText({
      model: model(), prompt: "hello", maxSteps: 2, toolApprovalPolicy: () => true,
      tools: {
        run: azureOpenAIShellTool({ name: "run" }),
        edit: azureOpenAIApplyPatchTool({ name: "edit", applyOperation: () => ({ status: "completed", output: "deleted" }) })
      }
    });
    const exit = (stdout: string) => ({ stdout, stderr: "", outcome: { type: "exit", exit_code: 0 } });
    expect(body(0).tools).toEqual([{ type: "shell", environment: { type: "local" } }, { type: "apply_patch" }]);
    expect(body(1).input).toEqual([
      { type: "shell_call_output", call_id: "call_s", max_output_length: 500, output: [exit("one\n"), exit("two\n")] },
      { type: "shell_call_output", call_id: "call_t", output: [{ stdout: "", stderr: "", outcome: { type: "timeout" } }] },
      { type: "apply_patch_call_output", call_id: "call_p", status: "completed", output: "deleted" }
    ]);
  });

  it("recognizes legacy shell history by name unless an ordinary function uses it", async () => {
    const { send } = setup();
    const output = { stdout: "ok", stderr: "", outcome: { type: "exit", exitCode: 0 } };
    const history = (...extra: ModelMessage["parts"]): ModelMessage[] => [
      ...messages,
      { role: "assistant", parts: [toolCall("call_s", "shell", { command: "ls" }), ...extra] },
      { role: "tool", parts: [toolResult("call_s", "shell", output)] }
    ];
    expect((await send({ messages: history() })).input.slice(1)).toEqual([
      { type: "shell_call", call_id: "call_s", status: "completed", action: { commands: ["ls"] } },
      { type: "shell_call_output", call_id: "call_s", output: [{ stdout: "ok", stderr: "", outcome: { type: "exit", exit_code: 0 } }] }
    ]);
    expect((await send({ messages: history(), tools: { shell: lookup("shell") } })).input[2].type).toBe("function_call_output");
    const recorded = history(data({ type: "responses_output", items: [{ ...call, call_id: "call_s", name: "shell" }] }), data({ responseId: "resp_0" }));
    expect((await send({ messages: recorded })).input[0].type).toBe("function_call_output");
  });

  it("encodes grounded input the same way and reads text from output items", async () => {
    const { provider, body } = setup(reply([answer]));
    const result = await provider.groundedLanguageModel!("gpt-5.4").generate({
      messages: [...messages, createTextMessage("assistant", "earlier"), ...messages]
    });
    expect(body().input[1]).toEqual({ role: "assistant", content: "earlier" });
    expect(result.text).toBe("hi");
  });
});
