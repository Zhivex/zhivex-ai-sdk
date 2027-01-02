import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  createAgent, generateObject, generateText, ProviderHTTPError, runAgent, streamText, tool, ValidationError, ZhivexAIError,
  type LanguageModel, type ModelGenerateInput, type ModelMessage, type StreamEvent
} from "../../packages/core/src/index.js";
import { integrationProviderStatuses } from "../../packages/core/tests/integration-registry.js";
import {
  contractCapabilities, contractChecks, contractRouteNames, contractRoutes, contractSuiteTitle,
  type ContractCapability, type ContractRouteName
} from "./adapter-contract/manifest.js";
import { usage, type Turn } from "./adapter-contract/protocols.js";
import { createContractModel, createTransport, type Reply } from "./adapter-contract/transport.js";

const prompt = "contract-prompt-marker";
const messages: ModelMessage[] = [{ role: "user", parts: [{ type: "text", text: prompt }] }];
const hello: Turn = { kind: "text", chunks: ["hello ", "contract"] };
const call: Turn = { kind: "tool", id: "call_1", name: "lookup", input: { city: "Madrid" } };
const tools = () => ({
  lookup: tool({
    name: "lookup", description: "Looks up a city.", schema: z.object({ city: z.string() }),
    execute: ({ city }) => ({ city, forecast: "contract-forecast" })
  })
});
const failure = (status: number, headers?: Record<string, string>): Reply => ({ kind: "error", status, headers });

const setup = (name: ContractRouteName, ...replies: Reply[]) => {
  const transport = createTransport(replies);
  return { ...transport, model: createContractModel(name, transport.fetch) };
};

const collect = async (model: LanguageModel, input: Partial<ModelGenerateInput> = {}) => {
  const events: StreamEvent[] = [];
  for await (const event of await model.stream!({ messages, ...input })) events.push(event);
  return events;
};

/** Adapters report stream failures by throwing or with an `error` event. */
const streamOutcome = async (model: LanguageModel, input: Partial<ModelGenerateInput> = {}) => {
  const events: StreamEvent[] = [];
  try {
    for await (const event of await model.stream!({ messages, ...input })) {
      events.push(event);
      if (event.type === "error") return { events, error: event.error as unknown };
    }
  } catch (error) {
    return { events, error };
  }
  return { events, error: undefined };
};

const rejection = (promise: Promise<unknown>) => promise.then(
  () => { throw new Error("Expected the request to fail."); },
  (error: unknown) => error as ProviderHTTPError
);

