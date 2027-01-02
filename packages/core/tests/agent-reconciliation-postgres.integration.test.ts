import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { refreshAgentTaskOutcome } from "../src/agent-reconciliation.js";
import { createAgent, createPostgresAgentRunStore, createTextMessage, reconcileAgentToolExecution, runAgent, tool, type AgentRunState, type AgentRunStore, type AgentStoreScope, type AgentToolCallJournalEntry, type AgentToolReconciliationEvidence, type LanguageModel, type PostgresClientLike } from "../src/index.js";
import { createPostgresIntegrationClient, dropIntegrationTables, integrationTableName, type PostgresIntegrationClient } from "./postgres-integration-client.js";

const url = process.env.ZHIVEX_POSTGRES_INTEGRATION_URL;
if (process.env.ZHIVEX_WORKFLOW_POSTGRES_CERTIFICATION === "1" && !url) {
  throw new Error("ZHIVEX_POSTGRES_INTEGRATION_URL is required for PostgreSQL reconciliation certification.");
}

const base = (scope?: AgentStoreScope): AgentRunState => ({ schemaVersion: 1, runId: "run", ...(scope ? { scope } : {}), provider: "fixture", modelId: "fixture", status: "completed", messages: [], steps: [], toolResults: [], currentStep: 0, maxSteps: 8, outputText: "tool_error", pendingApprovals: [] });
const entry = (toolCallId = "durable", scope?: AgentStoreScope): AgentToolCallJournalEntry => ({ runId: "run", ...(scope ? { scope } : {}), toolCallId, providerToolCallId: "provider", toolName: "mutate", idempotencyKey: `run:${toolCallId}`, input: { operation_id: "op", zeta: 1, alpha: [1, 2] }, status: "pending", revision: 0, updatedAt: Date.now() });
const evidenceFor = (scope?: AgentStoreScope): AgentToolReconciliationEvidence => ({ operationId: "op", runId: "run", ...(scope ? { scope } : {}), toolCallId: "durable", toolName: "mutate", idempotencyKey: "run:durable", input: { operation_id: "op", zeta: 1, alpha: [1, 2] }, output: { applied: true, id: 7 }, source: "fixture-audit", proof: { receipt: "signed" } });
const reconcile = (store: AgentRunStore, evidence = evidenceFor()) => reconcileAgentToolExecution({ store, evidence, verifyEvidence: () => true });

const fencedWrites: [string, (store: AgentRunStore, owner: string) => Promise<unknown>][] = [
  ["state CAS", async (store, leaseOwnerId) => store.save({ ...base(), outputText: "fenced" }, { expectedRevision: 0, leaseOwnerId })],
  ["state overwrite", async (store, leaseOwnerId) => store.save({ ...base(), outputText: "fenced" }, { leaseOwnerId })],
  ["journal CAS", async (store, leaseOwnerId) => store.saveToolCall!({ ...entry(), status: "completed", output: "fenced" }, { expectedRevision: 0, leaseOwnerId })],
  ["journal insert", async (store, leaseOwnerId) => store.saveToolCall!({ ...entry("fresh"), status: "completed", output: "fenced" }, { leaseOwnerId })],
  ["journal upsert", async (store, leaseOwnerId) => store.saveToolCall!({ ...entry(), status: "completed", output: "fenced" }, { leaseOwnerId })]
];

