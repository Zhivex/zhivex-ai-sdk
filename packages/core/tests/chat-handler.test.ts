import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  ChatRequestError,
  ConfigurationError,
  createAgent,
  createChatHandler,
  createInMemorySessionService,
  createMockLanguageModel,
  createRunner,
  tool,
  type AgentDefinition,
  type CreateChatHandlerOptions,
  type CreateRunnerOptions,
  type LanguageModel,
  type ModelMessage,
  type StreamEvent,
  type UIMessageChunk
} from "../src/index.js";

const reply = (text: string): StreamEvent[] => [{ type: "text-delta", textDelta: text }, { type: "finish", finishReason: "stop" }];
const calls = (...ids: string[]): StreamEvent[] => [
  ...ids.map((id): StreamEvent => ({ type: "tool-call", toolCall: { id, name: "deploy", input: { target: "prod" } } })),
  { type: "finish", finishReason: "tool-calls" }
];

const setup = (
  turns: Array<StreamEvent[] | Error | (() => AsyncIterable<StreamEvent>)>,
  options: Partial<CreateChatHandlerOptions> = {},
  runnerOptions: Partial<CreateRunnerOptions> = {},
  agentOptions: Partial<AgentDefinition> = {}
) => {
  const seen: ModelMessage[][] = [];
  const execute = vi.fn(() => ({ deployed: true }));
  const queue = [...turns];
  const model: LanguageModel = {
    ...createMockLanguageModel({ capabilities: { streaming: true, tools: true, parallelToolCalls: true, vision: true } }),
    async stream(input) {
      seen.push(input.messages);
      const turn = queue.shift() ?? reply("ok");
      if (turn instanceof Error) throw turn;
      if (typeof turn === "function") return turn();
      return (async function* () { yield* turn; })();
    }
  };
  const sessionService = createInMemorySessionService();
  const runner = createRunner({
    appName: "chat",
    sessionService,
    agent: createAgent({
      model, maxSteps: 4, ...agentOptions,
      tools: { deploy: tool({ name: "deploy", schema: z.object({ target: z.string() }), requiresApproval: true, approvalMode: "interrupt", execute }) }
    }),
    ...runnerOptions
  });
  const handler = createChatHandler({ runner, authenticate: (request) => request.headers.get("x-user"), ...options });
  const load = (sessionId: string, userId = "u1") => sessionService.loadSession({ appName: "chat", userId, sessionId });
  return { handler, runner, seen, execute, load };
};

const post = (body: unknown, user: string | null = "u1") => new Request("https://app.test/chat", {
  method: "POST",
  headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}) },
  body: JSON.stringify(body)
});
const say = (text: string, extra: object = {}) => ({ message: { id: "m", role: "user", parts: [{ type: "text", text }] }, ...extra });
const read = async (response: Response): Promise<UIMessageChunk[]> => {
  expect(response.status).toBe(200);
  return (await response.text()).split("\n").filter((line) => line.startsWith("data: ")).map((line) => JSON.parse(line.slice(6)));
};
const finish = (chunks: UIMessageChunk[]) => chunks.at(-1) as Extract<UIMessageChunk, { type: "session-finish" }>;
const approvalsOf = (chunks: UIMessageChunk[]) =>
  chunks.flatMap((chunk) => chunk.type === "agent-approval-request" ? [chunk.approval] : []);
const decide = (approval: { provider: string; id: string }, approve = true) =>
  ({ provider: approval.provider, approvalRequestId: approval.id, approve });

