import { describe, expect, it } from "vitest";
import { extractHistoryText, historyCheckpointBytes, restoreHistoryText } from "../src/agent-store/history.js";
import { ConflictError, createPostgresAgentRunStore, type AgentRunState } from "../src/index.js";
import {
  assertCompareAndSwap, assertRevision, canAcquireLease, decodePageCursor, descendingKeysetOrderSql,
  descendingKeysetPredicateSql, grantLease, holdsLease, keysetPage, lookaheadLimit, nextRevision,
  normalizeOffsetPage, normalizePageLimit, retryOptimisticWrite
} from "../src/persistence-primitives.js";

const state: AgentRunState = { schemaVersion: 1, revision: 0, runId: "run", provider: "mock", modelId: "mock", status: "running", messages: [], steps: [], toolResults: [], currentStep: 0, maxSteps: 5, outputText: "", pendingApprovals: [] };

describe("compare-and-swap primitives", () => {
  it("compares revisions and treats missing records as revision 0", () => {
    expect(() => assertRevision(undefined, undefined, "R")).not.toThrow();
    expect(() => assertRevision(undefined, 0, "R")).not.toThrow();
    expect(() => assertRevision({}, 0, "R")).not.toThrow();
    expect(() => assertRevision({ revision: 2 }, 1, "R")).toThrow(new ConflictError("R revision conflict."));
    expect(() => assertRevision(undefined, 0, "R", true)).toThrow(ConflictError);
    expect(() => assertCompareAndSwap(false, "R")).toThrow("R revision conflict.");
    expect(nextRevision(2)).toBe(3);
  });

  it("retries optimistic writes within a bound", async () => {
    expect(await retryOptimisticWrite(async (index) => index === 2 ? "done" : undefined, "R")).toBe("done");
    await expect(retryOptimisticWrite(async () => undefined, "R", 3)).rejects.toThrow("R revision conflict.");
  });
});

describe("lease primitives", () => {
  const lease = grantLease("a", 100, 50);
  it("grants, renews and expires leases", () => {
    expect(lease).toEqual({ ownerId: "a", expiresAt: 150 });
    expect(canAcquireLease(undefined, "b", 100)).toBe(true);
    expect(canAcquireLease(lease, "a", 100)).toBe(true);
    expect(canAcquireLease(lease, "b", 149)).toBe(false);
    expect(canAcquireLease(lease, "b", 150)).toBe(true);
    expect(holdsLease(lease, "a", 149)).toBe(true);
    expect(holdsLease(lease, "a", 150)).toBe(false);
    expect(holdsLease(lease, "b", 100)).toBe(false);
    expect(holdsLease(undefined, "a", 100)).toBe(false);
  });
});

describe("pagination primitives", () => {
  it("validates limits, offsets and cursors", () => {
    expect(normalizePageLimit(undefined)).toBe(50);
    expect(() => normalizePageLimit(1001)).toThrow("between 1 and 1000");
    expect(normalizeOffsetPage({}, "bad")).toEqual({ offset: 0, limit: 50 });
    expect(() => normalizeOffsetPage({ offset: -1 }, "bad")).toThrow("bad");
    expect(decodePageCursor(undefined, () => 1)).toBeUndefined();
    expect(decodePageCursor("7", Number)).toBe(7);
    expect(() => decodePageCursor("x", () => undefined)).toThrow("cursor");
    expect(() => decodePageCursor("x", JSON.parse)).toThrow("cursor");
  });

  it("builds keyset pages and SQL", () => {
    expect(lookaheadLimit(2)).toBe(3);
    expect(keysetPage([1, 2, 3], 2, String, (n) => n * 10)).toEqual({ items: [10, 20], nextCursor: "2" });
    expect(keysetPage([1, 2], 2, String, (n) => n)).toEqual({ items: [1, 2] });
    expect(descendingKeysetPredicateSql(["a", "b"], ["?", "?"])).toBe("(a, b) < (?, ?)");
    expect(descendingKeysetOrderSql(["a", "b"])).toBe("a DESC, b DESC");
  });
});

describe("incremental history", () => {
  it("extracts and restores long text", () => {
    const value = { list: ["long text", "x"], nested: { text: "long text" } };
    const encoded = extractHistoryText(value, 4, () => "d");
    expect(encoded.value).toEqual({ list: [null, "x"], nested: { text: null } });
    expect(restoreHistoryText(encoded, () => "long text")).toEqual(value);
  });

  it("keeps the default PostgreSQL store on snapshots and rejects incremental rows", async () => {
    const statements: string[] = [];
    const row = { state_json: { ...state, checkpointHistory: { version: 1 } } };
    const store = createPostgresAgentRunStore({ client: { query: (sql) => { statements.push(sql); return { rows: sql.startsWith("SELECT") ? [row as any] : [] }; } } });
    expect(store.loadHistory).toBeUndefined();
    await expect(store.load("run")).rejects.toThrow("requires incremental history");
    expect(statements.some((sql) => sql.includes("_history"))).toBe(false);
  });

  it("validates PostgreSQL history pages before querying and measures checkpoints like SQLite", async () => {
    const store = createPostgresAgentRunStore({ history: "incremental", client: { query: () => { throw new Error("unexpected query"); } } });
    await expect(store.loadHistory!("run", { field: "steps", limit: 0 })).rejects.toThrow("Invalid agent history page.");
    const large = { ...state, toolResults: [{ toolCallId: "c", toolName: "t", isError: false, output: "x".repeat(10_000) }] };
    expect(store.checkpointBytes!(large)).toBe(historyCheckpointBytes(large));
    expect(store.checkpointBytes!(large)).toBeLessThan(1_000);
  });
});

