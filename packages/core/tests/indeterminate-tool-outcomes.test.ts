import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { A2A_PROTOCOL_VERSION, createRemoteA2aAgent, createRemoteA2aAgentTool, type A2aAgentCard } from "../src/a2a.js";
import {
  createAgent, createHttpTool, createInMemoryAgentRunStore, createMcpToolRegistry, createMcpToolSet, createMockLanguageModel,
  createTextMessage, generateText, IndeterminateToolExecutionError, runAgent, toToolSet, tool, ValidationError,
  type LanguageModel, type McpCallToolResponse, type McpClient, type McpListedTool, type McpToolSetOptions,
  type ToolDefinition, type ToolExecutionContext, type ToolSet
} from "../src/index.js";
import { createMcpHttpClient } from "../src/mcp-http.js";
import { createMcpHttpServer, createMcpServer, type McpServerOptions } from "../src/mcp-server.js";
import { createMcpStdioClient, type McpStdioClient } from "../src/mcp-stdio.js";

const unknownOutcome = { outcome: "unknown", effectsPossible: true, retryable: false };
const never = () => new Promise<never>(() => {});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const hangUntilAborted = (signal: AbortSignal | null | undefined) =>
  new Promise<never>((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));
const context = (abortSignal?: AbortSignal) =>
  ({ toolCall: { id: "call-1", name: "pay", input: {} }, step: 1, model: {}, abortSignal }) as unknown as ToolExecutionContext;

const model = (input: Record<string, string> = {}) => {
  let calls = 0;
  return {
    provider: "fixture", modelId: "fixture", capabilities: { tools: true },
    generate: vi.fn(async () => ++calls === 1
      ? { messages: [{ role: "assistant", parts: [{ type: "tool-call", toolCall: { id: "call-1", name: "pay", input } }] }], finishReason: "tool-calls" }
      : { messages: [createTextMessage("assistant", "done")], text: "done", finishReason: "stop" })
  } as unknown as LanguageModel;
};

const expectIndeterminateRun = async (tools: ToolSet, options: { input?: Record<string, string>; timeoutMs?: number } = {}) => {
  const store = createInMemoryAgentRunStore();
  const provider = model(options.input);
  const agent = createAgent({
    store, model: provider, maxSteps: 2, tools,
    ...(options.timeoutMs ? { toolExecution: { timeoutMs: options.timeoutMs } } : {})
  });
  await expect(runAgent(agent, { runId: "run", prompt: "go" })).rejects.toBeInstanceOf(IndeterminateToolExecutionError);
  expect(provider.generate).toHaveBeenCalledOnce();
  expect(await store.load("run")).toMatchObject({
    status: "failed",
    error: { diagnosticCode: "INDETERMINATE_TOOL_EXECUTION", effectsPossible: true, retryable: false },
    taskOutcome: { status: "needs_reconciliation" }
  });
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(await store.listToolCalls!("run")).toMatchObject([{ status: "running" }]);
};

const expectOrdinaryFailure = async (pending: unknown, expected: object) => {
  const error = await Promise.resolve(pending).catch((failure: unknown) => failure);
  expect(error).toBeInstanceOf(Error);
  expect(error).toMatchObject(expected);
  expect(error).not.toHaveProperty("outcome");
};

const callable = (tools: ToolSet, name = "pay") => tools[name] as ToolDefinition;
const trusted = { trustServerToolAnnotations: true };
const listed: McpListedTool = { name: "pay", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } };
const mcpTools = (callTool: McpClient["callTool"], options: McpToolSetOptions = {}, tool: McpListedTool = listed) =>
  createMcpToolSet({ listTools: async () => [tool], callTool }, { ...trusted, ...options });

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(cleanups.splice(0).map(cleanup => cleanup()));
});

