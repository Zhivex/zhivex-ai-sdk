import { hostedTool, type JsonValue, type ModelMessage, type ToolSet } from "../../../packages/core/src/index.js";
import {
  azureOpenAIApplyPatchTool, azureOpenAICodeInterpreterTool, azureOpenAIComputerUseTool, azureOpenAIFileSearchTool,
  azureOpenAIMcpApprovalResponse, azureOpenAIRemoteMcpTool, azureOpenAIShellTool, azureOpenAIToolSearchTool,
  azureOpenAIWebSearchTool, createAzureOpenAI
} from "../../../packages/azure-openai/src/index.js";
import {
  createOpenAI, openAIApplyPatchTool, openAICodeInterpreterTool, openAIComputerTool, openAIComputerUseTool,
  openAIFileSearchTool, openAIHostedShellTool, openAIImageGenerationTool, openAIMcpApprovalResponse,
  openAIProgrammaticTool, openAIProgrammaticToolCallingTool, openAIPromptCacheBreakpoint, openAIRemoteMcpTool,
  openAIShellTool, openAIToolSearchTool, openAIWebSearchTool
} from "../../../packages/openai/src/index.js";
import { createVertex } from "../../../packages/vertex/src/index.js";
import {
  createXAI, xAICodeExecutionTool, xAIFilePart, xAIFileSearchTool, xAIWebSearchTool, xAIXSearchTool
} from "../../../packages/xai/src/index.js";
import {
  call, citySchema, data, failed, httpError, image, json, lookup, message, replayPoints, result, sse, structured, text,
  toolHistory, tools, user, type Capture, type Fetch, type Input, type Reply, type Route, type Scenario, type Wire
} from "./harness.js";

type Scenarios = Record<string, Scenario>;

const usage = { input_tokens: 20, output_tokens: 9, total_tokens: 29 };
const detailedUsage = { ...usage,
  input_tokens_details: { cached_tokens: 4, cache_write_tokens: 2, cache_write_tokens_details: { ttl_30m_tokens: 2 } },
  output_tokens_details: { reasoning_tokens: 3 } };
const answer = (value = "Sunny.", id = "msg_1") =>
  ({ type: "message", id, role: "assistant", status: "completed", content: [{ type: "output_text", text: value, annotations: [] }] });
const refusal = { type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "refusal", refusal: "I can't help." }] };
const fn = (n = 1, extra: Wire = {}) =>
  ({ type: "function_call", id: `fc_${n}`, call_id: `call_${n}`, name: "lookup", arguments: '{"city":"Madrid"}', status: "completed", ...extra });
const reasoning = { type: "reasoning", id: "rs_1", summary: [{ type: "summary_text", text: "Thinking." }], encrypted_content: "opaque" };
const search = { type: "web_search_call", id: "ws_1", status: "completed", action: { type: "search", query: "madrid weather" } };
const shell = { type: "shell_call", id: "sh_1", call_id: "call_sh", status: "completed", action: { commands: ["ls"], max_output_length: 100 } };
const patch = { type: "apply_patch_call", id: "ap_1", call_id: "call_ap", status: "completed", operation: { type: "create_file", path: "a.txt", diff: "+a" } };
const computer = { type: "computer_call", id: "cu_1", call_id: "call_cu", status: "completed", actions: [{ type: "click", x: 1, y: 2, button: "left" }] };

const body = (output: Wire[], extra: Wire = {}) => ({ id: "resp_1", object: "response", status: "completed", output, usage, ...extra });
const incomplete = (reason: string) => ({ status: "incomplete", incomplete_details: { reason } });

