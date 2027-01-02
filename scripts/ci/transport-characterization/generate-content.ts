import { hostedTool, type ModelMessage } from "../../../packages/core/src/index.js";
import {
  createGemini, googleCodeExecutionTool, googleMapsTool, googleSearchTool, googleUrlContextTool
} from "../../../packages/gemini/src/index.js";
import { createVertex } from "../../../packages/vertex/src/index.js";
import {
  call, citySchema, data, httpError, image, json, message, replayPoints, result, sse, structured, text, toolHistory, tools, user,
  type Capture, type Input, type Route, type Scenario, type Wire
} from "./harness.js";

type Scenarios = Record<string, Scenario>;

const usageMetadata = { promptTokenCount: 20, candidatesTokenCount: 9, totalTokenCount: 29 };
const detailedUsage = { promptTokenCount: 20, cachedContentTokenCount: 4, candidatesTokenCount: 9, thoughtsTokenCount: 3, totalTokenCount: 32 };
const candidate = (parts: Wire[], extra: Wire = {}) => ({ index: 0, content: { role: "model", parts }, ...extra });
const body = (parts: Wire[], extra: Wire = { finishReason: "STOP" }) => ({ candidates: [candidate(parts, extra)], usageMetadata });
const reply = (parts: Wire[] = [{ text: "Sunny." }], extra?: Wire) => json(body(parts, extra));
const stream = (parts: Wire[] = [{ text: "Sunny." }], extra?: Wire) => sse(body(parts, extra));
const fn = (id?: string, extra: Wire = {}) => ({ functionCall: { ...(id ? { id } : {}), name: "lookup", args: { city: "Madrid" } }, ...extra });
const signed = fn("call_1", { thoughtSignature: "sig-call" });
const thought = { text: "Thinking.", thought: true };
const groundingMetadata = {
  webSearchQueries: ["madrid weather", "madrid weather", "madrid forecast"],
  groundingChunks: [{ web: { uri: "https://example.com/weather", title: "Weather" } }],
  groundingSupports: [{ segment: { startIndex: 0, endIndex: 5, text: "Sunny" }, groundingChunkIndices: [0] }]
};
const search = { google_search: googleSearchTool() };
const neon = { modelId: "gemini-4-neon" };
const segment = (parts: Wire[], token = "next-1") =>
  ({ ...body(parts, { finishReason: "CONTINUATION", continuationToken: token }), usageMetadata: detailedUsage });

const send = (input: Input, rest: Partial<Scenario> = {}): Scenario => ({ input, replies: [reply()], record: "requests", ...rest });
// Decoding scenarios skip requests that other scenarios record.
const outcome = { record: "outcome" } as const;
const both = (name: string, response: unknown, rest: Partial<Scenario> = {}): Scenarios => ({
  [name]: { ...outcome, ...rest, replies: [json(response)] },
  [`${name} (stream)`]: { ...outcome, ...rest, mode: "stream", replies: [sse(response)] }
});
const streamed = (frames: unknown[], rest: Partial<Scenario> = {}): Scenario =>
  ({ ...outcome, ...rest, mode: "stream", replies: [sse(...frames)] });
const full = { record: undefined };

const conversation = [message("system", text("Be brief.")), user("Hi"), message("assistant", text("Hello")), user()];
const media = [message("user", text("Look"), image,
  { type: "audio", data: "AQI=", mediaType: "audio/wav" },
  { type: "file", data: "gs://bucket/a.pdf", mediaType: "application/pdf" })];