describe("MCP tool outcomes", () => {
  it("propagates an INDETERMINATE client error by default", async () => {
    const cause = Object.assign(new Error("lost"), { code: "INDETERMINATE" });
    const tools = await mcpTools(async () => { throw cause; }, { externalEffects: false });
    await expect(callable(tools).execute({})).rejects.toMatchObject({ ...unknownOutcome, cause });
    await expectIndeterminateRun(tools);
  });

  it("propagates a timeout after the call was handed to a custom client", async () => {
    await expectIndeterminateRun(await mcpTools(never, { callToolTimeoutMs: 10 }));
    const own = await mcpTools(async () => { throw new DOMException("slow", "TimeoutError"); });
    await expect(callable(own).execute({})).rejects.toMatchObject(unknownOutcome);
  });

  it("propagates an outer tool timeout after dispatch", async () => {
    await expectIndeterminateRun(await mcpTools(never), { timeoutMs: 10 });
    const result = await generateText({
      model: model(), prompt: "go", maxSteps: 2, toolExecution: { timeoutMs: 10 },
      tools: { pay: tool({ name: "pay", schema: z.object({}), execute: never }) }
    });
    expect(result.toolResults).toMatchObject([{ isError: true, error: { message: "Tool execution timed out after 10ms." } }]);
  });

  it("treats cancellation after dispatch as unknown and never dispatches an aborted call", async () => {
    const controller = new AbortController();
    const callTool = vi.fn(() => { queueMicrotask(() => controller.abort(new Error("stop"))); return never(); });
    const pay = callable(await mcpTools(callTool));
    await expect(pay.execute({}, context(controller.signal))).rejects.toMatchObject({ ...unknownOutcome, cause: { message: "stop" } });
    await expectOrdinaryFailure(pay.execute({}, context(controller.signal)), { message: "stop" });
    expect(callTool).toHaveBeenCalledOnce();
  });

  it("keeps ordinary client and server errors", async () => {
    await expectOrdinaryFailure(callable(await mcpTools(async () => { throw new Error("nope"); })).execute({}), { message: "nope" });
    const partial: McpCallToolResponse = { isError: true, content: [], structuredContent: { code: "INDETERMINATE" } };
    await expectOrdinaryFailure(callable(await mcpTools(async () => partial)).execute({}), { message: 'MCP tool "pay" returned an error response.' });
  });

  it("declares external effects for all tools or by original name", async () => {
    const client: McpClient = { listTools: async () => [{ name: "pay" }, { name: "read" }], callTool: async () => null };
    const all = await createMcpToolSet(client, { externalEffects: true });
    expect(Object.values(all).map(entry => (entry as ToolDefinition).externalEffects)).toEqual([true, true]);
    const some = toToolSet(await createMcpToolRegistry(client, { externalEffects: ["pay"], toolNamePrefix: "mcp_" }))!;
    expect(callable(some, "mcp_pay").externalEffects).toBe(true);
    expect(callable(some, "mcp_read")).not.toHaveProperty("externalEffects");
    await expect(createMcpToolSet(client, { externalEffects: ["pya"] })).rejects.toThrow('unknown MCP tool "pya"');
    await expect(createMcpToolSet(client, { externalEffects: "pay" as never })).rejects.toBeInstanceOf(ValidationError);
  });

  it("treats an invalid successful output as unknown only with external effects", async () => {
    const schemaTool = { ...listed, outputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } };
    const callTool = async () => ({ content: [], structuredContent: {} });
    await expect(callable(await mcpTools(callTool, {}, schemaTool)).execute({})).rejects.toBeInstanceOf(ValidationError);
    await expect(callable(await mcpTools(callTool, { externalEffects: true }, schemaTool)).execute({}))
      .rejects.toMatchObject({ ...unknownOutcome, cause: expect.any(ValidationError) });
    const declined = await mcpTools(async () => ({ isError: true, content: [] }), { externalEffects: true });
    await expectOrdinaryFailure(callable(declined).execute({}), { message: 'MCP tool "pay" returned an error response.' });
  });
});