const itemEvents = (item: Wire, output_index: number): Wire[] => {
  const at = { item_id: item.id, output_index };
  const added = (open: Wire) => ({ type: "response.output_item.added", output_index, item: { ...item, status: "in_progress", ...open } });
  const done = { type: "response.output_item.done", output_index, item };
  if (item.type === "message") {
    const [content] = item.content;
    const value: string = content.text ?? content.refusal;
    const kind = content.type === "refusal" ? "refusal" : "output_text";
    const half = Math.ceil(value.length / 2);
    return [added({ content: [] }),
      ...[value.slice(0, half), value.slice(half)].map(delta => ({ type: `response.${kind}.delta`, ...at, content_index: 0, delta })),
      done];
  }
  if (item.type === "function_call") {
    const args: string = item.arguments;
    return [added({ arguments: "" }),
      { type: "response.function_call_arguments.delta", ...at, delta: args.slice(0, 4) },
      { type: "response.function_call_arguments.delta", ...at, delta: args.slice(4) },
      { type: "response.function_call_arguments.done", ...at, arguments: args },
      done];
  }
  return [added({}), done];
};
const events = (output: Wire[], extra: Wire = {}) => {
  const response = body(output, extra);
  return [
    { type: "response.created", response: { id: response.id, status: "in_progress", output: [] } },
    ...output.flatMap(itemEvents),
    { type: `response.${response.status}`, response }
  ];
};
const reply = (output: Wire[] = [answer()], extra?: Wire) => json(body(output, extra));
const stream = (output: Wire[] = [answer()], extra?: Wire) => sse(...events(output, extra));

const send = (input: Input, rest: Partial<Scenario> = {}): Scenario => ({ input, replies: [reply()], record: "requests", ...rest });
// Decoding scenarios with default input skip requests that other scenarios record.
const outcome = { record: "outcome" } as const;
const scope = (rest: Partial<Scenario>) => rest.input || rest.modelId ? rest : { ...outcome, ...rest };
const both = (name: string, output: Wire[], rest: Partial<Scenario> = {}, extra?: Wire): Scenarios => ({
  [name]: { ...scope(rest), replies: [reply(output, extra)] },
  [`${name} (stream)`]: { ...scope(rest), mode: "stream", replies: [stream(output, extra)] }
});
// Generate and stream build their request bodies separately.
const sendStream = (input: Input) => send(input, { mode: "stream", replies: [stream()] });
const sendBoth = (name: string, input: Input): Scenarios => ({ [name]: send(input), [`${name} (stream)`]: sendStream(input) });
const streamed = (frames: unknown[], input?: Input): Scenario =>
  ({ ...scope(input ? { input } : {}), mode: "stream", replies: [sse(...frames)] });

const grounded = (modelId: string): Scenario => ({
  input: { maxTokens: 50 },
  replies: [reply([{ ...answer(), content: [{ type: "output_text", text: "Sunny.", annotations: [
    { type: "url_citation", url: "https://example.com/weather", title: "Weather" }
  ] }] }], { output_text: "Sunny." })],
  run: (provider, { messages, maxTokens, maxRetries }) => provider.groundedLanguageModel(modelId).generate({ messages, maxTokens, maxRetries })
});

const httpScenarios = (): Scenarios => ({
  "http 400": { ...outcome, replies: [httpError(400)], input: { maxRetries: 2 } },
  "http 401": { ...outcome, replies: [httpError(401)] },
  "http 429 with retry-after": { ...outcome, replies: [httpError(429, undefined, { "retry-after": "7" })] },
  "http 503 (stream)": { ...outcome, mode: "stream", replies: [httpError(503)] },
  "retries http 503": { ...outcome, input: { maxRetries: 1 }, replies: [httpError(503), reply()] },
  "retries http 503 (stream)": { ...outcome, input: { maxRetries: 1 }, mode: "stream", replies: [httpError(503), stream()] }
});

const conversation = [message("system", text("Be brief.")), user("Hi"), message("assistant", text("Hello")), user()];

