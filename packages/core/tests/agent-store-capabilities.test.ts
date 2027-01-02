import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  createFileAgentRunStore, createInMemoryAgentRunStore, createPostgresAgentRunStore, createSqliteAgentRunStore,
  type AgentRunStore, type AgentRunStoreCapabilities, type SqliteDatabaseLike
} from "../src/index.js";

let directory: string;
const db = new DatabaseSync(":memory:");
const sqlite: SqliteDatabaseLike = {
  exec: sql => db.exec(sql),
  prepare: sql => {
    const statement = db.prepare(sql);
    return { run: (p: any = []) => statement.run(...p), get: (p: any = []) => statement.get(...p) as any, all: (p: any = []) => statement.all(...p) as any };
  }
};
beforeAll(async () => { directory = await mkdtemp(join(tmpdir(), "store-capabilities-")); });
afterAll(async () => { db.close(); await rm(directory, { recursive: true, force: true }); });

const shared = { compareAndSwap: true, idempotency: true, leases: true, toolJournal: true, reconciliation: true, retention: true, history: "snapshot" } as const;

it("declares the guarantees of every built-in store", () => {
  const cases: [AgentRunStore, AgentRunStoreCapabilities][] = [
    [createInMemoryAgentRunStore(), { ...shared, durable: false, coordination: "process", listing: "scan" }],
    [createFileAgentRunStore({ directory }), { ...shared, durable: true, coordination: "process", listing: "scan" }],
    [createSqliteAgentRunStore({ db: sqlite }), { ...shared, durable: true, coordination: "host", listing: "indexed" }],
    [createSqliteAgentRunStore({ db: sqlite, history: "incremental" }), { ...shared, durable: true, coordination: "host", listing: "indexed", history: "incremental" }],
    [createPostgresAgentRunStore({ client: { query: () => ({ rows: [] }) } }), { ...shared, durable: true, coordination: "cluster", listing: "indexed" }],
    [createPostgresAgentRunStore({ client: { query: () => ({ rows: [] }) }, history: "incremental" }), { ...shared, durable: true, coordination: "cluster", listing: "indexed", history: "incremental" }]
  ];
  for (const [store, expected] of cases) {
    expect(store.capabilities).toEqual(expected);
    expect(Object.isFrozen(store.capabilities)).toBe(true);
    // Declared capabilities must agree with the methods the runtime inspects.
    expect(Boolean(store.claimIdempotencyKey)).toBe(expected.idempotency);
    expect(Boolean(store.acquireLease && store.renewLease && store.releaseLease)).toBe(expected.leases);
    expect(Boolean(store.claimToolExecution && store.completeToolExecution && store.loadToolExecution)).toBe(expected.toolJournal);
    expect(Boolean(store.reconciliationFencing && store.listToolCalls)).toBe(expected.reconciliation);
    expect(Boolean(store.list)).toBe(expected.listing !== "none");
    expect(Boolean(store.deleteExpired)).toBe(expected.retention);
    expect(Boolean(store.loadHistory && store.checkpointBytes)).toBe(expected.history === "incremental");
  }
});

it("keeps the descriptor optional for custom stores", async () => {
  const custom: AgentRunStore = { load: () => undefined, save: () => undefined };
  expect(custom.capabilities).toBeUndefined();
  expect(await custom.load("run")).toBeUndefined();
});