const scenarios = (provider: string): Scenarios => ({
  "text": { replies: [json({ ...body([{ text: "Sunny." }]), usageMetadata: detailedUsage })] },
  "text (stream)": streamed([{ candidates: [candidate([{ text: "Sun" }])] }, { ...body([{ text: "ny." }]), usageMetadata: detailedUsage }], full),
  "usage after finish (stream)": streamed([{ candidates: [candidate([{ text: "Sunny." }], { finishReason: "STOP" })] }, { usageMetadata }]),
  "snake case usage": { ...outcome, replies: [json({ candidates: [candidate([{ text: "Sunny." }], { finishReason: "STOP" })],
    usage_metadata: { prompt_token_count: 5, candidates_token_count: 2, total_token_count: 7 } })] },
  ...both("signed tool calls", body([signed, fn("call_2")])),
  ...both("tool calls without id", body([{ text: "Checking." }, fn(), fn()])),
  "tool call in earlier chunk (stream)": streamed([{ candidates: [candidate([signed])] }, body([])]),
  ...both("duplicate tool call id", body([fn("call_1")]), { input: { messages: toolHistory } }),
  ...both("invalid tool arguments", body([{ functionCall: { id: "call_1", name: "lookup", args: "Madrid" } }])),
  "content after finish (stream)": streamed([body([{ text: "Sun" }]), body([{ text: "ny." }])]),
  ...both("hidden thoughts", body([thought, { text: "Sunny." }])),
  ...both("requested thoughts", body([thought, { text: "Sunny." }]), { ...full, input: { reasoning: { effort: "low", includeThoughts: true } } }),
  "thoughts via raw config": { replies: [reply([thought, { text: "Sunny." }])],
    input: { providerOptions: { generation_config: { thinking_config: { include_thoughts: true } } } } },
  ...both("image and other parts", body([{ inlineData: { mimeType: "image/png", data: "AQI=" } },
    { executableCode: { language: "PYTHON", code: "print(1)" } }])),
  ...both("max tokens", body([{ text: "Su" }], { finishReason: "MAX_TOKENS" })),
  ...both("max tokens with tool call", body([signed], { finishReason: "MAX_TOKENS" })),
  ...both("safety", body([], { finishReason: "SAFETY" })),
  ...both("malformed function call", body([], { finishReason: "MALFORMED_FUNCTION_CALL" })),
  ...both("blocked prompt", { promptFeedback: { blockReason: "SAFETY" }, usageMetadata }),
  ...both("missing finish reason", body([{ text: "Sunny." }], {})),
  ...both("grounded search", { ...body([{ text: "Sunny." }], { finishReason: "STOP", groundingMetadata }), responseId: "r1" }, { input: { tools: search } }),
  "stream error chunk": streamed([{ error: { code: 500, message: "boom" } }]),
  "stream invalid json": streamed(["{oops"]),
  "stream done marker": streamed([body([{ text: "Sunny." }]), "[DONE]"]),
  "http 400": { ...outcome, replies: [httpError(400)], input: { maxRetries: 2 } },
  "http 429 with retry-after": { ...outcome, replies: [httpError(429, undefined, { "retry-after": "7" })] },
  "http 503 (stream)": { ...outcome, mode: "stream", replies: [httpError(503)] },
  "retries http 503": { ...outcome, input: { maxRetries: 1 }, replies: [httpError(503), reply()] },
  "retries http 503 (stream)": { ...outcome, input: { maxRetries: 1 }, mode: "stream", replies: [httpError(503), stream()] },

  "conversation": send({ messages: conversation, maxTokens: 64 }),
  "media input": send({ messages: media }),
  "tool history": send({ messages: toolHistory, tools, toolChoice: "required" }),
  "signed tool history": send({ tools, messages: [user(),
    message("assistant", call("call_1", "lookup", { city: "Madrid" }, { geminiThoughtSignature: "sig-call" })), message("tool", result("call_1"))] }),
  "tool choice required": send({ tools, toolChoice: "required" }),
  "tool choice none": send({ tools, toolChoice: "none" }),
  "tool choice named": send({ tools, toolChoice: { type: "tool", toolName: "lookup" } }),
  "tool choice hosted": send({ tools: search, toolChoice: { type: "tool", toolName: "google_search" } }),
  "hosted tools": send({ tools: { ...tools, ...search, google_url_context: googleUrlContextTool(), google_code_execution: googleCodeExecutionTool() } }),
  "google maps": send({ tools: { google_maps: googleMapsTool({ latitude: 40.4, longitude: -3.7, enableWidget: true }) }, toolChoice: "none" }),
  "foreign hosted tool": send({ tools: { other: hostedTool({ name: "other", provider: "openai", type: "web_search" }) } }),
  "structured output": send({ structuredOutput: structured }),
  "prompted structured output": send({ structuredOutput: { schema: citySchema, mode: "prompted" } }),
  "reasoning effort": send({ reasoning: { effort: "high" } }),
  "reasoning budget": send({ reasoning: { budgetTokens: 100 } }),
  "budget and sampling on an older model": send({ temperature: 0.5, reasoning: { budgetTokens: 100 } }, { modelId: "gemini-2.5-flash" }),
  "sampling": send({ temperature: 0.5 }),
  "assistant prefill": send({ messages: [user(), message("assistant", text("The answer"))] }),
  "passthrough options": send({ providerOptions: { labels: { team: "a" }, cachedContent: "cachedContents/c1" } }),
  "store option": send({ providerOptions: { store: true } }),
  "drops thought history": send({ messages: [user("Hi"),
    message("assistant", data(provider, { type: "reasoning_summary", reasoningContent: "x" }), text("Hello")),
    message("assistant", data(provider, { type: "reasoning_content", reasoningContent: "y" })), user()] }),
  "foreign provider data": send({ messages: [user("Hi"),
    message("assistant", data("openai", { responseId: "resp_0" }), text("Hello")), user()] }),

  ...both("long decode signed parts", body([{ text: "Checking.", thoughtSignature: "sig-text" }, signed, { text: "" }]), neon),
  "long decode continuation": { ...neon, input: { maxTokens: 100000, reasoning: { effort: "xhigh" } },
    replies: [json(segment([{ text: "Part one. " }])), reply([{ text: "Part two." }])] },
  "long decode continuation (stream)": { ...neon, mode: "stream", input: { maxTokens: 100000 },
    replies: [sse(segment([{ text: "Part one. " }])), stream([{ text: "Part two." }])] },
  "long decode grounded continuation": { ...neon, input: { tools: search },
    replies: [json(segment([{ text: "Part one. " }])), reply([{ text: "Part two." }], { finishReason: "STOP", groundingMetadata })] },
  "long decode grounded continuation (stream)": { ...neon, mode: "stream", input: { tools: search },
    replies: [sse(segment([{ text: "Part one. " }])), stream([{ text: "Part two." }], { finishReason: "STOP", groundingMetadata })] },
  "long decode repeated token": { ...outcome, ...neon, replies: [json(segment([{ text: "a" }])), json(segment([{ text: "b" }]))] },
  "long decode truncated stream": streamed([{ candidates: [candidate([{ text: "a" }])] }], neon),
  "long decode history": send({ tools, messages: [
    message("user", { type: "file", data: "data:application/pdf;base64,AQI=", mediaType: "application/pdf" }),
    message("assistant", { type: "text", text: "Checking.", providerMetadata: { geminiThoughtSignature: "sig-text" } },
      call("call_1"), call("call_2"), data(provider, { type: "generate-content-continuation", continuationToken: "next-1" })),
    message("tool", result("call_1")), message("tool", result("call_2"))] }, neon),
  "long decode invalid output limit": send({ maxTokens: 2000000 }, neon),
  "long decode explicit cache": send({ providerOptions: { cachedContent: "cachedContents/c1" } }, neon),

  "grounded": { input: { maxTokens: 50 }, replies: [reply(undefined, { finishReason: "STOP", groundingMetadata })],
    run: (host, { messages, maxTokens, maxRetries }) => host.groundedLanguageModel("gemini-3.7-flash").generate({ messages, maxTokens, maxRetries }) },
  "context cache": { replies: [json({ name: "cachedContents/c1" })], record: "requests",
    run: host => host.caches.create({ modelId: "gemini-3.7-flash", contents: conversation, tools, ttl: "300s", maxRetries: 0 }) }
});