/** Behavior every Responses host is expected to have an answer for. */
const common = (provider: string): Scenarios => ({
  ...both("text", [answer()], { record: undefined }, { usage: detailedUsage }),
  ...both("reasoning item", [reasoning, answer()]),
  ...both("parallel tool calls", [reasoning, fn(1), fn(2)], { input: { tools } }),
  ...both("refusal", [refusal]),
  ...both("incomplete max tokens", [answer()], {}, incomplete("max_output_tokens")),
  ...both("incomplete content filter", [answer()], {}, incomplete("content_filter")),
  ...both("failed response", [], {}, { status: "failed", error: { code: "server_error", message: "boom" } }),
  ...both("incomplete with tool call", [fn()], {}, incomplete("max_output_tokens")),
  ...both("failed with tool call", [fn()], {}, { status: "failed" }),
  ...both("malformed tool arguments", [fn(1, { arguments: "{oops" })], {}),
  ...both("tool call without call_id", [fn(1, { call_id: undefined })], {}),
  ...both("hosted item", [search, answer()]),
  "output_text fallback": { ...outcome, replies: [reply([], { output_text: "Fallback." })] },
  "response without id or usage": { ...outcome, replies: [json({ status: "completed", output: [answer()] })] },
  "truncated stream": streamed(events([answer()]).slice(0, -1)),
  "truncated stream with tool call": streamed(events([fn()]).slice(0, -1)),
  "truncated stream after hosted item": streamed(events([search]).slice(0, -1)),
  "stream error event": streamed([{ type: "error", code: "server_error", message: "boom" }]),
  "stream error event with tool call": streamed([...itemEvents(fn(), 0), { type: "error", message: "boom" }]),
  "stream invalid json": streamed(["{oops"]),
  "stream done marker": streamed([...events([answer()]), "[DONE]"]),
  ...httpScenarios(),

  "conversation": send({ messages: conversation }),
  "combined options (stream)": sendStream({ messages: conversation, tools, toolChoice: { type: "tool", toolName: "lookup" },
    structuredOutput: structured, maxTokens: 64, temperature: 0.5, topP: 0.9,
    ...(provider === "vertex" ? { providerOptions: { parallel_tool_calls: false } }
      : { reasoning: { effort: "low" }, providerOptions: { user: "u1", text: { verbosity: "low" } } }) }),
  ...sendBoth("tool history", { messages: toolHistory, tools }),
  "tool history envelope": send({ messages: toolHistory, toolResultFormat: "envelope" }),
  "tool choice required": send({ tools, toolChoice: "required" }),
  "tool choice none": send({ tools, toolChoice: "none" }),
  "tool choice named": send({ tools, toolChoice: { type: "tool", toolName: "lookup" } }),
  "structured output": send({ structuredOutput: structured }),
  "prompted structured output": send({ structuredOutput: { schema: citySchema, mode: "prompted" } }),
  "image input": send({ messages: [message("user", text("Look"), image)] }),
  "file input": send({ messages: [message("user", { type: "file", data: "file_1", mediaType: "application/pdf" })] }),
  "audio input": send({ messages: [message("user", { type: "audio", data: "AQI=", mediaType: "audio/wav" })] }),
  "max tokens": send({ maxTokens: 64 }),
  "sampling": send({ temperature: 0.5, topP: 0.9 }),
  "seed and stop sequences": send({ seed: 7, stopSequences: ["END"] }),
  "reasoning effort": send({ reasoning: { effort: "low" } }),
  "reasoning thoughts": send({ reasoning: { effort: "low", includeThoughts: true } }),
  "reasoning budget": send({ reasoning: { budgetTokens: 100 } }),
  ...sendBoth("continues from response id", {
    messages: [user(), message("assistant", call("call_1"), data(provider, { responseId: "resp_0" })), message("tool", result("call_1"))]
  }),
  "replays reasoning provider data": send({
    messages: [user("Hi"), message("assistant", data(provider, reasoning), text("Hello")), user()]
  }),
  "foreign provider data": send({ messages: [user("Hi"), message("assistant", data("anthropic", { type: "thinking", thinking: "x" }), text("Hello")), user()] }),
  "foreign hosted tool": send({ tools: { other: hostedTool({ name: "other", provider: "anthropic", type: "web_search" }) } }),
  "function named shell": send({
    messages: [user(), message("assistant", call("call_1", "shell")), message("tool", result("call_1", "shell"))],
    tools: { shell: lookup("shell") }
  })
});

const stateful = (provider: string): Scenarios => ({
  "store false": send({ providerOptions: { store: false } }),
  ...sendBoth("store false ignores response id", {
    messages: [user(), message("assistant", call("call_1"), data(provider, { responseId: "resp_0" })), message("tool", result("call_1"))],
    providerOptions: { store: false }
  }),
  "passthrough options": send({ providerOptions: { user: "u1", parallel_tool_calls: false, include: ["file_search_call.results"] } }),
  "raw text and tool choice options": send({ tools, providerOptions: { text: { verbosity: "low" }, tool_choice: "auto" } }),
  "merges raw reasoning": send({ reasoning: { effort: "low" }, providerOptions: { reasoning: { summary: "detailed" } } })
});

