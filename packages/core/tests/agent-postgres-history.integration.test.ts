import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { getReasoningText } from "../src/experimental-entry.js";
import { legacyScopedKey, scopedKey } from "../src/agent-store/shared.js";
import {
  Agent, ConflictError, createMockLanguageModel, createPostgresAgentRunStore, createTextMessage, normalizeAgentRunState, tool,
  type AgentRunState, type AgentRunStore, type AgentStoreScope, type PostgresClientLike
} from "../src/index.js";
import { createPostgresIntegrationClient, dropIntegrationTables, integrationTableName, type PostgresIntegrationClient } from "./postgres-integration-client.js";

const url = process.env.ZHIVEX_POSTGRES_INTEGRATION_URL;
if (process.env.ZHIVEX_WORKFLOW_POSTGRES_CERTIFICATION === "1" && !url) {
  throw new Error("ZHIVEX_POSTGRES_INTEGRATION_URL is required for PostgreSQL history certification.");
}

const text = (seed: string) => seed.repeat(Math.ceil(2048 / seed.length));
const result = (id: number, seed = `r${id}-`) => ({ toolCallId: `call-${id}`, toolName: "read", isError: false, output: { zeta: 1, alpha: [text(seed)], short: "ok" } });
const state = (count: number, extra: Partial<AgentRunState> = {}): AgentRunState => ({
  schemaVersion: 1, revision: 0, runId: "run", provider: "mock", modelId: "mock", status: "running",
  messages: Array.from({ length: count }, (_, i) => createTextMessage("user", text(`r${i}-`))),
  steps: Array.from({ length: count }, (_, i) => ({ index: i + 1, status: "completed" as const, startedAt: i, finishedAt: i, request: { messages: [] }, toolResults: [result(i)] })),
  toolResults: Array.from({ length: count }, (_, i) => result(i)),
  currentStep: count, maxSteps: 500, outputText: "", pendingApprovals: [], updatedAt: 100, ...extra
});
const normal = (value: AgentRunState) => normalizeAgentRunState(value);

