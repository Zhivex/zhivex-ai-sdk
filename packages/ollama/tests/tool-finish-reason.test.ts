import { expect, it } from "vitest";
import type { StreamEvent } from "@zhivex-ai/core";
import { createOllama } from "../src/index.js";

const messages = [{ role: "user" as const, parts: [{ type: "text" as const, text: "hello" }] }];
const message = { content: "", tool_calls: [{ function: { name: "lookup", arguments: {} } }] };
const model = (response: Response) => createOllama({ fetch: (async () => response) as unknown as typeof fetch })("llama3.2");

it.each([["stop", "tool-calls"], ["length", "length"]])("maps %s with a tool call to %s", async (done_reason, expected) => {
  const result = await model(Response.json({ message, done: true, done_reason })).generate({ messages });
  expect(result).toMatchObject({ finishReason: expected, providerFinishReason: done_reason });

  const chunks = [{ message, done: false }, { message: { content: "" }, done: true, done_reason }];
  const body = chunks.map(chunk => `${JSON.stringify(chunk)}\n`).join("");
  const events: StreamEvent[] = [];
  for await (const event of await model(new Response(body)).stream!({ messages })) events.push(event);
  expect(events.at(-1)).toMatchObject({ type: "finish", finishReason: expected, providerFinishReason: done_reason });
});
