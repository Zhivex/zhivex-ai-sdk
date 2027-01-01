import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  createInMemoryGenerateCache, createRedactionPolicy, Output, stepCountIs, tool,
  type GenerateResult, type LanguageModel, type ModelCapabilities, type ModelGenerateInput, type ModelMessage,
  type ProviderAdapter, type StreamEvent
} from "@zhivex-ai/core";
import { createMockLanguageModel } from "../../core/src/testing.js";
import { createGateway, GatewayError, type GatewayProviderId, type GatewayRequest } from "../src/index.js";

const primary = { provider: "openai", modelId: "fixture" } as const;
const fallback = { provider: "anthropic", modelId: "backup" } as const;
const base: GatewayRequest = { primary, messages: [{ role: "user", content: "hello" }] };
const schema = z.object({ ok: z.boolean() });

type Reply = string | { tool: string };

/** Replies in order and repeats the last one. */
const fixture = (replies: Reply[] = ["done"], capabilities: Partial<ModelCapabilities> = {}, chunks = 1) => {
  const calls: ModelGenerateInput[] = [];
  const next = (input: ModelGenerateInput) => {
    calls.push(input);
    return replies[Math.min(calls.length, replies.length) - 1]!;
  };
  const toolCall = (name: string) => ({ id: `call-${calls.length}`, name, input: {} });
  const model: LanguageModel = {
    provider: "fixture",
    modelId: "fixture",
    capabilities: {
      ...createMockLanguageModel().capabilities,
      streaming: true, tools: true, toolChoice: true, structuredOutput: true, jsonMode: true,
      sampling: { topP: true }, ...capabilities
    },
    generate: vi.fn(async (input: ModelGenerateInput): Promise<GenerateResult> => {
      const reply = next(input);
      return typeof reply === "string"
        ? { text: reply, messages: [{ role: "assistant", parts: [{ type: "text", text: reply }] }], finishReason: "stop" }
        : { messages: [{ role: "assistant", parts: [{ type: "tool-call", toolCall: toolCall(reply.tool) }] }], finishReason: "tool-calls" };
    }),
    stream: vi.fn(async (input: ModelGenerateInput) => {
      const reply = next(input);
      const events: StreamEvent[] = typeof reply === "string"
        ? [...Array.from({ length: chunks }, (): StreamEvent => ({ type: "text-delta", textDelta: reply })), { type: "finish", finishReason: "stop" }]
        : [{ type: "tool-call", toolCall: toolCall(reply.tool) }, { type: "finish", finishReason: "tool-calls" }];
      return (async function* () { yield* events; })();
    })
  };
  const adapter: ProviderAdapter = { name: "fixture", languageModel: () => model };
  return { model, adapter, calls };
};

const lookup = (execute = vi.fn(() => "found"), requiresApproval = false) => ({
  execute,
  tools: { lookup: tool({ name: "lookup", schema: z.object({}), requiresApproval, execute }) }
});
const sent = (input: ModelGenerateInput | undefined) => JSON.stringify(input?.messages);
const redaction = { rules: [{ pattern: "secret", replacement: "[hidden]" }] };

const surfaces = [
  ["generate", (gateway: ReturnType<typeof createGateway>, request: GatewayRequest) => gateway.generate(request)],
  ["streamText", async (gateway: ReturnType<typeof createGateway>, request: GatewayRequest) => gateway.streamText(request).collect()]
] as const;

