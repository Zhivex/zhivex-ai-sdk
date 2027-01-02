import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createGemini } from "@zhivex-ai/gemini";
import { createRedactionPolicy, generateText, streamText, toUIMessage, tool, type ModelMessage } from "@zhivex-ai/sdk";
import { createVertex } from "../../vertex/src/index.js";
import { getReasoning, getReasoningText } from "../src/experimental.js";

const prompt: ModelMessage[] = [{ role: "user", parts: [{ type: "text", text: "again" }] }];
const reasoning = { includeThoughts: true };
const policy = createRedactionPolicy({ rules: [{ pattern: /secret/g, replacement: "***" }] });

const setup = (provider: string, ...steps: unknown[][]) => {
  const bodies: any[] = [];
  const fetch = (async (url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    const parts = steps[Math.min(bodies.length, steps.length) - 1];
    const payload = { candidates: [{ content: { role: "model", parts }, finishReason: "STOP" }] };
    return String(url).includes("streamGenerateContent")
      ? new Response(`data: ${JSON.stringify(payload)}\n\n`, { headers: { "content-type": "text/event-stream" } })
      : Response.json(payload);
  }) as unknown as typeof globalThis.fetch;
  const client = provider === "vertex"
    ? createVertex({ accessToken: "test", projectId: "p", location: "global", fetch })
    : createGemini({ apiKey: "test", fetch });
  return { model: client("gemini-3.7-flash"), bodies };
};

const thought = { text: "secret plan", thought: true };
const answer = [thought, { text: "done" }];

describe.each(["gemini", "vertex"])("%s thoughts through the SDK", (provider) => {
  it("exposes requested thoughts to the reasoning reader only", async () => {
    const { model, bodies } = setup(provider, [thought, { functionCall: { id: "c1", name: "look", args: {} } }], answer);
    const tools = { look: tool({ name: "look", schema: z.object({}), execute: () => "ok" }) };
    const result = await generateText({ model, prompt: "hi", tools, maxSteps: 3, reasoning });
    expect(result.text).toBe("done");
    expect(getReasoning(result.messages.at(-1)!)).toMatchObject([{ provider, kind: "summary", text: "secret plan" }]);
    expect(JSON.stringify(bodies[1])).not.toContain("secret");
    expect(JSON.stringify(toUIMessage(result.messages.at(-1)!, "m", { projection: "public" }))).not.toContain("secret");
  });

  it.each(["hide", "redact"] as const)("applies redaction.reasoning %s and replays the result", async (mode) => {
    const { model, bodies } = setup(provider, answer);
    const redaction = { policy, reasoning: mode };
    const result = await generateText({ model, prompt: "hi", reasoning, redaction });
    const stream = streamText({ model, prompt: "hi", reasoning, redaction });
    const events = [];
    for await (const event of stream.eventStream) events.push(event);
    const streamed = await stream.collect();
    expect(JSON.stringify([result, events, streamed])).not.toContain("secret");
    expect(getReasoningText(streamed.messages)).toBe(mode === "hide" ? "" : "*** plan");
    await generateText({ model, messages: [...result.messages, ...prompt] });
    expect(bodies[2].contents[1]).toEqual({ role: "model", parts: [{ text: "done" }] });
  });

  it("replays history after a thought-only turn was hidden", async () => {
    const { model, bodies } = setup(provider, [thought], answer);
    const result = await generateText({ model, prompt: "hi", reasoning, redaction: { reasoning: "hide" } });
    await generateText({ model, messages: [...result.messages, ...prompt] });
    expect(bodies[1].contents.map((content: any) => content.role)).toEqual(["user", "user"]);
  });
});