const within = <T>(promise: Promise<T>, ms = 2000) => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([promise, new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Did not settle within ${ms}ms.`)), ms);
  })]).finally(() => clearTimeout(timer));
};

const expectHTTPError = (error: unknown, status: number) => {
  expect(error).toBeInstanceOf(ProviderHTTPError);
  expect((error as ProviderHTTPError).status).toBe(status);
};

type Checks = { [C in ContractCapability]: Record<(typeof contractChecks)[C][number], (name: ContractRouteName) => Promise<void>> };

const checks: Checks = {
  generateText: {
    "maps a text request and response": async name => {
      const { model, requests } = setup(name, hello);
      expect(model.modelId).toBe(contractRoutes[name].modelId);
      const result = await model.generate({ messages });
      expect(requests).toHaveLength(1);
      expect(requests[0]!.stream).toBe(false);
      expect(requests[0]!.raw).toContain(prompt);
      expect(result.text).toBe("hello contract");
      expect(result.finishReason).toBe("stop");
      expect(result.usage).toMatchObject(usage);
    }
  },
  streamText: {
    "streams text deltas and a final finish event": async name => {
      const { model, requests } = setup(name, hello);
      expect(model.capabilities.streaming).toBe(true);
      const events = await collect(model);
      expect(requests).toHaveLength(1);
      expect(requests[0]!.stream).toBe(true);
      expect(requests[0]!.raw).toContain(prompt);
      const deltas = events.flatMap(event => event.type === "text-delta" && event.textDelta ? [event.textDelta] : []);
      expect(deltas).toEqual(["hello ", "contract"]);
      expect(events.at(-1)).toMatchObject({ type: "finish", finishReason: "stop", usage });
    }
  },
  tools: {
    "decodes a tool call": async name => {
      const { model, requests } = setup(name, call);
      expect(model.capabilities.tools).toBe(true);
      const result = await model.generate({ messages, tools: tools() });
      expect(requests[0]!.raw).toContain("lookup");
      expect(requests[0]!.raw).toContain("city");
      const calls = (result.messages ?? (result.message ? [result.message] : [])).flatMap(message => message.parts).flatMap(part => part.type === "tool-call" ? [part.toolCall] : []);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ name: "lookup", input: { city: "Madrid" } });
      expect(calls[0]!.id).toBeTruthy();
      expect(result.finishReason).toBe("tool-calls");
    },
    "decodes a streamed tool call": async name => {
      const { model } = setup(name, call);
      const events = await collect(model, { tools: tools() });
      const calls = events.flatMap(event => event.type === "tool-call" ? [event.toolCall] : []);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ name: "lookup", input: { city: "Madrid" } });
      expect(calls[0]!.id).toBeTruthy();
      expect(events.at(-1)).toMatchObject({ type: "finish", finishReason: "tool-calls" });
    },
    "runs a multi-step tool loop": async name => {
      const { model, requests } = setup(name, call, hello);
      const result = await generateText({ model, prompt, tools: tools(), maxSteps: 2 });
      expect(result.toolResults).toHaveLength(1);
      expect(result.toolResults[0]).toMatchObject({ toolName: "lookup", isError: false });
      expect(result.text).toBe("hello contract");
      expect(requests).toHaveLength(2);
      expect(requests[1]!.raw).toContain("contract-forecast");
    }
  },
  agent_tool_loop: {
    "runs a tool loop through the agent runtime": async name => {
      const { model, requests } = setup(name, call, hello);
      const result = await runAgent(createAgent({ model, tools: tools(), maxSteps: 2 }), { prompt });
      expect(result.status).toBe("completed");
      expect(result.toolResults).toHaveLength(1);
      expect(result.outputText).toBe("hello contract");
      expect(requests[1]!.raw).toContain("contract-forecast");
    }
  },
  retryAfter: {
    "exposes Retry-After on the error": async name => {
      const { model } = setup(name, failure(429, { "retry-after": "7" }), failure(429, { "retry-after": "7" }));
      const error = await rejection(model.generate({ messages, maxRetries: 0 }));
      expectHTTPError(error, 429);
      expect(error.retryAfterMs).toBe(7000);
      const streamed = await streamOutcome(model, { maxRetries: 0 });
      expectHTTPError(streamed.error, 429);
      expect((streamed.error as ProviderHTTPError).retryAfterMs).toBe(7000);
    },
    "waits for Retry-After before retrying": async name => {
      const { model, requests } = setup(name, failure(429, { "retry-after": "0.1" }), hello);
      const result = await model.generate({ messages, maxRetries: 1, retryBackoffMs: 0 });
      expect(result.text).toBe("hello contract");
      expect(requests).toHaveLength(2);
      // Timers may fire marginally early.
      expect(requests[1]!.at - requests[0]!.at).toBeGreaterThanOrEqual(90);
    }
  },
  abort: {
    "cancels an in-flight request": async name => {
      const { model, requests, received } = setup(name, { kind: "hang" });
      const controller = new AbortController();
      const outcome = rejection(model.generate({ messages, abortSignal: controller.signal, maxRetries: 2 }));
      await within(received);
      controller.abort();
      await within(outcome);
      expect(requests).toHaveLength(1);
      expect(requests[0]!.aborted).toBe(true);
    },
    "cancels an in-flight stream": async name => {
      const { model, requests, received } = setup(name, { kind: "hang" });
      const controller = new AbortController();
      const outcome = streamOutcome(model, { abortSignal: controller.signal, maxRetries: 2 });
      await within(received);
      controller.abort();
      expect((await within(outcome)).error).toBeDefined();
      expect(requests).toHaveLength(1);
      expect(requests[0]!.aborted).toBe(true);
    },
    "cancels an open stream": async name => {
      const { model, requests } = setup(name, { kind: "stall", turn: hello });
      const controller = new AbortController();
      const outcome = (async () => {
        for await (const event of await model.stream!({ messages, abortSignal: controller.signal })) {
          if (event.type === "text-delta") controller.abort();
          if (event.type === "finish") return event.finishReason;
        }
        return undefined;
      })().catch(() => "aborted");
      expect(await within(outcome)).not.toBe("stop");
      expect(requests[0]!.aborted).toBe(true);
    },
    "does not send after an earlier abort": async name => {
      const { model, requests } = setup(name, hello);
      await within(rejection(model.generate({ messages, abortSignal: AbortSignal.abort() })));
      expect(requests.every(request => request.aborted)).toBe(true);
    }
  },
  errors: {
    "maps a client error without retrying": async name => {
      const { model, requests } = setup(name, failure(400), hello);
      const error = await rejection(model.generate({ messages, maxRetries: 2, retryBackoffMs: 0 }));
      expect(error).toBeInstanceOf(ZhivexAIError);
      // Bedrock Converse documents ValidationError for AWS ValidationException.
      if (name === "bedrock-converse") expect(error).toBeInstanceOf(ValidationError);
      else expectHTTPError(error, 400);
      expect(requests).toHaveLength(1);
    },
    "maps a server error": async name => {
      const { model, requests } = setup(name, failure(503));
      expectHTTPError(await rejection(model.generate({ messages, maxRetries: 0 })), 503);
      expect(requests).toHaveLength(1);
    },
    "maps a stream error": async name => {
      const { model } = setup(name, failure(503));
      expectHTTPError((await streamOutcome(model, { maxRetries: 0 })).error, 503);
    },
    "retries a server error": async name => {
      const { model, requests } = setup(name, failure(503), hello);
      const result = await model.generate({ messages, maxRetries: 1, retryBackoffMs: 0 });
      expect(result.text).toBe("hello contract");
      expect(requests).toHaveLength(2);
    }
  }
};

beforeAll(() => {
  vi.stubGlobal("fetch", () => { throw new Error("The adapter contract suite must not use the network."); });
});
afterAll(() => vi.unstubAllGlobals());

it("covers every integration route with the same adapter package", () => {
  expect([...contractRouteNames].sort()).toEqual(integrationProviderStatuses.map(status => status.name).sort());
  for (const status of integrationProviderStatuses) {
    expect(contractRoutes[status.name as ContractRouteName].packageName).toBe(status.packageName);
  }
});

for (const name of contractRouteNames) {
  for (const capability of contractCapabilities) {
    describe(contractSuiteTitle(name, capability), () => {
      for (const check of contractChecks[capability]) {
        it(check, () => (checks[capability] as Record<string, (name: ContractRouteName) => Promise<void>>)[check]!(name), 10_000);
      }
    });
  }
}

it("builds MiniMax live smoke requests that the adapter accepts", async () => {
  const { textRequestOptions, reasoningProbe } = await import("../../packages/core/tests/integration-text-profile.js");
  const object: Turn = { kind: "text", chunks: ['{"city":"Buenos Aires"}'] };
  const transport = createTransport([hello, hello, hello, call, hello, object]);
  vi.stubEnv("MINIMAX_API_KEY", "synthetic");
  vi.stubEnv("MINIMAX_INTEGRATION_MODEL", undefined);
  vi.stubEnv("ZHIVEX_INTEGRATION_PROVIDER", "minimax");
  vi.stubGlobal("fetch", transport.fetch);
  vi.resetModules();
  try {
    const { integrationLanguageProviders } = await import("../../packages/core/tests/integration-registry.js");
    const provider = integrationLanguageProviders[0]!;
    const model = provider.createModel();
    const copy = { model, prompt, ...textRequestOptions(provider) };
    await generateText(copy);
    await streamText(copy).collect();
    const { expected: _expected, ...reasoning } = reasoningProbe(provider);
    await generateText({ model, ...reasoning });
    await generateText({
      model, prompt, tools: tools(), maxSteps: 2, maxTokens: provider.toolMaxTokens,
      reasoning: provider.toolReasoning, toolChoice: provider.toolChoiceForTool?.("lookup")
    });
    const structured = await generateObject({
      model, prompt, schema: z.object({ city: z.string() }), mode: provider.supports.structuredOutputMode
    });
    expect(structured.objectMode).toBe("prompted");
    expect(provider.omitTemperature).toBe(true);
    expect(transport.requests).toHaveLength(6);
    for (const { body } of transport.requests.slice(0, 5)) {
      expect(body).toMatchObject({ model: "MiniMax-M4", reasoning_effort: "low", max_completion_tokens: 1024 });
      expect(body).not.toHaveProperty("temperature");
      expect(body).not.toHaveProperty("tool_choice");
    }
  } finally {
    vi.unstubAllEnvs();
  }
});