describe.each(surfaces)("%s generation options", (_name, run) => {
  it("forwards topP", async () => {
    const { adapter, calls } = fixture();
    await run(createGateway({ adapters: { openai: adapter } }), { ...base, topP: 0.5 });
    expect(calls[0]!.topP).toBe(0.5);
  });

  it("applies redaction to input and output", async () => {
    const { adapter, calls } = fixture(["a secret"]);
    const result = await run(createGateway({ adapters: { openai: adapter } }), {
      ...base, messages: [{ role: "user", content: "my secret" }], redaction: createRedactionPolicy(redaction)
    });
    expect(sent(calls[0])).toContain("my [hidden]");
    expect(result.text).toBe("a [hidden]");
  });

  it("consults toolApprovalPolicy and reports pending approvals", async () => {
    const denied = lookup(undefined, true);
    const gateway = createGateway({ adapters: { openai: fixture([{ tool: "lookup" }, "done"]).adapter } });
    const deny = vi.fn(() => false);
    await run(gateway, { ...base, tools: denied.tools, maxSteps: 2, toolApprovalPolicy: deny });
    expect(deny).toHaveBeenCalledTimes(1);
    expect(denied.execute).not.toHaveBeenCalled();

    const pending = createGateway({ adapters: { openai: fixture([{ tool: "lookup" }]).adapter } });
    const result = await run(pending, {
      ...base, tools: denied.tools, toolApprovalPolicy: () => ({ approved: false, approvalRequired: true })
    });
    expect(result.approvalRequests).toHaveLength(1);
  });

  it("stops with stopWhen and applies prepareStep overrides", async () => {
    const { adapter, calls } = fixture([{ tool: "lookup" }]);
    const { tools, execute } = lookup();
    const result = await run(createGateway({ adapters: { openai: adapter } }), {
      ...base, tools, stopWhen: stepCountIs(2), prepareStep: ({ step }) => ({ system: `step ${step}` })
    });
    expect(result.steps).toHaveLength(2);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(sent(calls[1])).toContain("step 2");
  });

  it("rejects a prepareStep model override", async () => {
    const routed = fixture(), outside = fixture();
    const gateway = createGateway({ adapters: { openai: routed.adapter } });
    for (const model of [outside.model, "other/model"]) {
      await expect(run(gateway, { ...base, prepareStep: () => ({ model }) })).rejects.toThrow("prepareStep cannot replace");
    }
    expect(routed.calls).toHaveLength(0);
    expect(outside.calls).toHaveLength(0);
    expect((await run(gateway, { ...base, prepareStep: ({ model }) => ({ model }) })).text).toBe("done");
  });

  it("routes step-local tools to a capable fallback", async () => {
    const plain = fixture(["plain"], { tools: false, toolChoice: false });
    const capable = fixture(["capable"]);
    const gateway = createGateway({ adapters: { openai: plain.adapter, anthropic: capable.adapter } });
    const result = await run(gateway, { ...base, fallbacks: [fallback], prepareStep: () => ({ tools: lookup().tools }) });
    expect(result.providerUsed).toBe("anthropic");
    expect(plain.calls).toHaveLength(0);
  });

  it("applies tool history routing to history imported by prepareStep", async () => {
    const history: ModelMessage[] = [
      { role: "user", parts: [{ type: "text", text: "earlier" }] },
      { role: "assistant", parts: [{ type: "tool-call", toolCall: { id: "old", name: "lookup", input: {} } }] },
      { role: "tool", parts: [{ type: "tool-result", toolResult: { toolCallId: "old", toolName: "lookup", output: "ok", isError: false } }] }
    ];
    const plain = fixture(["plain"], { toolHistory: undefined });
    const capable = fixture(["capable"], { toolHistory: "json" });
    const gateway = createGateway({ adapters: { openai: plain.adapter, anthropic: capable.adapter } });
    const result = await run(gateway, { ...base, fallbacks: [fallback], prepareStep: () => ({ messages: history }) });
    expect(result.providerUsed).toBe("anthropic");
    expect(plain.calls).toHaveLength(0);
    expect(capable.calls[0]!.toolResultFormat).toBe("envelope");

    const loop = fixture([{ tool: "lookup" }, "done"], { toolHistory: undefined });
    const direct = createGateway({ adapters: { openai: loop.adapter } });
    const kept = await run(direct, {
      ...base, tools: lookup().tools, maxSteps: 2, prepareStep: ({ messages }) => ({ messages: [...messages] })
    });
    expect(kept.text).toBe("done");
  });

  it("returns parsed output and resolves auto mode per destination", async () => {
    const none = fixture(["{}"], { structuredOutput: false, jsonMode: false });
    const prompted = fixture(['{"ok":true}'], { structuredOutput: false });
    const gateway = createGateway({ adapters: { openai: none.adapter, anthropic: prompted.adapter } });
    for (const prepareStep of [undefined, () => undefined]) {
      const result = await run(gateway, { ...base, fallbacks: [fallback], output: Output.object({ schema }), prepareStep });
      expect(result.output).toEqual({ ok: true });
      expect(result.attempts[0]).toMatchObject({ provider: "openai", reasonCode: "operation-skip" });
      expect(prompted.calls.at(-1)!.structuredOutput).toBeUndefined();
      expect(sent(prompted.calls.at(-1))).toContain("ok");
    }
    await expect(run(gateway, { ...base, fallbacks: [fallback], output: Output.object({ schema, mode: "native" }) }))
      .rejects.toThrow("native structured output");

    const native = fixture(['{"ok":false}']);
    const direct = createGateway({ adapters: { openai: native.adapter } });
    expect((await run(direct, { ...base, output: Output.object({ schema }) })).output).toEqual({ ok: false });
    expect(native.calls[0]!.structuredOutput?.mode).toBe("native");
    expect((await run(direct, { ...base, output: Output.text() })).output).toBe('{"ok":false}');
  });
});