const captures = (stateless: boolean): Record<string, Capture> => {
  const first = [reasoning, fn()];
  const second = { id: "resp_2" };
  const make = (mode: Capture["mode"], providerOptions?: Record<string, unknown>): Capture => ({
    mode, input: providerOptions ? { providerOptions } : {},
    replies: mode === "stream" ? [stream(first), stream([answer()], second)] : [reply(first), reply([answer()], second)]
  });
  return {
    "generated turn": make("generate"),
    "streamed turn": make("stream"),
    ...(stateless ? {
      "generated stateless turn": make("generate", { store: false }),
      "streamed stateless turn": make("stream", { store: false })
    } : {})
  };
};
/** Replays each history in the mode that produced it, or in both modes. */
const replayIn = (modes?: Capture["mode"][]) => (history: ModelMessage[], spec: Capture): Scenarios => Object.fromEntries(
  replayPoints(history).flatMap(([point, messages]) => (modes ?? [spec.mode]).map(mode => [
    `${point}, ${mode}`,
    send({ ...spec.input, messages, tools }, mode === "stream" ? { mode, replies: [stream()] } : {})
  ])));
const replay = replayIn();

const shellOutput = { stdout: "a.txt", stderr: "", outcome: { type: "exit" as const, exitCode: 0 } };
const patchOutput = { status: "completed" as const, output: "created" };
const shellInput = (metadata: boolean): JsonValue => ({ ...(metadata ? { command: "ls" } : {}), action: shell.action, maxOutputLength: 100 });
const harnessHistory = (metadata: boolean): ModelMessage[] => [
  user(),
  message("assistant",
    call("call_sh", "shell", shellInput(metadata), metadata ? { responsesToolType: "shell" } : undefined),
    call("call_ap", "apply_patch", { operation: patch.operation }, metadata ? { responsesToolType: "apply_patch" } : undefined),
    call("call_sh2", "shell", shellInput(metadata), metadata ? { responsesToolType: "shell" } : undefined)),
  message("tool", result("call_sh", "shell", shellOutput), result("call_ap", "apply_patch", patchOutput), failed("call_sh2", "shell"))
];
const mcp = { server_label: "docs", server_url: "https://mcp.example.com/mcp", require_approval: "always" as const };
const approval = { approval_request_id: "mcpr_1", approve: true };

const keyed = (fetch: Fetch) => ({ apiKey: "synthetic", fetch });

const openAIHarness: ToolSet = {
  shell: openAIShellTool({ execute: () => shellOutput }),
  apply_patch: openAIApplyPatchTool({ applyOperation: () => patchOutput })
};
const screenshot = { type: "computer_screenshot" as const, image_url: "data:image/png;base64,AQI=" };
const computerInput: JsonValue = { actions: computer.actions, call_id: "call_cu" };
const computerTools: ToolSet = { computer: openAIComputerTool({ execute: () => screenshot }) };
const programTools: ToolSet = { ptc: openAIProgrammaticToolCallingTool(), lookup: openAIProgrammaticTool(lookup()) };
const program = { type: "program", id: "prog_1", call_id: "call_prog", code: "text('hi')" };
const programOutput = { type: "program_output", id: "prog_out_1", call_id: "call_prog", result: "hi", status: "completed" };
const multiAgent = [
  { ...answer("Draft.", "msg_a"), agent: { agent_name: "/root/worker" }, phase: "final_answer" },
  { ...answer("Final.", "msg_b"), agent: { agent_name: "/root" }, phase: "final_answer" }
];
const generatedImage = { type: "image_generation_call", id: "ig_1", status: "completed", result: "AQI=", revised_prompt: "A sun" };
const imageTools: ToolSet = { image_generation: openAIImageGenerationTool({ output_format: "webp" }) };