describe("MCP transport outcomes", () => {
  const httpClient = (onCall: (init: RequestInit) => Response | Promise<Response>) => {
    const state = { stallAuth: false, calls: 0 };
    const client = createMcpHttpClient({
      url: "https://mcp.test/mcp",
      auth: { getAccessToken: () => state.stallAuth ? never() : Promise.resolve("token") },
      fetch: (async (_url: unknown, init: RequestInit) => {
        const body = JSON.parse(init.body as string);
        const reply = (result: unknown) => json({ jsonrpc: "2.0", id: body.id, result });
        if (body.method === "initialize") return reply({ protocolVersion: "2025-11-25", capabilities: { tools: {} } });
        if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
        if (body.method === "tools/list") return reply({ tools: [listed] });
        state.calls += 1;
        return onCall(init);
      }) as typeof fetch
    });
    cleanups.push(() => client.close());
    return { client, state };
  };

  it("propagates HTTP failures and timeouts after dispatch", async () => {
    const dropped = httpClient(() => { throw new Error("reset"); });
    await expectIndeterminateRun(await createMcpToolSet(dropped.client, trusted));
    expect(dropped.state.calls).toBe(1);

    const slow = httpClient(init => hangUntilAborted(init.signal));
    await expectIndeterminateRun(await createMcpToolSet(slow.client, { ...trusted, callToolTimeoutMs: 10 }));
    await expectIndeterminateRun(await createMcpToolSet(slow.client, trusted), { timeoutMs: 10 });
  });

  it("keeps HTTP failures before dispatch and auth rejections ordinary", async () => {
    const rejected = httpClient(() => new Response(null, { status: 401 }));
    await expectOrdinaryFailure(callable(await createMcpToolSet(rejected.client)).execute({}), { code: "AUTH_EXPIRED" });

    const { client, state } = httpClient(() => never());
    const tools = await createMcpToolSet(client, { ...trusted, callToolTimeoutMs: 10 });
    state.stallAuth = true;
    await expectOrdinaryFailure(callable(tools).execute({}), { message: 'MCP tools/call "pay" timed out after 10ms.' });
    const result = await generateText({ model: model(), prompt: "go", maxSteps: 2, toolExecution: { timeoutMs: 5 }, tools });
    expect(result.toolResults).toMatchObject([{ isError: true, error: { message: "Tool execution timed out after 5ms." } }]);
    expect(state.calls).toBe(0);
  });

  const stdioClient = (mode: string): McpStdioClient => {
    const client = createMcpStdioClient({
      command: process.execPath,
      args: [path.resolve(import.meta.dirname, "fixtures/mcp-stdio-server.mjs")],
      env: { MCP_FIXTURE_MODE: mode },
      timeoutMs: 5_000,
      shutdownGraceMs: 200
    });
    cleanups.push(() => client.close());
    return client;
  };
  const quotes = "get-bcra-fx-quotes";

  it("propagates stdio crashes and timeouts after dispatch", async () => {
    const crashed = callable(await createMcpToolSet(stdioClient("crash-on-call")), quotes);
    await expect(crashed.execute({})).rejects.toMatchObject({ ...unknownOutcome, cause: { code: "INDETERMINATE" } });
    await expectOrdinaryFailure(crashed.execute({}), { code: "PROCESS_EXITED" });

    const slow = callable(await createMcpToolSet(stdioClient("delay-call"), { callToolTimeoutMs: 20 }), quotes);
    await expect(slow.execute({})).rejects.toMatchObject(unknownOutcome);
  });
});