describe("PostgreSQL history planning", () => {
  // Minimal in-memory stand-in for the statements used by load() and save().
  // Real SQL semantics are covered by agent-postgres-history.integration.test.ts.
  const fakeDatabase = () => {
    let checkpoint: any;
    const rows = new Map<string, any>();
    const writes: any[] = [];
    const control = { rejectNext: false };
    const client = {
      query(sql: string, params: readonly any[] = []) {
        if (sql.startsWith("WITH saved_run")) {
          const [, next, , payload, lineage, seq] = params;
          const marker = checkpoint?.checkpointHistory;
          const applies = sql.includes("INSERT INTO zhivex_agent_runs ")
            ? !checkpoint
            : Boolean(checkpoint) && (marker ? marker.lineage === lineage && String(marker.seq) === seq : sql.includes("IS NULL"));
          if (!applies || control.rejectNext) { control.rejectNext = false; return { rows: [] }; }
          checkpoint = structuredClone(next);
          writes.push(payload);
          for (const row of payload.rows) rows.set(`${row.field}:${row.field === "blob" ? row.digest : row.ordinal}`, { ...structuredClone(row), seq: payload.seq });
          for (const { field, total } of payload.trim) for (const [id, row] of rows) if (row.field === field && row.ordinal >= total) rows.delete(id);
          if (payload.collect) for (const [id, row] of rows) if (row.field === "blob" && !payload.live.includes(row.digest)) rows.delete(id);
          return { rows: [{ run_id: params[0] }] };
        }
        if (!checkpoint || !sql.includes("history_json")) return { rows: checkpoint && sql.startsWith("SELECT") ? [{ state_json: checkpoint }] : [] };
        let selected = [...rows.values()].map(({ seq, ...row }) => ({ ...structuredClone(row), seq }));
        if (sql.includes("WITH runs")) {
          const page = selected.filter((row) => row.field === params[1] && row.ordinal >= params[2] && row.ordinal < params[3]);
          selected = [...page, ...selected.filter((row) => row.field === "blob")];
        } else if (sql.includes("'refs',")) {
          selected = selected.map(({ entry, ...row }) => ({ ...row, refs: (entry.refs ?? []).map((ref: any) => ref.digest) }));
        } else if (params[1] === checkpoint.checkpointHistory?.lineage) {
          selected = selected.filter((row) => row.seq > params[2]);
        }
        return { rows: [{ state_json: structuredClone(checkpoint), history_json: selected }] };
      }
    };
    return { writes, rows, control, open: () => createPostgresAgentRunStore({ client, history: "incremental" }) };
  };
  const withResults = (count: number, seed = "a"): AgentRunState => ({
    ...state, toolResults: Array.from({ length: count }, (_, i) => ({ toolCallId: `c${i}`, toolName: "t", isError: false, output: { b: 1, a: [`${seed}${i}`.repeat(1_000)] } }))
  });

  it("sends deltas, reuses confirmed history and retries moved bases", async () => {
    const db = fakeDatabase();
    const store = db.open();
    expect(await store.load("run")).toBeUndefined();
    await store.save(withResults(2));
    await store.save(withResults(3), { expectedRevision: 0 });
    expect(db.writes[1].rows).toHaveLength(2);
    const observer = db.open();
    expect((await observer.load("run"))!.toolResults).toEqual(withResults(3).toolResults);
    await db.open().save(withResults(1), { expectedRevision: 1 });
    expect(db.writes[2]).toMatchObject({ rows: [], collect: true });
    expect((await observer.load("run"))!.toolResults).toEqual(withResults(1).toolResults);
    await expect(store.save(withResults(4), { expectedRevision: 1 })).rejects.toThrow(ConflictError);
    db.control.rejectNext = true;
    await store.save(withResults(2, "z"));
    expect(await store.loadHistory!("run", { field: "toolResults", offset: 1 })).toEqual(withResults(2, "z").toolResults.slice(1));
    for (const [id, row] of db.rows) if (row.field === "blob") db.rows.delete(id);
    await expect(db.open().load("run")).rejects.toThrow("missing or corrupt");
  });
});