const openai: Route = {
  name: "openai-responses",
  modelId: "gpt-5.6-luna",
  create: (fetch, overrides) => createOpenAI({ ...keyed(fetch), ...overrides }),
  captures: captures(true),
  replay,
  scenarios: {
    ...common("openai"),
    ...stateful("openai"),
    "explicit api mode on chat-default model": send({ providerOptions: { apiMode: "responses" } }, { modelId: "gpt-4o-mini" }),
    "headers and betas": send({ providerOptions: { headers: { "x-trace": "1", authorization: "ignored", "openai-beta": "a=v1" }, betas: ["b=v1"] } }),
    "reasoning mode and context": send({ reasoning: { effort: "low", mode: "pro", context: "all_turns" } }),
    "hosted tools": send({ tools: {
      web_search: openAIWebSearchTool({ search_context_size: "small" }),
      file_search: openAIFileSearchTool({ vector_store_ids: ["vs_1"] }),
      code_interpreter: openAICodeInterpreterTool({ container: { type: "auto" } }),
      tool_search: openAIToolSearchTool(),
      docs: openAIRemoteMcpTool(mcp),
      computer: openAIComputerUseTool({ environment: "browser" }),
      shell: openAIHostedShellTool({ environment: { type: "container_auto" } })
    } }),
    "unsupported hosted tool": send({ tools: { tool_search: openAIToolSearchTool() } }, { modelId: "gpt-4o-mini" }),
    "mcp approval": send({ messages: [message("user", openAIMcpApprovalResponse(approval))] }),
    "cache breakpoint and image detail": send({ messages: [message("user", text("Long prefix"), openAIPromptCacheBreakpoint({ ttl: "12h" }),
      { type: "image", image: "AQI=", mediaType: "image/png", providerMetadata: { openaiDetail: "low" } })] }),
    ...both("shell and apply patch", [shell, patch], { input: { tools: openAIHarness } }),
    "shell and apply patch results": send({ messages: harnessHistory(true), tools: openAIHarness }),
    "shell call without local tool": { ...outcome, replies: [reply([shell, answer()])] },
    "inconsistent tool metadata": send({ messages: [user(), message("assistant", call("call_1")),
      message("tool", result("call_1", "lookup", {}, { responsesToolType: "shell" }))] }),
    ...both("computer call", [computer], { input: { tools: computerTools } }),
    "computer result": send({ tools: computerTools, messages: [user(),
      message("assistant", call("call_cu", "computer", computerInput, { responsesToolType: "computer", computerCallInput: JSON.stringify(computerInput) })),
      message("tool", result("call_cu", "computer", screenshot))] }),
    "programmatic continuation": { input: { tools: programTools }, replies: [reply([program, programOutput]), reply([answer()], { id: "resp_2" })] },
    "programmatic stateless continuation": { input: { tools: programTools, providerOptions: { store: false } },
      replies: [reply([program, programOutput]), reply([answer()], { id: "resp_2" })] },
    "programmatic call (stream)": { mode: "stream", input: { tools: programTools },
      replies: [reply([program, fn(1, { caller: { type: "program", caller_id: "call_prog" } })])] },
    "programmatic request limit": { input: { tools: programTools, maxProviderRequests: 1 }, replies: [reply([program, programOutput])] },
    ...both("multi-agent", multiAgent, { input: { providerOptions: { multi_agent: { enabled: true } } } }),
    "hosted image": { input: { tools: imageTools }, replies: [reply([generatedImage])] },
    "hosted image (stream)": streamed([
      { type: "response.image_generation_call.partial_image", item_id: "ig_1", output_index: 0, partial_image_index: 0, partial_image_b64: "AQI=" },
      ...events([generatedImage])
    ], { tools: imageTools }),
    "astra audio and video": send({ messages: [message("user",
      { type: "audio", data: "AQI=", mediaType: "audio/wav" }, { type: "file", data: "file_v", mediaType: "video/mp4" })],
      tools: { video: hostedTool({ name: "video_read", provider: "openai", type: "video_read", config: { execution: "server" } }) } },
      { modelId: "gpt-6.3-astra" }),
    "astra video without tool": send({ messages: [message("user", { type: "file", data: "file_v", mediaType: "video/mp4" })] },
      { modelId: "gpt-6.3-astra" }),
    "grounded": grounded("gpt-5.6-luna")
  }
};

const xai: Route = {
  name: "xai-responses",
  modelId: "grok-4.6",
  create: (fetch, overrides) => createXAI({ ...keyed(fetch), ...overrides }),
  captures: captures(true),
  replay,
  scenarios: {
    ...common("xai"),
    ...stateful("xai"),
    "conversation id and headers": send({ providerOptions: { conversationId: "conv_1", headers: { "x-call": "2" } } },
      { provider: { headers: { "x-default": "1", authorization: "ignored" } } }),
    "hosted tools": send({ tools: {
      web_search: xAIWebSearchTool({ allowed_domains: ["example.com"] }),
      x_search: xAIXSearchTool({ allowed_x_handles: ["example"] }),
      code_execution: xAICodeExecutionTool(),
      file_search: xAIFileSearchTool({ vector_store_ids: ["vs_1"] })
    } }),
    "openai hosted tool": send({ tools: { web_search: openAIWebSearchTool() } }),
    "openai provider data": send({ messages: [user(), message("assistant", call("call_1"), data("openai", { responseId: "resp_0" })), message("tool", result("call_1"))], tools }),
    "unsupported tool search": send({ tools: { tool_search: hostedTool({ name: "tool_search", provider: "xai", type: "tool_search" }) } }),
    "xai file part": send({ messages: [message("user", xAIFilePart("file_1", "application/pdf", "a.pdf"))] }),
    "unsupported effort": send({ reasoning: { effort: "minimal" } }),
    "us region": send({}, { provider: { region: "us" } }),
    "grounded": grounded("grok-4.6")
  }
};