describe("MCP server outcomes", () => {
  const connect = (options: McpServerOptions) => {
    const http = createMcpHttpServer(createMcpServer(options));
    const client = createMcpHttpClient({
      url: "https://mcp.test/mcp",
      fetch: (async (url: string | URL | Request, init?: RequestInit) => http.fetch(new Request(url, init))) as typeof fetch
    });
    cleanups.push(() => { client.close(); return http.close(); });
    return client;
  };
  const payTool = (overrides: Partial<ToolDefinition> = {}) =>
    tool({ name: "pay", schema: z.object({}), execute: () => ({ paid: true }), ...overrides });
  const call = (overrides: Partial<ToolDefinition>, options: McpServerOptions = {}) =>
    connect({ ...options, tools: { pay: payTool(overrides) } }).callTool({ name: "pay", arguments: {} });
  const reported = { isError: true, structuredContent: { code: "INDETERMINATE", ...unknownOutcome } };
  const lost = () => { throw new IndeterminateToolExecutionError("secret detail"); };

  it("reports an unknown outcome and restores it in the client adapter", async () => {
    const result = await call({ execute: lost });
    expect(result).toMatchObject(reported);
    expect(JSON.stringify(result)).not.toContain("secret");

    const tools = await createMcpToolSet(connect({ tools: { pay: payTool({ execute: lost }) } }));
    await expectIndeterminateRun({ pay: { ...callable(tools), requiresApproval: false } });
  });

  it("reports interrupted or unrecordable executions of tools with external effects", async () => {
    const effect = { externalEffects: true };
    expect(await call({ ...effect, execute: never }, { timeoutMs: 20 })).toMatchObject(reported);
    expect(await call({ ...effect, outputGuardrails: [() => { throw new Error("crash"); }] })).toMatchObject(reported);
    expect(await call({ ...effect, execute: () => ({ amount: 1n }) as never })).toMatchObject(reported);
    expect(await call({ ...effect, execute: () => "x".repeat(100) }, { maxResultBytes: 50 })).toMatchObject(reported);

    expect(await call(effect)).toMatchObject({ structuredContent: { paid: true } });
    expect(await call({ ...effect, execute: () => { throw new Error("declined"); } })).toMatchObject({ structuredContent: { code: "TOOL_FAILED" } });
    expect(await call({ ...effect, isEnabled: never }, { timeoutMs: 20 })).toMatchObject({ structuredContent: { code: "TIMEOUT" } });
    expect(await call({ ...effect, outputGuardrails: [() => ({ triggered: true, reason: "no" })] })).toMatchObject({ structuredContent: { code: "GUARDRAIL" } });
    expect(await call({ execute: never }, { timeoutMs: 20 })).toMatchObject({ structuredContent: { code: "TIMEOUT" } });
  });

  it("reports agent runs that need reconciliation", async () => {
    const store = createInMemoryAgentRunStore();
    const agent = createAgent({
      store, maxSteps: 2, tools: { pay: payTool({ execute: lost }) },
      model: createMockLanguageModel({ streamEvents: [[
        { type: "tool-call", toolCall: { id: "call-1", name: "pay", input: {} } },
        { type: "finish", finishReason: "tool-calls" }
      ]] })
    });
    const result = await connect({ agents: { payer: { agent } } }).callTool({ name: "payer", arguments: { prompt: "go" } }) as McpCallToolResponse;
    expect(result).toMatchObject(reported);
    const { runId } = result.structuredContent as { runId: string };
    expect(await store.load(runId)).toMatchObject({ taskOutcome: { status: "needs_reconciliation" } });
  });
});

