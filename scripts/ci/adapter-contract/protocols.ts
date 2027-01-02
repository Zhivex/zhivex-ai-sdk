import { crc32 } from "node:zlib";

/** One assistant turn, independent of the wire protocol. */
export type Turn =
  | { kind: "text"; chunks: string[] }
  | { kind: "tool"; id: string; name: string; input: Record<string, unknown> };

export const usage = { inputTokens: 7, outputTokens: 5 };

export interface WireResponse {
  status: number;
  headers: Record<string, string>;
  /** Encoded body. Streams carry one entry per event. */
  frames: Uint8Array[];
  stream: boolean;
}

const encoder = new TextEncoder();
const bytes = (value: string) => encoder.encode(value);
const text = (turn: Extract<Turn, { kind: "text" }>) => turn.chunks.join("");
const json = (body: unknown, status = 200, headers: Record<string, string> = {}): WireResponse => ({
  status, headers: { "content-type": "application/json", ...headers }, frames: [bytes(JSON.stringify(body))], stream: false
});
const stream = (frames: Uint8Array[], contentType = "text/event-stream"): WireResponse =>
  ({ status: 200, headers: { "content-type": contentType }, frames, stream: true });
const sse = (events: unknown[]) =>
  stream(events.map(event => bytes(`data: ${typeof event === "string" ? event : JSON.stringify(event)}\n\n`)));
const split = (value: string) => [value.slice(0, 5), value.slice(5)];

interface Protocol {
  reply(turn: Turn): unknown;
  stream(turn: Turn): WireResponse;
  error?(status: number, headers: Record<string, string>): WireResponse;
}

const chatUsage = { prompt_tokens: usage.inputTokens, completion_tokens: usage.outputTokens, total_tokens: usage.inputTokens + usage.outputTokens };
const chat: Protocol = {
  reply: turn => ({
    id: "chatcmpl_1", object: "chat.completion", usage: chatUsage,
    choices: [turn.kind === "text"
      ? { index: 0, finish_reason: "stop", message: { role: "assistant", content: text(turn) } }
      : { index: 0, finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: [
          { id: turn.id, type: "function", function: { name: turn.name, arguments: JSON.stringify(turn.input) } }
        ] } }]
  }),
  stream: turn => {
    const chunk = (delta: unknown, finish: string | null = null) =>
      ({ id: "chatcmpl_1", object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: finish }] });
    const body = turn.kind === "text"
      ? [...turn.chunks.map(content => chunk({ role: "assistant", content })), chunk({}, "stop")]
      : [
          ...split(JSON.stringify(turn.input)).map((args, index) => chunk({ tool_calls: [index === 0
            ? { index: 0, id: turn.id, type: "function", function: { name: turn.name, arguments: args } }
            : { index: 0, function: { arguments: args } }] })),
          chunk({}, "tool_calls")
        ];
    return sse([...body, { id: "chatcmpl_1", choices: [], usage: chatUsage }, "[DONE]"]);
  }
};

const responsesUsage = { input_tokens: usage.inputTokens, output_tokens: usage.outputTokens, total_tokens: usage.inputTokens + usage.outputTokens };
const responsesItem = (turn: Turn) => turn.kind === "text"
  ? { type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text: text(turn), annotations: [] }] }
  : { type: "function_call", id: "fc_1", call_id: turn.id, name: turn.name, arguments: JSON.stringify(turn.input), status: "completed" };
const responsesBody = (turn: Turn) => ({ id: "resp_1", object: "response", status: "completed", output: [responsesItem(turn)], usage: responsesUsage });
const responses: Protocol = {
  reply: responsesBody,
  stream: turn => {
    const item = responsesItem(turn);
    const at = { item_id: item.id, output_index: 0 };
    const body = turn.kind === "text"
      ? [
          { type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } },
          ...turn.chunks.map(delta => ({ type: "response.output_text.delta", ...at, content_index: 0, delta })),
          { type: "response.output_text.done", ...at, content_index: 0, text: text(turn) }
        ]
      : [
          { type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", arguments: "" } },
          ...split(JSON.stringify(turn.input)).map(delta => ({ type: "response.function_call_arguments.delta", ...at, delta })),
          { type: "response.function_call_arguments.done", ...at, arguments: JSON.stringify(turn.input) }
        ];
    return sse([
      { type: "response.created", response: { id: "resp_1", status: "in_progress", output: [] } },
      ...body,
      { type: "response.output_item.done", output_index: 0, item },
      { type: "response.completed", response: responsesBody(turn) }
    ]);
  }
};

const messages: Protocol = {
  reply: turn => ({
    id: "msg_1", type: "message", role: "assistant",
    content: [turn.kind === "text" ? { type: "text", text: text(turn) } : { type: "tool_use", id: turn.id, name: turn.name, input: turn.input }],
    stop_reason: turn.kind === "text" ? "end_turn" : "tool_use",
    usage: { input_tokens: usage.inputTokens, output_tokens: usage.outputTokens }
  }),
  stream: turn => stream([
    { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", content: [], usage: { input_tokens: usage.inputTokens, output_tokens: 0 } } },
    { type: "content_block_start", index: 0, content_block: turn.kind === "text"
      ? { type: "text", text: "" } : { type: "tool_use", id: turn.id, name: turn.name, input: {} } },
    ...(turn.kind === "text"
      ? turn.chunks.map(value => ({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: value } }))
      : split(JSON.stringify(turn.input)).map(value => ({ type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: value } }))),
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: turn.kind === "text" ? "end_turn" : "tool_use" }, usage: { output_tokens: usage.outputTokens } },
    { type: "message_stop" }
  ].map(event => bytes(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)))
};