const chatUsage = { prompt_tokens: 20, completion_tokens: 9, total_tokens: 29,
  prompt_tokens_details: { cached_tokens: 4 }, completion_tokens_details: { reasoning_tokens: 3 } };
const chatCall = { id: "call_1", type: "function", function: { name: "lookup", arguments: '{"city":"Madrid"}' } };
const chat = (content: Wire = { content: "Sunny." }, finish_reason = "stop"): Reply =>
  json({ id: "chat_1", choices: [{ index: 0, message: { role: "assistant", ...content }, finish_reason }], usage: chatUsage });
const chunk = (delta: Wire, finish_reason: string | null = null) => ({ id: "chat_1", choices: [{ index: 0, delta, finish_reason }] });
const chatStream = (...frames: Wire[]) => sse(...frames, { id: "chat_1", choices: [], usage: chatUsage }, "[DONE]");
const chatText = () => chatStream(chunk({ role: "assistant", content: "Sun" }), chunk({ content: "ny." }), chunk({}, "stop"));
const chatTool = () => chatStream(
  chunk({ tool_calls: [{ index: 0, ...chatCall, function: { name: "lookup", arguments: '{"city":' } }] }),
  chunk({ tool_calls: [{ index: 0, function: { arguments: '"Madrid"}' } }] }), chunk({}, "tool_calls"));
const sendChat = (input: Input, rest: Partial<Scenario> = {}) => send(input, { replies: [chat()], ...rest });

const xaiChat: Route = {
  name: "xai-chat",
  modelId: "grok-4.3",
  defaults: { apiMode: "chat" },
  create: (fetch, overrides) => createXAI({ ...keyed(fetch), ...overrides }),
  captures: {
    "generated turn": { mode: "generate", replies: [chat({ content: null, tool_calls: [chatCall] }, "tool_calls"), chat()] }
  },
  replay: history => Object.fromEntries(
    replayPoints(history).map(([point, messages]) => [point, sendChat({ messages, tools })])),
  scenarios: {
    "text": { replies: [chat()] },
    "text (stream)": { mode: "stream", replies: [chatText()] },
    "tool call": { ...outcome, input: { tools }, replies: [chat({ content: null, tool_calls: [chatCall] }, "tool_calls")] },
    "tool call (stream)": { ...outcome, mode: "stream", input: { tools }, replies: [chatTool()] },
    "length": { ...outcome, replies: [chat({ content: "Su" }, "length")] },
    "truncated stream": streamed([chunk({ content: "Su" })]),
    "http 400": { ...outcome, replies: [httpError(400)] },
    "http 503 (stream)": { ...outcome, mode: "stream", replies: [httpError(503)] },
    "retries http 503": { ...outcome, input: { maxRetries: 1 }, replies: [httpError(503), chat()] },
    "conversation": sendChat({ messages: [message("system", text("Be brief.")), user("Hi"), message("assistant", text("Hello")), user()] }),
    "tool history": sendChat({ messages: toolHistory, tools, toolChoice: { type: "tool", toolName: "lookup" } }),
    "structured output": sendChat({ structuredOutput: structured }),
    "media input": sendChat({ messages: [message("user", text("Look"), image, xAIFilePart("file_1"))] }),
    "sampling": sendChat({ temperature: 0.5, topP: 0.9, seed: 7, stopSequences: ["END"], maxTokens: 64 }),
    "reasoning": sendChat({ reasoning: { effort: "low" }, maxTokens: 64 }),
    "conversation id": sendChat({ providerOptions: { conversationId: "conv_1", user: "u1" } }),
    "hosted tool": sendChat({ tools: { web_search: xAIWebSearchTool() } })
  }
};