describe("streamBuffer", () => {
  const long = () => fixture(["x"], {}, 10).adapter;

  it("keeps the default and applies config with per-field request overrides", async () => {
    const adapters = { openai: long() };
    const plain = createGateway({ adapters });
    await expect(plain.streamText({ ...base, streamBuffer: { maxHistory: 5 } }).collect()).rejects.toThrow("limit of 5");

    const gateway = createGateway({ adapters, streamBuffer: { maxHistory: 5, replayOverflow: "drop-oldest" } });
    expect((await gateway.streamText(base).collect()).text).toBe("x".repeat(10));
    expect((await gateway.streamText({ ...base, streamBuffer: { maxHistory: 3 } }).collect()).text).toBe("x".repeat(10));
    await expect(gateway.streamText({ ...base, streamBuffer: { replayOverflow: "error" } }).collect()).rejects.toThrow("limit of 5");
  });

  it("carries more than 4,096 events with drop-oldest", async () => {
    const gateway = createGateway({ adapters: { openai: fixture(["x"], {}, 4200).adapter }, streamBuffer: { replayOverflow: "drop-oldest" } });
    const stream = gateway.streamText(base);
    let received = 0;
    for await (const _chunk of stream.textStream) received++;
    expect(received).toBe(4200);
    expect((await stream.collect()).text).toHaveLength(4200);
  });

  it("applies to object and agent streams", async () => {
    const object = createGateway({ adapters: { openai: fixture(['{"ok":true}']).adapter }, streamBuffer: { maxHistory: 1 } });
    await expect(object.streamObject({ ...base, schema }).collect()).rejects.toThrow("limit");
    expect((await object.streamObject({ ...base, schema, streamBuffer: { replayOverflow: "drop-oldest" } }).collect()).object).toEqual({ ok: true });

    const { model, adapter } = fixture(["x"], {}, 10);
    const gateway = createGateway({ adapters: { openai: adapter }, streamBuffer: { maxHistory: 5, replayOverflow: "drop-oldest" } });
    const status = async (extra: object) => {
      try { return (await gateway.streamAgent({ primary, prompt: "hi", ...extra }).collect()).status; }
      catch { return "failed"; }
    };
    expect(await status({})).toBe("completed");
    expect(await status({ streamBuffer: { replayOverflow: "error" } })).toBe("failed");
    const agent = { model, streamBuffer: { replayOverflow: "error" as const } };
    expect(await status({ agent })).toBe("failed");
    expect(await status({ agent, streamBuffer: { replayOverflow: "drop-oldest" } })).toBe("completed");
  });
});