(url ? describe : describe.skip)("PostgreSQL reconciliation fencing", () => {
  const table = integrationTableName("recon");
  const tables = ["_tool_journal", "_leases", "_parents", "_idempotency", ""].map(suffix => `${table}${suffix}`);
  let db: PostgresIntegrationClient;
  let holder: PostgresIntegrationClient;
  let waiter: PostgresIntegrationClient;
  let store: AgentRunStore;
  let holderStore: AgentRunStore;
  let waiterStore: AgentRunStore;
  let waiterPid: number;

  const seed = async (target: AgentRunStore, scope?: AgentStoreScope) => {
    await target.save(base(scope));
    await target.claimToolExecution!(entry("durable", scope));
  };
  const waitForLock = async () => {
    for (let attempt = 0; attempt < 250; attempt++) {
      const { rows } = await db.query("SELECT 1 FROM pg_stat_activity WHERE pid = $1 AND wait_event_type = 'Lock'", [waiterPid]);
      if (rows.length) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error("Expected the concurrent statement to wait for the lease row lock.");
  };
  const settle = (promise: Promise<unknown>) => promise.then(value => ({ value, error: undefined }), (error: Error) => ({ value: undefined, error }));
  const snapshot = async () => ({ state: await store.load("run"), journal: await store.listToolCalls!("run") });

  beforeAll(async () => {
    db = createPostgresIntegrationClient(url!, { max: 8 });
    holder = createPostgresIntegrationClient(url!, { max: 1 });
    waiter = createPostgresIntegrationClient(url!, { max: 1 });
    store = createPostgresAgentRunStore({ client: db, tableName: table });
    holderStore = createPostgresAgentRunStore({ client: holder, tableName: table });
    waiterStore = createPostgresAgentRunStore({ client: waiter, tableName: table });
    for (const target of [store, holderStore, waiterStore]) await target.load("run");
    waiterPid = Number((await waiter.query("SELECT pg_backend_pid() AS pid")).rows[0]!.pid);
  });
  beforeEach(async () => { for (const name of tables) await db.query(`DELETE FROM ${name}`); });
  afterAll(async () => {
    await holder?.close();
    await waiter?.close();
    if (db) { await dropIntegrationTables(db, tables); await db.close(); }
  });

  it("repairs a crash between the journal decision and the state projection", async () => {
    expect(store.capabilities?.reconciliation).toBe(true);
    await seed(store);
    const state = (await store.load("run"))!;
    await refreshAgentTaskOutcome(state, store);
    await store.save(state);
    const broken: AgentRunStore = { ...store, save() { throw new Error("crash after journal"); } };
    await expect(reconcile(broken)).rejects.toThrow("crash after journal");
    expect((await store.loadToolExecution!("run", "durable"))?.status).toBe("completed");
    const recovered = await reconcile(store);
    expect(recovered.status).toBe("queued");
    expect(recovered.taskOutcome?.status).toBe("in_progress");
    expect(recovered.reconciliations?.[0]?.previousOutputText).toBe("tool_error");
    expect(await reconcile(store)).toEqual(recovered);
    await expect(reconcile(store, { ...evidenceFor(), output: false })).rejects.toThrow("Contradictory");
  });

  it("reconciles only inside the matching scope", async () => {
    const scope = { tenantId: "tenant", userId: "user" };
    const scoped = createPostgresAgentRunStore({ client: db, tableName: table, scope });
    await seed(scoped, scope);
    await seed(store, { tenantId: "other" });
    await expect(reconcile(store, evidenceFor({ tenantId: "missing" }))).rejects.toThrow("does not exist");
    await expect(reconcile(scoped, evidenceFor({ tenantId: "other" }))).rejects.toThrow("scope");
    expect((await reconcile(scoped, evidenceFor(scope))).scope).toEqual(scope);
    expect((await store.loadToolExecution!("run", "durable", { tenantId: "other" }))?.status).toBe("running");
  });

  it("serializes concurrent reconcilers", async () => {
    await seed(store);
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => reconcile(store)));
    expect(results.some(result => result.status === "fulfilled")).toBe(true);
    expect((await store.load("run"))?.reconciliations).toHaveLength(1);
    expect((await store.loadToolExecution!("run", "durable"))?.revision).toBe(1);
  });

  it("resumes with the confirmed result without repeating the effect", async () => {
    await seed(store);
    const evidence = evidenceFor();
    const state = await reconcile(store, evidence);
    let calls = 0, mutations = 0;
    const model = { provider: "fixture", modelId: "fixture", capabilities: { tools: true }, generate: async () => ++calls === 1 ? { messages: [{ role: "assistant", parts: [{ type: "tool-call", toolCall: { id: "new-id", name: "mutate", input: evidence.input } }] }], finishReason: "tool-calls" } : { messages: [createTextMessage("assistant", "applied")], text: "applied", finishReason: "stop" } } as LanguageModel;
    const agent = createAgent({ store, model, maxSteps: 8, tools: { mutate: tool({ name: "mutate", schema: z.object({ operation_id: z.string(), zeta: z.number(), alpha: z.array(z.number()) }), execute() { mutations++; return {}; } }) } });
    const result = await runAgent(agent, { state });
    expect(result.status).toBe("completed");
    expect(result.taskOutcome?.status).toBe("resolved");
    expect(mutations).toBe(0);
  });

  it.each(fencedWrites)("rejects a %s write when the lease is lost after the pre-check", async (_name, write) => {
    await seed(store);
    await store.acquireLease!("run", { ownerId: "stale", ttlMs: 60_000 });
    const before = await snapshot();
    const racing: PostgresClientLike = {
      async query<T extends Record<string, unknown>>(sql: string, params?: readonly unknown[]) {
        if (sql.includes("FOR SHARE")) await db.query(`UPDATE ${table}_leases SET owner_id = 'next'`);
        return db.query<T>(sql, params);
      }
    };
    await expect(write(createPostgresAgentRunStore({ client: racing, tableName: table }), "stale")).rejects.toThrow("ownership");
    expect(await snapshot()).toEqual(before);
  });

  it.each(fencedWrites)("waits for an in-flight takeover before a %s write", async (_name, write) => {
    await seed(store);
    await store.acquireLease!("run", { ownerId: "stale", ttlMs: 60_000 });
    const before = await snapshot();
    await holder.query("BEGIN");
    let pending: ReturnType<typeof settle> | undefined;
    try {
      expect(await holderStore.acquireLease!("run", { ownerId: "next", ttlMs: 60_000, now: Date.now() + 120_000 })).toBeDefined();
      pending = settle(write(waiterStore, "stale"));
      await waitForLock();
    } finally {
      await holder.query("COMMIT");
    }
    expect((await pending).error?.message).toContain("ownership");
    expect(await snapshot()).toEqual(before);
  });

  it.each(fencedWrites)("holds the lease until a %s write commits", async (_name, write) => {
    await seed(store);
    await store.acquireLease!("run", { ownerId: "owner", ttlMs: 60_000 });
    const before = await snapshot();
    await holder.query("BEGIN");
    let takeover: Promise<unknown> | undefined;
    try {
      await write(holderStore, "owner");
      takeover = settle(Promise.resolve(waiterStore.acquireLease!("run", { ownerId: "next", ttlMs: 60_000, now: Date.now() + 120_000 })));
      await waitForLock();
    } finally {
      await holder.query("COMMIT");
    }
    expect(await takeover).toMatchObject({ value: { ownerId: "next" } });
    expect(await snapshot()).not.toEqual(before);
  });
});