describe("createChatHandler", () => {
  it("requires a runner and authentication", async () => {
    const { handler, runner } = setup([]);
    expect(() => createChatHandler({ runner } as never)).toThrow(ConfigurationError);
    expect(() => createChatHandler({ runner: { ...runner }, authenticate: () => "u" })).toThrow(ConfigurationError);
    expect((await handler(new Request("https://app.test/chat"))).status).toBe(405);
    const anonymous = await handler(post(say("hi"), null));
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).toEqual({ error: "Authentication required.", code: "UNAUTHENTICATED" });
    expect((await handler(post({ message: { id: "m", role: "system", parts: [{ type: "text", text: "x" }] } }))).status).toBe(400);
  });

  it("keeps history on the server and isolates users", async () => {
    const { handler, seen, load } = setup([reply("one"), reply("two")]);
    const first = await read(await handler(post(say("first", { metadata: { injected: true } }))));
    expect(first).toContainEqual(expect.objectContaining({ type: "text-delta", textDelta: "one" }));
    const { sessionId, status } = finish(first);
    expect(status).toBe("completed");
    expect(JSON.stringify(await load(sessionId))).not.toContain("injected");

    expect((await handler(post(say("steal", { sessionId }), "u2"))).status).toBe(404);
    await read(await handler(post(say("second", { sessionId }))));
    expect(seen[1]!.map((item) => item.role)).toEqual(["user", "assistant", "user"]);
  });

  it("accepts client session ids only when enabled", async () => {
    expect((await setup([]).handler(post(say("hi", { sessionId: "mine" })))).status).toBe(404);
    const { handler } = setup([], { allowClientSessionIds: true });
    expect(finish(await read(await handler(post(say("hi", { sessionId: "mine" }))))).sessionId).toBe("mine");
  });

  it("resumes pending approvals once with a reduced projection", async () => {
    const { handler, execute } = setup([calls("c1"), reply("done")], { prepareRun: () => ({ system: "Be brief." }) });
    const chunks = await read(await handler(post(say("deploy"))));
    const { sessionId, status } = finish(chunks);
    expect(status).toBe("waiting_approval");
    const [approval] = approvalsOf(chunks);
    expect(approval).toMatchObject({ name: "deploy", arguments: "", rawData: null });
    expect(approval).not.toHaveProperty("inputDigest");

    expect((await handler(post({ approvals: [decide(approval!)] }))).status).toBe(400);
    expect((await handler(post({ sessionId, approvals: [{ ...decide(approval!), approvalRequestId: "forged" }] }))).status).toBe(409);
    const resumed = await read(await handler(post({ sessionId, approvals: [decide(approval!)] })));
    expect(resumed).toContainEqual({ type: "agent-approval-resolved", approval: decide(approval!) });
    expect(finish(resumed).status).toBe("completed");
    expect(execute).toHaveBeenCalledTimes(1);

    const replay = await handler(post({ sessionId, approvals: [decide(approval!)] }));
    expect(await replay.json()).toMatchObject({ code: "APPROVAL_NOT_PENDING" });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("reports partial decisions and enforces authorization", async () => {
    let allowed = false;
    const { handler, execute } = setup([calls("c1", "c2"), reply("done")], { authorizeApproval: () => allowed });
    const chunks = await read(await handler(post(say("deploy"))));
    const { sessionId } = finish(chunks);
    const [one, two] = approvalsOf(chunks);
    expect((await handler(post({ sessionId, approvals: [decide(one!)] }))).status).toBe(403);
    allowed = true;
    const partial = await read(await handler(post({ sessionId, approvals: [decide(one!)] })));
    expect(partial).toContainEqual({ type: "agent-approval-resolved", approval: decide(one!) });
    expect(approvalsOf(partial).map((item) => item.id)).toEqual([two!.id]);
    expect(finish(partial).status).toBe("waiting_approval");
    expect(finish(await read(await handler(post({ sessionId, approvals: [decide(two!)] })))).status).toBe("completed");
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("hides internal failures", async () => {
    const onError = vi.fn();
    const { handler } = setup([new Error("secret upstream")], { onError }, { defaults: { maxRetries: 0 } });
    const chunks = await read(await handler(post(say("hi"))));
    expect(chunks.filter((chunk) => chunk.type === "error")).toEqual([
      expect.objectContaining({ error: { message: "The request could not be completed." } })
    ]);
    expect(JSON.stringify(chunks)).not.toContain("secret");
    expect(onError).toHaveBeenCalled();

    const broken = setup([], { prepareRun: () => { throw new Error("secret config"); } });
    const response = await broken.handler(post(say("hi")));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("secret");
  });

  it("resolves media and ignores reserved run options", async () => {
    const { handler, seen, load } = setup([], {
      parse: { allowedPartTypes: ["text", "image"] },
      resolveMediaPart: (part) => {
        if (part.type !== "image" || part.image !== "upload:1") throw new ChatRequestError("Unknown upload.");
        return { type: "image", image: "https://cdn.test/1.png" };
      },
      prepareRun: () => ({ userId: "other", eventMetadata: { source: "web" } }) as never
    });
    const body = (image: string) => ({ message: { id: "m", role: "user", parts: [{ type: "image", image }] } });
    expect((await handler(post(body("file-123")))).status).toBe(400);
    const { sessionId } = finish(await read(await handler(post(body("upload:1")))));
    expect(seen[0]![0]!.parts[0]).toMatchObject({ image: "https://cdn.test/1.png" });
    expect(JSON.stringify(await load(sessionId))).toContain('"source":"web"');
  });

  it("serializes requests per session and persists without a consumer", async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    let started: AsyncIterable<UIMessageChunk> | undefined;
    const { handler, load } = setup([() => (async function* () { await gate; yield* reply("late"); })()], {
      allowClientSessionIds: true,
      respond: ({ start }) => { started = start(); return new Response(null, { status: 202 }); }
    });
    expect((await handler(post(say("hi", { sessionId: "s" })))).status).toBe(202);
    expect(started).toBeDefined();
    expect(await (await handler(post(say("again", { sessionId: "s" })))).json()).toMatchObject({ code: "SESSION_BUSY" });
    open();
    await vi.waitFor(async () => expect((await load("s"))?.lastRunState?.status).toBe("completed"));
    await vi.waitFor(async () => expect((await handler(post(say("again", { sessionId: "s" })))).status).toBe(202));
  });

  it("supports a deferred custom response", async () => {
    let start!: (signal?: AbortSignal) => AsyncIterable<UIMessageChunk>;
    const { handler, seen } = setup([], { respond: (context) => { start = context.start; return new Response(null); } });
    await handler(post(say("hi")));
    expect(seen).toHaveLength(0);
    const chunks: UIMessageChunk[] = [];
    for await (const chunk of start()) chunks.push(chunk);
    expect(finish(chunks).status).toBe("completed");
    expect(() => start()).toThrow(/already started/);
  });

  it("aborts the run when the client cancels", async () => {
    let signal: AbortSignal | undefined;
    const model: LanguageModel = {
      ...createMockLanguageModel({ capabilities: { streaming: true } }),
      async stream(input) {
        signal = input.abortSignal;
        return (async function* (): AsyncGenerator<StreamEvent> {
          yield { type: "text-delta", textDelta: "a" };
          await new Promise((resolve) => signal!.addEventListener("abort", resolve));
        })();
      }
    };
    const cancellable = createChatHandler({
      runner: createRunner({ appName: "c", agent: createAgent({ model }), sessionService: createInMemorySessionService() }),
      authenticate: () => "u1"
    });
    const response = await cancellable(post(say("hi")));
    const reader = response.body!.getReader();
    await reader.read();
    await vi.waitFor(() => expect(signal).toBeDefined());
    await reader.cancel();
    await vi.waitFor(() => expect(signal!.aborted).toBe(true));
  });
});
