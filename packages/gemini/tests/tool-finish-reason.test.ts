import { expect, it } from "vitest";
import type { StreamEvent } from "@zhivex-ai/core";
import { createGemini } from "../src/index.js";

const messages = [{ role: "user" as const, parts: [{ type: "text" as const, text: "hello" }] }];
const parts = [{ functionCall: { name: "lookup", args: {} } }];
const model = (response: Response) => createGemini({ apiKey: "test", fetch: (async () => response) as unknown as typeof fetch })("gemini-3.7-flash");

it.each([["STOP", "tool-calls"], ["MAX_TOKENS", "length"]])("maps %s with a function call to %s", async (finishReason, expected) => {
  const result = await model(Response.json({ candidates: [{ content: { parts }, finishReason }] })).generate({ messages });
  expect(result).toMatchObject({ finishReason: expected, providerFinishReason: finishReason });

  const chunks = [{ candidates: [{ content: { parts } }] }, { candidates: [{ content: { parts: [] }, finishReason }] }];
  const body = chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join("");
  const events: StreamEvent[] = [];
  for await (const event of await model(new Response(body)).stream!({ messages })) events.push(event);
  expect(events.at(-1)).toMatchObject({ type: "finish", finishReason: expected, providerFinishReason: finishReason });
});
