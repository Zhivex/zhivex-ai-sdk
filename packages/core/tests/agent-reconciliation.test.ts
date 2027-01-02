import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createAgent, createFileAgentRunStore, createInMemoryAgentRunStore, createPostgresAgentRunStore, createSqliteAgentRunStore, createTextMessage, normalizeAgentRunState, reconcileAgentToolExecution, runAgent, tool, type AgentRunState, type AgentRunStore, type AgentToolCallJournalEntry, type AgentToolReconciliationEvidence, type LanguageModel, type PostgresClientLike, type SqliteDatabaseLike } from "../src/index.js";
import { refreshAgentTaskOutcome } from "../src/agent-reconciliation.js";

const sqliteAdapter = (db: DatabaseSync): SqliteDatabaseLike => ({
  exec: sql => db.exec(sql),
  prepare: (sql: string) => {
    const stmt = db.prepare(sql);
    return { run: (p: unknown[] = []) => stmt.run(...p), get: (p: unknown[] = []) => stmt.get(...p) as never, all: (p: unknown[] = []) => stmt.all(...p) as never };
  }
});
const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true }))); });
const base = (): AgentRunState => ({ schemaVersion: 1, runId: "run", provider: "fixture", modelId: "fixture", status: "completed", messages: [], steps: [], toolResults: [], currentStep: 0, maxSteps: 8, outputText: "tool_error", pendingApprovals: [] });
const postgresMemoryClient = (): PostgresClientLike => {
  const runs = new Map<string, AgentRunState>();
  const leases = new Map<string, { owner_id: string; expires_at_ms: number }>();
  const journal = new Map<string, AgentToolCallJournalEntry>();
  const journalKey = (runKey: string, toolCallId: string) => `${runKey}:${toolCallId}`;
  return {
    async query(sql, params = []) {
      const text = sql.replace(/\s+/g, " ");
      if (text.trim().startsWith("CREATE")) return { rows: [] };
      if (text.includes("FROM zhivex_agent_runs_leases") && text.includes("SELECT owner_id")) {
        const lease = leases.get(String(params[0]));
        return { rows: lease ? [lease] : [] };
      }
      if (text.includes("INSERT INTO zhivex_agent_runs_leases")) {
        const key = String(params[0]);
        if (!runs.has(key)) return { rows: [] };
        const current = leases.get(key);
        const now = Number(params[4]);
        if (current && current.owner_id !== params[2] && current.expires_at_ms > now) return { rows: [] };
        const next = { owner_id: String(params[2]), expires_at_ms: Number(params[3]) };
        leases.set(key, next);
        return { rows: [next] };
      }
      if (text.includes("UPDATE zhivex_agent_runs_leases")) {
        const current = leases.get(String(params[0]));
        if (!current || current.owner_id !== params[1] || current.expires_at_ms <= Number(params[3])) return { rows: [] };
        current.expires_at_ms = Number(params[2]);
        return { rows: [{ owner_id: current.owner_id }] };
      }
      if (text.includes("DELETE FROM zhivex_agent_runs_leases")) {
        const current = leases.get(String(params[0]));
        if (!current || current.owner_id !== params[1]) return { rows: [] };
        leases.delete(String(params[0]));
        return { rows: [{ owner_id: current.owner_id }] };
      }
      if (text.includes("SELECT state_json FROM zhivex_agent_runs WHERE")) {
        const state = runs.get(String(params[0]));
        return { rows: state ? [{ state_json: state }] : [] };
      }
      if (text.includes("UPDATE zhivex_agent_runs SET") && text.includes("EXISTS")) {
        const key = String(params[0]);
        const current = runs.get(key);
        const expected = params.length > 5 ? Number(params[3]) : undefined;
        const owner = String(params[params.length - 2]);
        const now = Number(params[params.length - 1]);
        const lease = leases.get(key);
        if (!current || (expected !== undefined && (current.revision ?? 0) !== expected) || !lease || lease.owner_id !== owner || lease.expires_at_ms <= now) {
          return { rows: [] };
        }
        runs.set(key, params[1] as AgentRunState);
        return { rows: [{ run_id: key }] };
      }
      if (text.includes("INSERT INTO zhivex_agent_runs (") && text.includes("state_json")) {
        runs.set(String(params[0]), params[1] as AgentRunState);
        return { rows: [{ run_id: params[0] }] };
      }
      if (text.includes("DELETE FROM zhivex_agent_runs_parents") || text.includes("INSERT INTO zhivex_agent_runs_parents") || text.includes("INSERT INTO zhivex_agent_runs_idempotency")) {
        return { rows: [] };
      }
      if (text.includes("FROM zhivex_agent_runs_tool_journal") && text.includes("ORDER BY")) {
        return { rows: [...journal.entries()].filter(([key]) => key.startsWith(`${String(params[0])}:`)).map(([, entry]) => ({ entry_json: entry })) };
      }
      if (text.includes("FROM zhivex_agent_runs_tool_journal") && text.includes("AND tool_call_id")) {
        const entry = journal.get(journalKey(String(params[0]), String(params[1])));
        return { rows: entry ? [{ entry_json: entry }] : [] };
      }
      if (text.includes("INSERT INTO zhivex_agent_runs_tool_journal") && text.includes("DO NOTHING")) {
        const runKey = String(params[0]);
        const key = journalKey(runKey, String(params[1]));
        if (!runs.has(runKey) || journal.has(key)) return { rows: [] };
        const entry = params[2] as AgentToolCallJournalEntry;
        journal.set(key, entry);
        return { rows: [{ entry_json: entry }] };
      }
      if ((text.includes("INSERT INTO zhivex_agent_runs_tool_journal") || text.includes("UPDATE zhivex_agent_runs_tool_journal")) && text.includes("EXISTS")) {
        const key = journalKey(String(params[0]), String(params[1]));
        const current = journal.get(key);
        const expected = text.includes("AND revision =") ? Number(params[5]) : undefined;
        const owner = String(params[params.length - 2]);
        const now = Number(params[params.length - 1]);
        const lease = leases.get(String(params[0]));
        if ((expected !== undefined && (!current || current.revision !== expected)) || !lease || lease.owner_id !== owner || lease.expires_at_ms <= now) {
          return { rows: [] };
        }
        const next = params[2] as AgentToolCallJournalEntry;
        journal.set(key, next);
        return { rows: [{ revision: next.revision }] };
      }
      if (text.includes("INSERT INTO zhivex_agent_runs_tool_journal")) {
        const next = params[2] as AgentToolCallJournalEntry;
        journal.set(journalKey(String(params[0]), String(params[1])), next);
        return { rows: [{ revision: next.revision }] };
      }
      if (text.includes("UPDATE zhivex_agent_runs_tool_journal")) {
        const key = journalKey(String(params[0]), String(params[1]));
        const current = journal.get(key);
        if (!current || current.revision !== Number(params[5])) return { rows: [] };
        const next = params[2] as AgentToolCallJournalEntry;
        journal.set(key, next);
        return { rows: [{ revision: next.revision }] };
      }
      return { rows: [] };
    }
  };
};