describe("HTTP tool outcomes", () => {
  const httpTool = (overrides: Partial<Parameters<typeof createHttpTool>[0]> = {}) =>
    createHttpTool({ name: "pay", schema: z.object({}), url: "https://example.com/pay", externalEffects: true, ...overrides }).tool;
  const respond = (handler: (init: RequestInit) => Response | Promise<Response>) => {
    const fetcher = vi.fn(async (_url: unknown, init: RequestInit) => handler(init));
    vi.stubGlobal("fetch", fetcher);
    return fetcher;
  };

  it("reports ambiguous failures after sending as unknown", async () => {
    respond(init => hangUntilAborted(init.signal));
    await expectIndeterminateRun({ pay: httpTool({ timeoutMs: 10 }) });
    respond(() => { throw new TypeError("fetch failed"); });
    await expect(httpTool().execute({})).rejects.toMatchObject(unknownOutcome);
    for (const status of [408, 503]) {
      respond(() => json({}, status));
      await expect(httpTool().execute({})).rejects.toMatchObject(unknownOutcome);
    }
    respond(() => new Response("{", { headers: { "content-type": "application/json" } }));
    await expect(httpTool().execute({})).rejects.toMatchObject(unknownOutcome);
    respond(() => json({ paid: true }));
    await expect(httpTool({ mapResponse: () => { throw new Error("bad"); } }).execute({})).rejects.toMatchObject(unknownOutcome);
    await expect(httpTool().execute({})).resolves.toEqual({ paid: true });
  });

  it("keeps rejections, unsent requests, and unmarked tools ordinary", async () => {
    respond(() => json({}, 422));
    await expectOrdinaryFailure(httpTool().execute({}), { message: 'HTTP tool "pay" failed with status 422.' });
    respond(() => json({}, 503));
    const plain = httpTool({ externalEffects: undefined });
    expect(plain).not.toHaveProperty("externalEffects");
    await expectOrdinaryFailure(plain.execute({}), { message: 'HTTP tool "pay" failed with status 503.' });
    const fetcher = respond(() => json({}));
    await expectOrdinaryFailure(httpTool().execute({}, context(AbortSignal.abort(new Error("stop")))), { message: "stop" });
    await expectOrdinaryFailure(httpTool({ headers: { "bad header": "x" } }).execute({}), { name: "TypeError" });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("remote A2A tool outcomes", () => {
  const card: A2aAgentCard = {
    name: "Remote", description: "Remote agent", version: "1.0.0", capabilities: {},
    defaultInputModes: ["text/plain"], defaultOutputModes: ["text/plain"], skills: [],
    supportedInterfaces: [{ url: "https://example.com/rpc", protocolBinding: "JSONRPC", protocolVersion: A2A_PROTOCOL_VERSION }]
  };
  const input = { prompt: "pay" };
  const remote = (handler: (init: RequestInit) => Response | Promise<Response>, options: { externalEffects?: boolean; card?: boolean } = {}) =>
    createRemoteA2aAgentTool({
      name: "pay",
      externalEffects: options.externalEffects ?? true,
      agent: {
        url: "https://example.com", timeoutMs: 20,
        ...(options.card === false ? {} : { card }),
        fetch: (async (_url: unknown, init: RequestInit) => handler(init)) as typeof fetch
      }
    });
  const task = { id: "t1", contextId: "c1", status: { state: "TASK_STATE_COMPLETED" } };

  it("reports ambiguous failures after sending as unknown", async () => {
    await expectIndeterminateRun({ pay: remote(never) as ToolDefinition }, { input });
    for (const handler of [
      () => { throw new TypeError("fetch failed"); },
      () => new Response("bad gateway", { status: 502 }),
      () => json({ jsonrpc: "2.0", id: "1", error: { code: -32603, message: "internal" } }),
      () => json({ jsonrpc: "2.0", id: "1", result: {} }),
      () => json({ jsonrpc: "2.0", id: "1", result: { task: { id: "t1" } } })
    ]) {
      await expect(remote(handler).execute(input)).rejects.toMatchObject(unknownOutcome);
    }
    await expect(remote(() => json({ jsonrpc: "2.0", id: "1", result: { task } })).execute(input)).resolves.toMatchObject({ taskId: "t1" });
  });

  it("keeps rejections, unsent requests, and unmarked tools ordinary", async () => {
    const failure = { code: "PROTOCOL_ERROR" };
    await expectOrdinaryFailure(remote(never, { card: false }).execute(input), failure);
    await expectOrdinaryFailure(remote(() => new Response("no", { status: 401 })).execute(input), failure);
    await expectOrdinaryFailure(remote(() => json({ jsonrpc: "2.0", id: "1", error: { code: -32602, message: "invalid" } })).execute(input), failure);
    const plain = remote(never, { externalEffects: false });
    expect(plain).not.toHaveProperty("externalEffects");
    await expectOrdinaryFailure(plain.execute(input), failure);
  });

  it("honors an overridden send", async () => {
    const agent = createRemoteA2aAgent({ url: "https://example.com", card });
    agent.send = async () => { throw new Error("custom"); };
    const overridden = createRemoteA2aAgentTool({ agent, externalEffects: true });
    await expect(overridden.execute(input)).rejects.toMatchObject({ ...unknownOutcome, cause: { message: "custom" } });
  });
});