const captures = (provider: string): Record<string, Capture> => ({
  "generated turn": { mode: "generate", input: { reasoning: { effort: "low", includeThoughts: true } },
    replies: [reply([thought, signed]), reply()] },
  // Only Gemini persists grounding and search usage from a stream.
  ...(provider === "gemini" ? { "grounded turn": { mode: "stream" as const, input: { tools: { ...tools, ...search } },
    replies: [stream([signed], { finishReason: "STOP", groundingMetadata }), stream()] } } : {}),
  "long decode turn": { ...neon, mode: "stream", replies: [sse(segment([{ text: "Checking.", thoughtSignature: "sig-text" }])), stream([signed]), stream()] }
});
// Both modes share one request builder.
const replay = (history: ModelMessage[], spec: Capture): Scenarios => Object.fromEntries(
  replayPoints(history).map(([point, messages]) => [point, send({ messages, tools }, { modelId: spec.modelId })]));

export const generateContentRoutes: Route[] = [
  {
    name: "gemini-generate-content",
    modelId: "gemini-3.7-flash",
    create: (fetch, overrides) => createGemini({ apiKey: "synthetic", fetch, ...overrides }),
    captures: captures("gemini"),
    replay,
    scenarios: {
      ...scenarios("gemini"),
      "invalid store option": send({ providerOptions: { store: "yes" } })
    }
  },
  {
    name: "vertex-generate-content",
    modelId: "gemini-3.7-flash",
    create: (fetch, overrides) => createVertex({ projectId: "project", accessToken: "synthetic", location: "global", fetch, ...overrides }),
    captures: captures("vertex"),
    replay,
    scenarios: {
      ...scenarios("vertex"),
      "api key auth": send({}, { provider: { accessToken: undefined, apiKey: "synthetic" } }),
      "long decode in a multi-region": send({}, { ...neon, provider: { location: "eu" } }),
      "long decode rejects v1": send({ maxTokens: 100000 }, { ...neon, provider: { apiVersion: "v1" } }),
      "count tokens": { replies: [json({ totalTokens: 12 })], record: "requests",
        run: host => host.gemini.countTokens({ modelId: "gemini-3.7-flash", messages: conversation, tools, maxRetries: 0 }) }
    }
  }
];