describe("object and agent requests", () => {
  it("forwards shared options and rejects output", async () => {
    const { adapter, calls } = fixture(['{"ok":true}']);
    const gateway = createGateway({ adapters: { openai: adapter } });
    const prepareStep = vi.fn(() => undefined);
    await gateway.generateObject({ ...base, schema, topP: 0.4, prepareStep, redaction });
    await gateway.streamObject({ ...base, schema, topP: 0.3 }).collect();
    expect(calls.map(call => call.topP)).toEqual([0.4, 0.3]);
    expect(prepareStep).toHaveBeenCalledTimes(1);

    const invalid = { ...base, schema, output: Output.text() };
    await expect(gateway.generateObject(invalid)).rejects.toBeInstanceOf(GatewayError);
    expect(() => gateway.streamObject(invalid)).toThrow(GatewayError);
    await expect(gateway.runAgent({ primary, prompt: "hi", ...{ output: Output.text() } })).rejects.toThrow("outputSchema");
  });

  it("forwards shared options to agents and guards prepareStep", async () => {
    const { adapter, calls } = fixture([{ tool: "lookup" }]);
    const gateway = createGateway({ adapters: { openai: adapter } });
    const { tools } = lookup();
    const result = await gateway.runAgent({
      primary, prompt: "my secret", tools, topP: 0.2, redaction, stopWhen: stepCountIs(2),
      prepareStep: ({ step }) => ({ system: `step ${step}` })
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.topP).toBe(0.2);
    expect(sent(calls[0])).toContain("my [hidden]");
    expect(sent(calls[1])).toContain("step 2");
    expect(result.steps).toHaveLength(2);

    const plainAgent = fixture(["plain"], { toolHistory: undefined });
    const imported = await createGateway({ adapters: { openai: plainAgent.adapter } }).runAgent({
      primary, prompt: "hi", prepareStep: () => ({ messages: [
        { role: "assistant", parts: [{ type: "tool-call", toolCall: { id: "old", name: "lookup", input: {} } }] },
        { role: "tool", parts: [{ type: "tool-result", toolResult: { toolCallId: "old", toolName: "lookup", output: "ok", isError: false } }] }
      ] })
    }).then(run => run.status, () => "failed");
    expect(imported).toBe("failed");
    expect(plainAgent.calls).toHaveLength(0);

    const outside = fixture();
    const blocked = await gateway.runAgent({ primary, prompt: "hi", prepareStep: () => ({ model: outside.model }) })
      .then(run => run.status, () => "failed");
    expect(blocked).toBe("failed");
    expect(outside.calls).toHaveLength(0);
  });
});

describe("cache exclusions", () => {
  const cached = () => {
    const { model, adapter, calls } = fixture();
    const gateway = createGateway({ adapters: { openai: adapter }, cache: { store: createInMemoryGenerateCache(), scope: "app" } });
    return { model, gateway, calls };
  };
  const request = { ...base, cacheScope: "tenant" };

  it.each<[string, Partial<GatewayRequest>]>([
    ["redaction", { redaction }],
    ["toolApprovalPolicy", { toolApprovalPolicy: () => true }],
    ["stopWhen", { stopWhen: stepCountIs(1) }],
    ["prepareStep", { prepareStep: () => undefined }]
  ])("bypasses the cache with %s", async (_name, extra) => {
    const { gateway, calls } = cached();
    await gateway.generate(request);
    await gateway.flushControls();
    for (let i = 0; i < 2; i++) {
      const result = await gateway.generate({ ...request, ...extra });
      await gateway.flushControls();
      expect(result.attempts[0]!.cacheHit).toBeUndefined();
    }
    expect(calls).toHaveLength(3);
  });

  it("still caches plain requests, disabled redaction and distinct topP values", async () => {
    const { gateway, calls } = cached();
    for (const extra of [{}, { redaction: false as const }, { topP: 0.1 }, { topP: 0.1 }, { topP: 0.2 }]) {
      await gateway.generate({ ...request, ...extra });
      await gateway.flushControls();
    }
    expect(calls.map(call => call.topP)).toEqual([undefined, 0.1, 0.2]);
  });

  it("bypasses the cache for agent redaction, including inherited policies", async () => {
    const { model, gateway, calls } = cached();
    const agentRequest = { primary, prompt: "hi", cacheScope: "tenant" };
    await gateway.runAgent(agentRequest);
    await gateway.flushControls();
    expect((await gateway.runAgent(agentRequest)).attempts[0]!.cacheHit).toBe(true);
    for (const extra of [{ redaction }, { agent: { id: "a", model, redaction } }]) {
      for (let i = 0; i < 2; i++) {
        await gateway.runAgent({ ...agentRequest, ...extra });
        await gateway.flushControls();
      }
    }
    expect(calls).toHaveLength(5);
  });
});

describe("custom provider IDs", () => {
  const custom = { provider: "acme-llm", modelId: "m1" } as const;

  it("routes to registered adapters and deployments", async () => {
    const { adapter } = fixture();
    const gateway = createGateway<GatewayProviderId | "acme-llm" | "acme.eu">({
      adapters: { "acme-llm": adapter },
      deployments: { eu: { provider: "acme.eu", adapter } },
      providerCostsPer1kTokens: { "acme-llm": 0.01, "acme.eu": 0.01 },
      attemptTimeoutsMs: { "acme-llm": 1000 }
    });
    expect((await gateway.generate({ ...base, primary: custom, maxCostPer1kTokens: 1 })).providerUsed).toBe("acme-llm");
    expect((await gateway.streamText({ ...base, primary: custom }).collect()).attempts[0]!.provider).toBe("acme-llm");
    expect((await gateway.runAgent({ primary: custom, prompt: "hi" })).providerUsed).toBe("acme-llm");
    const deployed = await gateway.generate({ ...base, primary: { provider: "acme.eu", modelId: "m1", deploymentId: "eu" } });
    expect(deployed.providerUsed).toBe("acme.eu");
  });

  it("rejects unregistered and unsafe IDs", async () => {
    const { adapter } = fixture();
    const gateway = createGateway<string>({ adapters: { openai: adapter, constructor: adapter, "bad id": adapter } });
    for (const provider of ["unregistered", "toString", "__proto__", "constructor", "bad id", ""]) {
      await expect(gateway.generate({ ...base, primary: { provider, modelId: "m1" } })).rejects.toThrow("unsupported provider");
      await expect(gateway.generate({ ...base, fallbacks: [{ provider, modelId: "m1" }] })).rejects.toThrow("unsupported provider");
    }
  });
});