async function fixture(kind: false | true | "sqlite" | "postgres" = false) {
  const directory = kind === true ? await mkdtemp(join(tmpdir(), "reconcile-")) : undefined;
  if (directory) directories.push(directory);
  const store = directory
    ? createFileAgentRunStore({ directory })
    : kind === "sqlite"
      ? createSqliteAgentRunStore({ db: sqliteAdapter(new DatabaseSync(":memory:")) })
      : kind === "postgres"
        ? createPostgresAgentRunStore({ client: postgresMemoryClient() })
        : createInMemoryAgentRunStore();
  await store.save(base());
  await store.claimToolExecution!({ runId: "run", toolCallId: "durable", providerToolCallId: "provider", toolName: "mutate", idempotencyKey: "run:durable", input: { operation_id: "op" }, status: "pending", revision: 0, updatedAt: Date.now() });
  const evidence: AgentToolReconciliationEvidence = { operationId: "op", runId: "run", toolCallId: "durable", toolName: "mutate", idempotencyKey: "run:durable", input: { operation_id: "op" }, output: { applied: true }, source: "fixture-audit", proof: { receipt: "signed" } };
  return { store, evidence };
}
describe("external effect reconciliation", () => {
  it.each([false, true, "sqlite", "postgres"] as const)("retains pending outcome and repairs crash between decision and projection (store=%s)", async file => {
    const { store, evidence } = await fixture(file);
    const state = (await store.load("run"))!;
    await refreshAgentTaskOutcome(state, store);
    expect(state.status).toBe("completed");
    expect(state.taskOutcome?.status).toBe("needs_reconciliation");
    await store.save(state);
    const broken: AgentRunStore = { ...store, save() { throw new Error("crash after journal"); } };
    await expect(reconcileAgentToolExecution({ store: broken, evidence, verifyEvidence: () => true })).rejects.toThrow("crash after journal");
    expect((await store.loadToolExecution!("run", "durable"))?.status).toBe("completed");
    const pendingProjection = (await store.load("run"))!;
    await refreshAgentTaskOutcome(pendingProjection, store);
    expect(pendingProjection.taskOutcome?.status).toBe("needs_reconciliation");
    const recovered = await reconcileAgentToolExecution({ store, evidence, verifyEvidence: () => true });
    expect(recovered.status).toBe("queued");
    expect(recovered.taskOutcome?.status).toBe("in_progress");
    expect(recovered.reconciliations?.[0].previousOutcome?.status).toBe("needs_reconciliation");
    expect(recovered.reconciliations?.[0].previousOutputText).toBe("tool_error");
    expect(normalizeAgentRunState(JSON.parse(JSON.stringify(recovered)))).toEqual(recovered);
    expect(await reconcileAgentToolExecution({ store, evidence, verifyEvidence: () => true })).toEqual(recovered);
  });
  it("rejects foreign, altered, absent, untrusted and contradictory evidence", async () => {
    const { store, evidence } = await fixture();
    for (const patch of [{ toolName: "other" }, { input: { operation_id: "other" } }, { scope: { tenantId: "other" } }, { output: undefined }]) {
      await expect(reconcileAgentToolExecution({ store, evidence: { ...evidence, ...patch } as AgentToolReconciliationEvidence, verifyEvidence: () => true })).rejects.toThrow();
    }
    await expect(reconcileAgentToolExecution({ store, evidence, verifyEvidence: () => false })).rejects.toThrow("not verified");
    expect((await store.loadToolExecution!("run", "durable"))?.status).toBe("running");
    await reconcileAgentToolExecution({ store, evidence, verifyEvidence: () => true });
    await expect(reconcileAgentToolExecution({ store, evidence: { ...evidence, output: false }, verifyEvidence: () => true })).rejects.toThrow("Contradictory");
  });
  it("serializes concurrent reconcilers and journal CAS in FileAgentRunStore", async () => {
    const { store, evidence } = await fixture(true);
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => reconcileAgentToolExecution({ store, evidence, verifyEvidence: () => true })));
    expect(results.some(result => result.status === "fulfilled")).toBe(true);
    expect((await store.load("run"))?.reconciliations).toHaveLength(1);
    const entry = (await store.loadToolExecution!("run", "durable"))!;
    const writes = await Promise.allSettled([1, 2].map(() => store.saveToolCall!(entry, { expectedRevision: entry.revision })));
    expect(writes.filter(result => result.status === "fulfilled")).toHaveLength(1);
  });
  it.each([true, "sqlite", "postgres"] as const)("refuses an active worker and fences expired ownership (store=%s)", async kind => {
    const { store, evidence } = await fixture(kind);
    expect(store.reconciliationFencing).toBe(true);
    await store.acquireLease!("run", { ownerId: "worker", ttlMs: 10000 });
    await expect(reconcileAgentToolExecution({ store, evidence, verifyEvidence: () => true })).rejects.toThrow("owned");
    await expect(Promise.resolve().then(() => store.save(base(), { expectedRevision: 0, leaseOwnerId: "wrong" }))).rejects.toThrow("ownership");
    await store.releaseLease!("run", "worker");
    const lost: AgentRunStore = { ...store, renewLease: () => undefined };
    await expect(reconcileAgentToolExecution({ store: lost, evidence, verifyEvidence: () => true })).rejects.toThrow("ownership");
    await store.acquireLease!("run", { ownerId: "worker", ttlMs: 10000 });
    const fresh = { runId: "run", toolCallId: "fresh", toolName: "mutate", idempotencyKey: "run:fresh", input: { operation_id: "op2" }, status: "running" as const, revision: 0, updatedAt: Date.now() };
    await Promise.resolve().then(() => store.saveToolCall!(fresh, { leaseOwnerId: "worker" }));
    expect((await store.loadToolCall!("run", "fresh"))?.toolCallId).toBe("fresh");
    await store.releaseLease!("run", "worker");
    await store.acquireLease!("run", { ownerId: "other", ttlMs: 10000 });
    await expect(Promise.resolve().then(() => store.saveToolCall!({ ...fresh, toolCallId: "stale", idempotencyKey: "run:stale" }, { leaseOwnerId: "worker" }))).rejects.toThrow("ownership");
    expect(await store.loadToolCall!("run", "stale")).toBeUndefined();
  });
  it("locks the lease row in every fenced PostgreSQL write", async () => {
    const client = postgresMemoryClient();
    const fences: string[] = [];
    const store = createPostgresAgentRunStore({ client: { query(sql, params) {
      if (/EXISTS \(SELECT 1 FROM zhivex_agent_runs_leases/.test(sql)) fences.push(sql);
      return client.query(sql, params);
    } } });
    await store.save(base());
    await store.acquireLease!("run", { ownerId: "worker", ttlMs: 10000 });
    const entry: AgentToolCallJournalEntry = { runId: "run", toolCallId: "call", toolName: "mutate", idempotencyKey: "run:call", status: "running", revision: 0, updatedAt: Date.now() };
    await store.save(base(), { leaseOwnerId: "worker" });
    await store.save(base(), { leaseOwnerId: "worker", expectedRevision: 0 });
    await store.saveToolCall!(entry, { leaseOwnerId: "worker" });
    await store.saveToolCall!(entry, { leaseOwnerId: "worker", expectedRevision: 0 });
    expect(fences).toHaveLength(4);
    const subqueries = fences.flatMap(sql => sql.match(/EXISTS \(SELECT 1 FROM zhivex_agent_runs_leases[^)]*\)/g) ?? []);
    expect(subqueries).toHaveLength(5);
    for (const subquery of subqueries) expect(subquery).toMatch(/ FOR SHARE\)$/);
  });
  it("does not classify an ordinary recoverable tool error as indeterminate", async () => {
    const state = base();
    state.toolResults = [{ toolCallId: "x", toolName: "read", isError: true, error: { message: "retry later" } }];
    await refreshAgentTaskOutcome(state);
    expect(state.taskOutcome?.status).toBe("resolved");
    state.approvalHistory = [{ requestId: "a", kind: "local-tool", provider: "fixture", approve: false }];
    await refreshAgentTaskOutcome(state);
    expect(state.taskOutcome?.status).toBe("denied");
  });
  it("continues using confirmed results without another mutation even if the model repeats the call", async () => {
    const { store, evidence } = await fixture();
    const state = await reconcileAgentToolExecution({ store, evidence, verifyEvidence: () => true });
    let calls = 0, mutations = 0;
    const model = { provider: "fixture", modelId: "fixture", capabilities: { tools: true }, generate: async () => ++calls === 1 ? { messages: [{ role: "assistant", parts: [{ type: "tool-call", toolCall: { id: "new-id", name: "mutate", input: evidence.input } }] }], finishReason: "tool-calls" } : { messages: [createTextMessage("assistant", "applied")], text: "applied", finishReason: "stop" } } as LanguageModel;
    const agent = createAgent({ store, model, maxSteps: 8, tools: { mutate: tool({ name: "mutate", schema: z.object({ operation_id: z.string() }), execute() { mutations++; return {}; } }) } });
    const result = await runAgent(agent, { state });
    expect(result.status).toBe("completed");
    expect(result.taskOutcome?.status).toBe("resolved");
    expect(result.outputText).toBe("applied");
    expect(mutations).toBe(0);
  });
});