(url ? describe : describe.skip)("incremental PostgreSQL agent history", () => {
  const table = integrationTableName("hist");
  const tables = ["_history", "_tool_journal", "_leases", "_parents", "_idempotency", ""].map(suffix => `${table}${suffix}`);
  let db: PostgresIntegrationClient;
  let store: AgentRunStore;
  const open = (client: PostgresClientLike = db, scope?: AgentStoreScope) =>
    createPostgresAgentRunStore({ client, tableName: table, history: "incremental", ...(scope ? { scope } : {}) });
  const snapshotStore = () => createPostgresAgentRunStore({ client: db, tableName: table });
  const count = async (where = "true") => Number((await db.query(`SELECT count(*) AS n FROM ${table}_history WHERE ${where}`)).rows[0]!.n);
  const recording = (hook?: (sql: string) => Promise<void>) => {
    const log: { sql: string; sent: number; received: number }[] = [];
    const client: PostgresClientLike = {
      async query<T extends Record<string, unknown>>(sql: string, params: readonly unknown[] = []) {
        await hook?.(sql);
        const response = await db.query<T>(sql, params);
        log.push({ sql, sent: JSON.stringify(params).length, received: JSON.stringify(response.rows).length });
        return response;
      }
    };
    return { client, log };
  };

  beforeAll(async () => {
    db = createPostgresIntegrationClient(url!, { max: 8 });
    await open().load("run");
  });
  beforeEach(async () => {
    for (const name of tables) await db.query(`DELETE FROM ${name}`);
    store = open();
  });
  afterAll(async () => { if (db) { await dropIntegrationTables(db, tables); await db.close(); } });

  it("round-trips complete states through warm and cold reads", async () => {
    const initial = state(3);
    await store.save(initial);
    const { rows } = await db.query<{ state_json: any }>(`SELECT state_json FROM ${table}`);
    expect(rows[0]!.state_json).toMatchObject({ messages: [], steps: [], toolResults: [], checkpointHistory: { version: 1 } });
    expect(await count("field = 'blob'")).toBe(3);
    const loaded = (await store.load("run"))!;
    expect(loaded).toEqual(normal(initial));
    expect("compactions" in loaded).toBe(false);
    expect("checkpointHistory" in loaded).toBe(false);
    loaded.toolResults.length = 0;
    expect(await store.load("run")).toEqual(normal(initial));
    expect(await open().load("run")).toEqual(normal(initial));
    await store.save({ ...initial, compactions: [] }, { expectedRevision: 0 });
    expect((await open().load("run"))!.compactions).toEqual([]);
  });

  it("writes and reads only changed entries in a single statement", async () => {
    const { client, log } = recording();
    const writer = open(client);
    await writer.save(state(20));
    const observer = open();
    await observer.load("run");
    log.length = 0;
    await writer.save(state(21), { expectedRevision: 0 });
    const writes = log.filter(entry => entry.sql.includes("_history"));
    expect(writes).toHaveLength(1);
    expect(writes[0]!.sent).toBeLessThan(8_000);
    expect(await count("written_seq = 2")).toBe(4);
    log.length = 0;
    expect(await writer.load("run")).toEqual(normal(state(21, { revision: 1 })));
    expect(log).toHaveLength(1);
    expect(log[0]!.received).toBeLessThan(2_000);
    expect(await observer.load("run")).toEqual(normal(state(21, { revision: 1 })));

    // A cold writer that reloaded JSONB content does not rewrite unchanged rows.
    const cold = open();
    await cold.save((await open().load("run"))!, { expectedRevision: 1 });
    expect(await count("written_seq = 3")).toBe(0);
    expect(await writer.load("run")).toEqual(normal(state(21, { revision: 2 })));
  });

  it("applies rewrites and truncation and collects unused text", async () => {
    await store.save(state(4));
    const observer = open();
    await observer.load("run");
    const next = state(2, { toolResults: [result(0, "changed"), result(1)], messages: [createTextMessage("user", "summary")] });
    await store.save(next, { expectedRevision: 0 });
    const expected = normal({ ...next, revision: 1 });
    expect(await observer.load("run")).toEqual(expected);
    expect(await open().load("run")).toEqual(expected);
    expect(await count("field <> 'blob'")).toBe(5);
    expect(await count("field = 'blob'")).toBe(3);
  });

  it("keeps user data that resembles internal references", async () => {
    const output = JSON.parse(`{"__proto__": {"value": "${text("p")}"}, "refs": [{"path": [], "digest": "x"}], "value": null}`);
    const initial = state(0, { toolResults: [{ ...result(0), output }] });
    await store.save(initial);
    expect(await open().load("run")).toEqual(normal(initial));
  });

  it("lets one compare-and-swap writer win and leaves no partial history", async () => {
    await store.save(state(2));
    const writers = Array.from({ length: 6 }, () => open());
    for (const writer of writers.slice(0, 3)) await writer.load("run");
    const candidates = writers.map((_, i) => state(3, { toolResults: [result(0), result(1), result(i, `w${i}`)] }));
    const outcomes = await Promise.allSettled(writers.map((writer, i) => writer.save(candidates[i]!, { expectedRevision: 0 })));
    const winners = outcomes.flatMap((outcome, i) => outcome.status === "fulfilled" ? [i] : []);
    expect(winners).toHaveLength(1);
    for (const outcome of outcomes) if (outcome.status === "rejected") expect(outcome.reason).toBeInstanceOf(ConflictError);
    expect(await open().load("run")).toEqual(normal({ ...candidates[winners[0]!]!, revision: 1 }));
    expect(await count("field <> 'blob'")).toBe(9);
    expect(await count("field = 'blob'")).toBe(4);
  });

  it("serializes unconditional writes from stale and cold writers", async () => {
    await store.save(state(3));
    const other = open();
    await other.save(state(1));
    await store.save(state(4));
    expect(await open().load("run")).toEqual(normal(state(4)));
    const candidates = Array.from({ length: 6 }, (_, i) => state(i + 1, { outputText: String(i) }));
    await Promise.all(candidates.map(candidate => open().save(candidate)));
    const final = (await open().load("run"))!;
    expect(final).toEqual(normal(candidates[Number(final.outputText)]!));
  });

  it("rolls back the checkpoint when a history row is rejected", async () => {
    await store.save(state(1));
    const invalid = state(2, { toolResults: [result(0), { ...result(1), output: "bad\u0000" as any }] });
    await expect(store.save(invalid, { expectedRevision: 0 })).rejects.toThrow();
    expect(await store.load("run")).toEqual(normal(state(1)));
    expect(await count("field <> 'blob'")).toBe(3);
  });

  it("enforces lease fencing atomically", async () => {
    await expect(store.save(state(1), { leaseOwnerId: "owner" })).rejects.toThrow("ownership");
    await store.save(state(1));
    await store.acquireLease!("run", { ownerId: "owner", ttlMs: 60_000 });
    await store.save(state(2), { expectedRevision: 0, leaseOwnerId: "owner" });
    await store.save(state(3, { revision: 2 }), { leaseOwnerId: "owner" });
    await expect(store.save(state(4), { expectedRevision: 0, leaseOwnerId: "owner" })).rejects.toThrow("revision conflict");
    const { client } = recording(async sql => {
      if (sql.includes("FOR SHARE")) await db.query(`UPDATE ${table}_leases SET owner_id = 'next'`);
    });
    await expect(open(client).save(state(5), { expectedRevision: 2, leaseOwnerId: "owner" })).rejects.toThrow("ownership");
    expect(await open().load("run")).toEqual(normal(state(3, { revision: 2 })));
    expect(await count("field <> 'blob'")).toBe(9);
  });

  it("pages history and falls back to inline rows", async () => {
    const initial = normal(state(5));
    await store.save(initial);
    expect(await store.loadHistory!("run", { field: "toolResults", offset: 1, limit: 2 })).toEqual(initial.toolResults.slice(1, 3));
    expect(await store.loadHistory!("run", { field: "steps", offset: 4 })).toEqual(initial.steps.slice(4));
    expect(await store.loadHistory!("run", { field: "compactions" })).toEqual([]);
    expect(await store.loadHistory!("run", { field: "steps", offset: Number.MAX_SAFE_INTEGER })).toEqual([]);
    expect(await store.loadHistory!("run", { field: "steps" }, { tenantId: "other" })).toEqual([]);
    expect(await store.loadHistory!("missing", { field: "steps" })).toEqual([]);
    await expect(store.loadHistory!("run", { field: "steps", limit: 1001 })).rejects.toThrow("Invalid agent history page.");
    await expect(store.loadHistory!("run", { field: "messages" as any })).rejects.toThrow("Invalid agent history page.");
    const inline = normal(state(3, { runId: "inline" }));
    await snapshotStore().save(inline);
    expect(await store.loadHistory!("inline", { field: "toolResults", offset: 2 })).toEqual(inline.toolResults.slice(2));
  });

  it("migrates inline and legacy-keyed rows on the next save", async () => {
    const scope = { tenantId: "t" };
    const legacy = normal(state(2, { scope }));
    const key = legacyScopedKey(scope, "run");
    await db.query(`INSERT INTO ${table} (run_id, state_json, updated_at_ms) VALUES ($1, $2::jsonb, 1)`, [key, legacy]);
    expect(await store.load("run", scope)).toEqual(legacy);
    await store.save(legacy, { expectedRevision: 0 });
    expect(await count(`run_key = '${key}'`)).toBeGreaterThan(0);
    expect(await open().load("run", scope)).toEqual({ ...legacy, revision: 1 });
    expect(await store.load("run")).toBeUndefined();
    await expect(snapshotStore().load("run", scope)).rejects.toThrow("requires incremental history");
    await expect(snapshotStore().list!()).rejects.toThrow("requires incremental history");
    await snapshotStore().delete!("run", scope);
    expect(await count()).toBe(0);
  });

  it("recovers when an inline writer replaced an incremental checkpoint", async () => {
    await store.save(state(4));
    await snapshotStore().save(state(1));
    expect(await store.load("run")).toEqual(normal(state(1)));
    await store.save(state(2), { expectedRevision: 0 });
    expect(await open().load("run")).toEqual(normal(state(2, { revision: 1 })));
    expect(await count()).toBe(8);
  });

  it("hydrates claims, children and listings", async () => {
    const parent = state(2, { runId: "parent", idempotencyKey: "k1", updatedAt: 1 });
    const child = state(3, { runId: "child", idempotencyKey: "k2", parentRunId: "parent", updatedAt: 2 });
    for (const run of [parent, child]) {
      expect(await store.claimIdempotencyKey!(run as any)).toEqual({ claimed: true, state: normal(run) });
      expect(await open().claimIdempotencyKey!(run as any)).toEqual({ claimed: false, state: normal(run) });
      expect(await store.load(run.runId)).toEqual(normal(run));
    }
    await expect(store.claimIdempotencyKey!({ ...state(5, { runId: "parent" }), idempotencyKey: "k3" })).rejects.toThrow("already exists");
    await expect(store.save({ ...child, idempotencyKey: "k1" })).rejects.toThrow("idempotency key conflict");
    await store.save(child, { expectedRevision: 0 });
    const saved = normal({ ...child, revision: 1 });
    expect(await store.findByIdempotencyKey!("k2")).toEqual(saved);
    expect(await store.findByParentRunId!("parent")).toEqual([saved]);
    const first = await store.list!({ limit: 1 });
    expect(first.items).toEqual([saved]);
    expect((await store.list!({ limit: 1, cursor: first.nextCursor })).items).toEqual([normal(parent)]);
    expect(await store.deleteExpired!({ before: 10, statuses: ["running"] })).toBe(2);
    expect(await count()).toBe(0);
  });

  it("does not reuse cached history after a run is deleted and recreated", async () => {
    await store.save(state(3));
    await open().delete!("run");
    expect(await count()).toBe(0);
    const replacement = state(2, { toolResults: [result(7), result(8)] });
    await open().save(replacement);
    await expect(store.save(state(3), { expectedRevision: 5 })).rejects.toThrow("revision conflict");
    await store.load("run");
    await open().delete!("run");
    await open().save(state(1));
    await store.save(replacement, { expectedRevision: 0 });
    expect(await open().load("run")).toEqual(normal({ ...replacement, revision: 1 }));
  });

  it("removes history written by a save that raced a delete", async () => {
    await store.save(state(1));
    const holder = createPostgresIntegrationClient(url!, { max: 1 });
    try {
      const writer = open(holder);
      await writer.load("run");
      await holder.query("BEGIN");
      await writer.save(state(3), { expectedRevision: 0 });
      const deletion = Promise.resolve(store.delete!("run"));
      await new Promise(resolve => setTimeout(resolve, 200));
      await holder.query("COMMIT");
      await deletion;
    } finally { await holder.close(); }
    expect(await count(`run_key = '${scopedKey(undefined, "run")}'`)).toBe(0);
  });

  it("detects missing history and text", async () => {
    await store.save(state(2));
    await db.query(`DELETE FROM ${table}_history WHERE field = 'blob'`);
    await expect(open().load("run")).rejects.toThrow("missing or corrupt");
    await expect(open().loadHistory!("run", { field: "steps" })).rejects.toThrow("missing or corrupt");
    await db.query(`DELETE FROM ${table}_history WHERE field = 'steps' AND ordinal = 0`);
    await expect(open().load("run")).rejects.toThrow("incomplete");
    await expect(open().loadHistory!("run", { field: "steps" })).rejects.toThrow("incomplete");
  });

  it("runs, compacts and resumes agents", async () => {
    const steps = 12;
    const model = createMockLanguageModel({ responses: Array.from({ length: steps }, (_, i) => i < steps - 1
      ? { messages: [{ role: "assistant" as const, parts: [{ type: "tool-call" as const, toolCall: { id: `c${i}`, name: "read", input: {} } }] }], finishReason: "tool-calls" as const }
      : { text: "done", finishReason: "stop" as const }) });
    let calls = 0;
    const agent = new Agent({ model, store, maxSteps: steps,
      tools: { read: tool({ name: "read", schema: z.object({}), execute: () => text(`out${calls++}`) }) },
      compaction: { maxMessages: 6, keepRecentMessages: 2, compactor: () => ({ summary: "Inspected." }) } });
    const output = await agent.run({ runId: "agent", prompt: "Inspect" });
    expect(output.status).toBe("completed");
    expect(output.state.compactions!.length).toBeGreaterThan(0);
    expect(await open().load("agent")).toEqual(output.state);
    expect(store.checkpointBytes!(output.state)).toBeLessThan(JSON.stringify(output.state).length / 2);

    let executions = 0;
    const tools = { write: tool({ name: "write", schema: z.object({}), requiresApproval: true, approvalMode: "interrupt", execute: () => { executions++; return text("w"); } }) };
    const first = await new Agent({ store, tools, maxSteps: 4, model: createMockLanguageModel({ responses: [{ messages: [{ role: "assistant", parts: [{ type: "tool-call", toolCall: { id: "w1", name: "write", input: {} } }] }], finishReason: "tool-calls" }] }) }).run({ prompt: "Write once" });
    expect(first.status).toBe("waiting_approval");
    const resumed = open();
    const restored = (await resumed.load(first.state.runId))!;
    const approvals = restored.pendingApprovals.map(a => ({ provider: a.provider, approvalRequestId: a.id, approve: true }));
    const done = await new Agent({ store: resumed, tools, maxSteps: 4, model: createMockLanguageModel({ responses: [{ text: "done", finishReason: "stop" }] }) }).resume({ state: restored, approvals });
    expect(done.status).toBe("completed");
    expect(executions).toBe(1);
    expect(await store.load(first.state.runId)).toEqual(done.state);
  });

  it.each(["hide", "redact"] as const)("keeps reasoning in history and restores it on resume (%s)", async (reasoning) => {
    const thought = text("private-thought ");
    const think = { type: "provider-data" as const, provider: "anthropic", data: { type: "thinking", thinking: thought, signature: "sig" } };
    const tools = { write: tool({ name: "write", schema: z.object({ zeta: z.string(), alpha: z.number() }), requiresApproval: true, approvalMode: "interrupt", execute: () => "ok" }) };
    const redaction = { reasoning };
    const first = await new Agent({ store, tools, maxSteps: 4, redaction, model: createMockLanguageModel({ responses: [{ messages: [{ role: "assistant", parts: [think, { type: "tool-call", toolCall: { id: "w1", name: "write", input: { zeta: "z", alpha: 1 } } }] }], finishReason: "tool-calls" }] }) }).run({ prompt: "Write once" });
    expect(first.status).toBe("waiting_approval");
    expect(JSON.stringify(first)).not.toContain('"sig"');
    const cold = open();
    expect(getReasoningText((await cold.load(first.state.runId))!.messages)).toBe(thought);

    const model = createMockLanguageModel({ responses: [{ text: "done", finishReason: "stop" }] });
    const generate = model.generate.bind(model);
    const seen: unknown[] = [];
    model.generate = (input) => { seen.push(...input.messages.flatMap(message => message.parts).filter(part => part.type === "provider-data")); return generate(input); };
    const approvals = first.state.pendingApprovals.map(a => ({ provider: a.provider, approvalRequestId: a.id, approve: true }));
    const done = await new Agent({ store: cold, tools, maxSteps: 4, redaction, model }).resume({ state: JSON.parse(JSON.stringify(first.state)), approvals });
    expect(done.status).toBe("completed");
    expect(seen).toEqual([think]);
    expect(JSON.stringify(done)).not.toContain('"sig"');
    const saved = (await open().load(first.state.runId))!;
    expect(saved.steps[0]!.response!.messages[0]!.parts[0]).toEqual(think);
  });
});