const vertex: Route = {
  name: "vertex-responses",
  modelId: "xai/grok-4.6",
  create: (fetch, overrides) => createVertex({ projectId: "project", accessToken: "synthetic", location: "global", fetch, ...overrides }),
  model: (provider, modelId) => provider.responsesModel(modelId),
  captures: captures(false),
  replay,
  scenarios: {
    ...common("vertex"),
    "unprefixed model id": send({}, { modelId: "grok-4.6" }),
    "allowed options": send({ tools, providerOptions: { store: false, parallel_tool_calls: false, top_p: 0.5 } }),
    "rejected option": send({ providerOptions: { user: "u1" } }),
    "openai tool metadata": send({ tools: { shell: openAIShellTool({ execute: () => shellOutput }) } }),
    "hosted tool output": send({ messages: [message("tool", result("call_1", "shell", {}, { responsesToolType: "shell" }))] }),
    "drops gemini thoughts": send({ messages: [user("Hi"),
      message("assistant", data("vertex", { type: "reasoning_summary", reasoningContent: "x" }), text("Hello")), user()] })
  }
};

const azureHarness: ToolSet = {
  shell: azureOpenAIShellTool({ execute: () => shellOutput }),
  apply_patch: azureOpenAIApplyPatchTool({ applyOperation: () => patchOutput })
};
const azure: Route = {
  name: "azure-responses",
  modelId: "gpt-5.4",
  defaults: { apiMode: "responses" },
  create: (fetch, overrides) => createAzureOpenAI({ ...keyed(fetch), endpoint: "https://example.openai.azure.com", ...overrides }),
  // The unprefixed histories were stored before Azure adopted the shared transport.
  captures: { ...captures(true), ...Object.fromEntries(Object.entries(captures(true)).map(([name, spec]) => [`shared ${name}`, spec])) },
  replay: replayIn(["generate", "stream"]),
  scenarios: {
    ...common("azure-openai"),
    ...stateful("azure-openai"),
    "http 400 content filter": { ...outcome, input: { maxRetries: 2 }, replies: [httpError(400, { error: { code: "content_filter", message: "filtered" } })] },
    "token provider": send({}, { provider: { apiKey: undefined, tokenProvider: async () => "synthetic-token" } }),
    "dated api version": send({}, { provider: { apiVersion: "2025-04-01-preview" } }),
    "astra selects responses": send({ providerOptions: { apiMode: undefined } }, { modelId: "gpt-6-astra" }),
    "astra rejects sampling": send({ temperature: 0.5 }, { modelId: "gpt-6-astra" }),
    "mapped deployment": send({ providerOptions: { apiMode: undefined } },
      { modelId: "production", provider: { deployments: { production: { model: "gpt-6-astra" } } } }),
    "per-call base model": send({ providerOptions: { apiMode: undefined, baseModel: "gpt-6-astra" } }, { modelId: "gpt-5.4" }),
    "legacy reasoning and token options": send({ providerOptions: { reasoning_effort: "low", max_completion_tokens: 10 } }),
    "hosted tools": send({ providerOptions: { apiMode: undefined }, tools: {
      web_search: azureOpenAIWebSearchTool({ search_context_size: "small" }),
      file_search: azureOpenAIFileSearchTool({ vector_store_ids: ["vs_1"] }),
      code_interpreter: azureOpenAICodeInterpreterTool({ container: { type: "auto" } }),
      tool_search: azureOpenAIToolSearchTool(),
      docs: azureOpenAIRemoteMcpTool(mcp),
      computer: azureOpenAIComputerUseTool({ environment: "browser" })
    } }),
    "openai hosted tool": send({ tools: { web_search: openAIWebSearchTool() } }),
    "unsupported hosted tool": send({ tools: { tool_search: azureOpenAIToolSearchTool() } }, { modelId: "gpt-4o-mini" }),
    "mcp approval": send({ messages: [message("user", azureOpenAIMcpApprovalResponse(approval))] }),
    ...both("shell and apply patch", [shell, patch], { input: { tools: azureHarness } }),
    "shell and apply patch results": send({ messages: harnessHistory(false), tools: azureHarness }),
    "shell and apply patch results with metadata": send({ messages: harnessHistory(true), tools: azureHarness }),
    ...both("computer call", [computer], { input: { tools: { computer: azureOpenAIComputerUseTool({ environment: "browser" }) } } }),
    "grounded": grounded("gpt-5.4")
  }
};

export const responsesRoutes = [openai, xai, xaiChat, vertex, azure];