const geminiUsage = { promptTokenCount: usage.inputTokens, candidatesTokenCount: usage.outputTokens, totalTokenCount: usage.inputTokens + usage.outputTokens };
const geminiCall = (turn: Extract<Turn, { kind: "tool" }>) => ({ functionCall: { id: turn.id, name: turn.name, args: turn.input } });
const gemini: Protocol = {
  reply: turn => ({
    candidates: [{ index: 0, finishReason: "STOP", content: { role: "model", parts: [turn.kind === "text" ? { text: text(turn) } : geminiCall(turn)] } }],
    usageMetadata: geminiUsage
  }),
  stream: turn => {
    if (turn.kind === "tool") return sse([gemini.reply(turn)]);
    return sse(turn.chunks.map((value, index) => index < turn.chunks.length - 1
      ? { candidates: [{ index: 0, content: { role: "model", parts: [{ text: value }] } }] }
      : { candidates: [{ index: 0, finishReason: "STOP", content: { role: "model", parts: [{ text: value }] } }], usageMetadata: geminiUsage }));
  }
};

const ollamaEnd = { done: true, done_reason: "stop", prompt_eval_count: usage.inputTokens, eval_count: usage.outputTokens };
const ollama: Protocol = {
  reply: turn => ({
    message: turn.kind === "text"
      ? { role: "assistant", content: text(turn) }
      : { role: "assistant", content: "", tool_calls: [{ function: { name: turn.name, arguments: turn.input } }] },
    ...ollamaEnd
  }),
  stream: turn => stream((turn.kind === "text"
    ? [...turn.chunks.map(content => ({ message: { role: "assistant", content }, done: false })), { message: { role: "assistant", content: "" }, ...ollamaEnd }]
    : [ollama.reply(turn)]).map(event => bytes(`${JSON.stringify(event)}\n`)), "application/x-ndjson")
};

/** AWS event-stream framing: prelude, string headers, JSON payload and CRC32 checksums. */
const awsEvent = (type: string, payload: unknown): Uint8Array => {
  const headers = Buffer.concat(Object.entries({ ":message-type": "event", ":event-type": type, ":content-type": "application/json" }).map(([name, value]) => {
    const length = Buffer.alloc(3);
    length[0] = 7;
    length.writeUInt16BE(value.length, 1);
    return Buffer.concat([Buffer.from([name.length]), Buffer.from(name), length, Buffer.from(value)]);
  }));
  const body = Buffer.from(JSON.stringify(payload));
  const frame = Buffer.alloc(16 + headers.length + body.length);
  frame.writeUInt32BE(frame.length, 0);
  frame.writeUInt32BE(headers.length, 4);
  frame.writeUInt32BE(crc32(frame.subarray(0, 8)), 8);
  headers.copy(frame, 12);
  body.copy(frame, 12 + headers.length);
  frame.writeUInt32BE(crc32(frame.subarray(0, frame.length - 4)), frame.length - 4);
  return frame;
};
const converseUsage = { ...usage, totalTokens: usage.inputTokens + usage.outputTokens };
const converse: Protocol = {
  reply: turn => ({
    output: { message: { role: "assistant", content: [turn.kind === "text"
      ? { text: text(turn) } : { toolUse: { toolUseId: turn.id, name: turn.name, input: turn.input } }] } },
    stopReason: turn.kind === "text" ? "end_turn" : "tool_use", usage: converseUsage, metrics: { latencyMs: 1 }
  }),
  stream: turn => stream([
    awsEvent("messageStart", { role: "assistant" }),
    ...(turn.kind === "text"
      ? turn.chunks.map(value => awsEvent("contentBlockDelta", { contentBlockIndex: 0, delta: { text: value } }))
      : [
          awsEvent("contentBlockStart", { contentBlockIndex: 0, start: { toolUse: { toolUseId: turn.id, name: turn.name } } }),
          ...split(JSON.stringify(turn.input)).map(input => awsEvent("contentBlockDelta", { contentBlockIndex: 0, delta: { toolUse: { input } } }))
        ]),
    awsEvent("contentBlockStop", { contentBlockIndex: 0 }),
    awsEvent("messageStop", { stopReason: turn.kind === "text" ? "end_turn" : "tool_use" }),
    awsEvent("metadata", { usage: converseUsage, metrics: { latencyMs: 1 } })
  ], "application/vnd.amazon.eventstream"),
  error: (status, headers) => json({ message: "synthetic failure" }, status, {
    ...headers,
    "x-amzn-errortype": status === 429 ? "ThrottlingException" : status >= 500 ? "ServiceUnavailableException" : "ValidationException"
  })
};

const protocolFor = (url: string): Protocol => {
  const path = new URL(url).pathname;
  if (path.endsWith("/chat/completions")) return chat;
  if (path.endsWith("/responses")) return responses;
  if (path.endsWith("/messages")) return messages;
  if (/enerateContent$/.test(path)) return gemini;
  if (path.endsWith("/api/chat")) return ollama;
  if (/\/converse(-stream)?$/.test(path)) return converse;
  throw new Error(`No contract fixture for ${path}.`);
};

export const isStreamRequest = (url: string, body: Record<string, unknown>) =>
  body.stream === true || /streamGenerateContent|\/converse-stream$/.test(url);

export const encodeTurn = (url: string, streaming: boolean, turn: Turn): WireResponse => {
  const protocol = protocolFor(url);
  return streaming ? protocol.stream(turn) : json(protocol.reply(turn));
};

export const encodeError = (url: string, status: number, headers: Record<string, string> = {}): WireResponse =>
  protocolFor(url).error?.(status, headers) ??
  json({ error: { message: "synthetic failure", type: "synthetic_error", code: status } }, status, headers);
