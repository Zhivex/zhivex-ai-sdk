import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { createSqliteAgentRunStore } from "../src/agent-store/sqlite.js";
import { legacyScopedKey, listStates, scopedKey } from "../src/agent-store/shared.js";
import type { AgentRunListOptions, AgentRunState, AgentStoreScope, SqliteDatabaseLike } from "../src/types.js";

const databases: DatabaseSync[] = [];
afterEach(() => { for (const db of databases.splice(0)) db.close(); });
const open = () => { const db = new DatabaseSync(":memory:"); databases.push(db); return db; };

const adapter = (db: DatabaseSync, reads: { sql: string; params: any[]; rows: number }[] = []): SqliteDatabaseLike => ({
  exec: sql => db.exec(sql),
  prepare: sql => {
    const statement = db.prepare(sql);
    return {
      run: (params: any = []) => statement.run(...params),
      get: (params: any = []) => statement.get(...params) as any,
      all: (params: any = []) => {
        const rows = statement.all(...params);
        reads.push({ sql, params, rows: rows.length });
        return rows as any;
      }
    };
  }
});

const state = (runId: string, extra: Partial<AgentRunState> = {}): AgentRunState => ({
  schemaVersion: 1, revision: 0, runId, provider: "fixture", modelId: "fixture", status: "completed",
  messages: [], steps: [], toolResults: [], pendingApprovals: [], currentStep: 0,
  maxSteps: 1, outputText: "", updatedAt: 10, ...extra
});
const insertRaw = (db: DatabaseSync, key: string, value: unknown) =>
  db.prepare("INSERT INTO zhivex_agent_runs VALUES (?, ?, ?)").run(key, typeof value === "string" ? value : JSON.stringify(value), 999_999);
const cursorOf = (value: unknown[]) => Buffer.from(JSON.stringify(value)).toString("base64url");

describe("indexed SQLite agent listings", () => {
  it("reads one bounded page through an index", async () => {
    const db = open();
    const reads: { sql: string; params: any[]; rows: number }[] = [];
    const scope = { tenantId: "target" };
    const store = createSqliteAgentRunStore({ db: adapter(db, reads) });
    const own = Array.from({ length: 8 }, (_, i) => state(`own-${i}`, { scope, agentId: "agent", parentRunId: "parent", updatedAt: i }));
    for (const item of own) await store.save(item);
    for (let i = 0; i < 100; i++) await store.save(state(`foreign-${i}`, { scope: { tenantId: "other" }, updatedAt: 100 + i }));
    reads.length = 0;

    const first = await store.list!({ limit: 3 }, scope);
    expect(first).toEqual(listStates(own, { limit: 3 }));
    const cases: [AgentRunListOptions, AgentStoreScope | undefined, string][] = [
      [{ limit: 3 }, undefined, "page_idx"],
      [{ limit: 3, cursor: first.nextCursor }, undefined, "page_idx"],
      [{ limit: 3, cursor: first.nextCursor }, scope, "scope_idx"],
      [{ limit: 3, statuses: ["completed"] }, undefined, "status_idx"],
      [{ limit: 3, agentId: "agent" }, undefined, "agent_idx"],
      [{ limit: 3, parentRunId: "parent" }, undefined, "parent_idx"]
    ];
    for (const [options, target, index] of cases) {
      reads.length = 0;
      await store.list!(options, target);
      expect(reads).toHaveLength(1);
      expect(reads[0]!.rows).toBeLessThanOrEqual(4);
      const plan = db.prepare(`EXPLAIN QUERY PLAN ${reads[0]!.sql}`).all(...reads[0]!.params).map(row => row.detail).join("\n");
      expect(plan).toContain(`zhivex_agent_runs_list_index_${index}`);
      expect(plan).not.toContain("TEMP B-TREE");
    }
  });

  it("matches the shared order and cursors across canonical and legacy rows", async () => {
    const db = open();
    const store = createSqliteAgentRunStore({ db: adapter(db) });
    const scopes = [undefined, { tenantId: "tenant" }, { tenantId: "tenant", userId: "*" },
      { tenantId: "tenant", namespace: "default" }, { tenantId: 't"\\\n😀\u0000', userId: "u\t", namespace: "n" }];
    const ids = ["z", "a", "A", "é", "\ue000", "😀", 'quote"\\\n', "nul\u0000a", "nul\u0000b", "\ud800"];
    const states = scopes.flatMap(scope => ids.map(runId => state(runId, scope ? { scope } : {})));
    for (const item of states) {
      if (item.scope === scopes[1] && !item.runId.includes("\ud800")) insertRaw(db, legacyScopedKey(item.scope, item.runId), item);
      else await store.save(item);
    }
    let cursor: string | undefined;
    let seen = 0;
    do {
      const page = await store.list!({ limit: 4, cursor });
      expect(page).toEqual(listStates(states, { limit: 4, cursor }));
      seen += page.items.length;
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toBe(states.length);
    for (const legacy of [cursorOf([10, "z"]), cursorOf([10, "z", ""]), cursorOf([10, "z", "\uffff"]), cursorOf([10.5, ""])]) {
      expect(await store.list!({ limit: 5, cursor: legacy })).toEqual(listStates(states, { limit: 5, cursor: legacy }));
    }
    for (const scope of scopes.slice(1)) {
      expect(await store.list!({ limit: 100 }, scope)).toEqual(listStates(states.filter(item => item.scope === scope), { limit: 100 }));
    }
  });

  it("applies every filter with the shared timestamp fallbacks", async () => {
    const scope = { tenantId: "filtered" };
    const store = createSqliteAgentRunStore({ db: adapter(open()), scope });
    const base = { scope, agentId: "agent", parentRunId: "parent" };
    const states = [
      state("match", { ...base, updatedAt: 15.5 }),
      state("old", { ...base, updatedAt: 5 }),
      state("new", { ...base, updatedAt: 25 }),
      state("other-agent", { ...base, agentId: "other", updatedAt: 16 }),
      state("other-parent", { ...base, parentRunId: "other", updatedAt: 16 }),
      state("running", { ...base, status: "running", updatedAt: 16 }),
      state("started-only", { scope, updatedAt: undefined, startedAt: 50 }),
      state("no-time", { scope, updatedAt: undefined })
    ].map(item => JSON.parse(JSON.stringify(item)) as AgentRunState);
    for (const item of states) await store.save(item);
    const filters: AgentRunListOptions[] = [
      { agentId: "agent", parentRunId: "parent", statuses: ["completed"], updatedAfter: 10, updatedBefore: 20 },
      { statuses: ["completed", "running", "running"] }, { statuses: [] }, { statuses: [1 as never] },
      { updatedBefore: 1 }, { updatedAfter: 15 }, { updatedBefore: Infinity }, { updatedAfter: Number.NaN },
      { agentId: null as never }, {}
    ];
    for (const options of filters) {
      for (const limit of [1, 50]) expect(await store.list!({ ...options, limit })).toEqual(listStates(states, { ...options, limit }));
    }
    expect(() => store.list!({ cursor: "invalid" })).toThrow(/cursor/);
    expect(() => store.list!({ limit: 0 })).toThrow(/limit/);
    expect(() => store.list!({}, { tenantId: "other" })).toThrow(/scope/);
  });

  it("tracks updates, claims, deletes and retention", async () => {
    const db = open();
    const store = createSqliteAgentRunStore({ db: adapter(db), history: "incremental" });
    const toolResults = [{ toolCallId: "t", toolName: "t", isError: false, output: "ok" }];
    await store.save(state("a", { status: "running", toolResults }));
    await store.save(state("a", { updatedAt: 20, toolResults }), { expectedRevision: 0 });
    await store.claimIdempotencyKey!({ ...state("b"), idempotencyKey: "key" });
    expect(db.prepare("SELECT COUNT(*) AS n FROM zhivex_agent_runs_list_index WHERE state = 0").get()).toEqual({ n: 0 });
    expect((await store.list!({ statuses: ["running"] })).items).toEqual([]);
    expect((await store.list!()).items.map(item => [item.runId, item.toolResults.length])).toEqual([["a", 1], ["b", 0]]);
    expect(await store.deleteExpired!({ before: 15 })).toBe(1);
    await store.delete!("a");
    expect(db.prepare("SELECT COUNT(*) AS n FROM zhivex_agent_runs_list_index").get()).toEqual({ n: 0 });
  });

  it("indexes existing rows and follows writes made outside the store", async () => {
    const db = open();
    db.exec("CREATE TABLE zhivex_agent_runs (run_id TEXT PRIMARY KEY, state_json TEXT NOT NULL, updated_at_ms INTEGER NOT NULL)");
    const states = Array.from({ length: 450 }, (_, i) => state(`run-${i}`, { updatedAt: i }));
    for (const item of states) insertRaw(db, scopedKey(undefined, item.runId), item);
    const store = createSqliteAgentRunStore({ db: adapter(db) });
    expect(await store.list!({ limit: 500 })).toEqual(listStates(states, { limit: 500 }));

    const key = scopedKey(undefined, "run-0");
    db.prepare("UPDATE zhivex_agent_runs SET state_json = ? WHERE run_id = ?").run(JSON.stringify(state("run-0", { updatedAt: 1000 })), key);
    expect((await store.list!({ limit: 1 })).items[0]!.runId).toBe("run-0");
    db.prepare("INSERT OR REPLACE INTO zhivex_agent_runs VALUES (?, ?, 1)").run(key, JSON.stringify(state("run-0", { status: "failed" })));
    expect((await store.list!({ statuses: ["failed"] })).items).toHaveLength(1);
    db.prepare("DELETE FROM zhivex_agent_runs WHERE run_id = ?").run(key);
    expect((await store.list!({ statuses: ["failed"] })).items).toEqual([]);

    // Reopening keeps the index; recreating the run table rebuilds it.
    expect((await createSqliteAgentRunStore({ db: adapter(db) }).list!({ limit: 500 })).items).toHaveLength(449);
    db.exec("DROP TABLE zhivex_agent_runs");
    expect((await createSqliteAgentRunStore({ db: adapter(db) }).list!()).items).toEqual([]);
  });

  it.each([undefined, "incremental"] as const)("reads readiness and the page from one snapshot (history=%s)", async history => {
    const root = mkdtempSync(join(tmpdir(), "sqlite-list-"));
    const file = join(root, "runs.db");
    const reader = new DatabaseSync(file);
    reader.exec("PRAGMA journal_mode=WAL");
    const writer = new DatabaseSync(file);
    try {
      const base = adapter(reader);
      let armed = false;
      const store = createSqliteAgentRunStore({ history, db: { exec: base.exec, prepare: sql => {
        const statement = base.prepare!(sql);
        return { ...statement, all: params => {
          if (armed) {
            armed = false;
            writer.prepare("UPDATE zhivex_agent_runs SET state_json = ? WHERE run_id = ?")
              .run(JSON.stringify(state("c", { updatedAt: 3, outputText: "external" })), scopedKey(undefined, "c"));
          }
          return statement.all!(params);
        } };
      } } });
      for (const [i, id] of ["a", "b", "c"].entries()) await store.save(state(id, { updatedAt: i + 1 }));
      armed = true;
      expect((await store.list!({ limit: 1 })).items.map(item => item.runId)).toEqual(["c"]);
      expect(armed).toBe(false);
      expect((await store.list!({ limit: 1 })).items[0]).toMatchObject({ runId: "c", outputText: "external" });
    } finally {
      reader.close(); writer.close(); rmSync(root, { recursive: true, force: true });
    }
  });

  it("keeps the scan behavior for rows the index cannot represent", async () => {
    const db = open();
    const store = createSqliteAgentRunStore({ db: adapter(db) });
    await store.save(state("ok"));
    insertRaw(db, "broken", "{not json");
    expect(() => store.list!()).toThrow(SyntaxError);
    db.prepare("UPDATE zhivex_agent_runs SET state_json = ? WHERE run_id = 'broken'").run(JSON.stringify({ ...state("odd"), agentId: null }));
    expect((await store.list!({ agentId: "x" })).items).toEqual([]);
    db.exec("DELETE FROM zhivex_agent_runs WHERE run_id = 'broken'");
    expect((await store.list!()).items.map(item => item.runId)).toEqual(["ok"]);
  });

  it("falls back to the scan when the driver does not expose the index", async () => {
    const db = open();
    const base = adapter(db);
    const limited: SqliteDatabaseLike = {
      exec: base.exec,
      prepare: sql => sql.includes("sqlite_master") ? { run: () => undefined, get: () => undefined, all: () => [] } : base.prepare!(sql)
    };
    const store = createSqliteAgentRunStore({ db: limited });
    await store.save(state("a"));
    expect(store.capabilities?.listing).toBe("scan");
    expect((await store.list!()).items.map(item => item.runId)).toEqual(["a"]);
  });
});
