import { descendingKeysetOrderSql, descendingKeysetPredicateSql, lookaheadLimit } from "../persistence-primitives.js";
import type { AgentRunListOptions, AgentRunState, AgentStoreScope, SqliteDatabaseLike, SqliteStatementLike } from "../types.js";
import { getRecordField, parseAgentRunListOptions, scopedKey } from "./shared.js";

const PENDING = 0;
const INDEXED = 1;
const UNINDEXABLE = 2;
const MAX_CACHED_STATEMENTS = 64;
const MAX_STATUS_FILTERS = 100;
const BACKFILL_BATCH = 200;

// Hexadecimal UTF-16 code units sort like JavaScript strings and keep NUL and
// unpaired surrogates intact across SQLite drivers.
const encode = (value: string): string => Buffer.from(value, "utf16le").swap16().toString("hex");
const scopeKey = (scope: AgentStoreScope): string => encode(JSON.stringify([scope.namespace ?? null, scope.tenantId, scope.userId ?? null]));

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const optional = (value: unknown, type: "string" | "number") => value === undefined || typeof value === type;

/** Returns the indexed projection, or undefined when only the in-memory scan is exact. */
const project = (json: unknown): unknown[] | undefined => {
  if (typeof json !== "string") return undefined;
  let state: unknown;
  try { state = JSON.parse(json); } catch { return undefined; }
  if (!isRecord(state)) return undefined;
  const { runId, status, scope, agentId, parentRunId, updatedAt, startedAt } = state;
  if (typeof runId !== "string" || typeof status !== "string" ||
      !optional(agentId, "string") || !optional(parentRunId, "string") ||
      !optional(updatedAt, "number") || !optional(startedAt, "number")) return undefined;
  if (scope !== undefined && (!isRecord(scope) || typeof scope.tenantId !== "string" ||
      !optional(scope.userId, "string") || !optional(scope.namespace, "string"))) return undefined;
  const current = state as unknown as AgentRunState;
  return [
    current.scope ? scopeKey(current.scope) : null,
    current.agentId === undefined ? null : encode(current.agentId),
    current.parentRunId === undefined ? null : encode(current.parentRunId),
    encode(current.status),
    current.updatedAt ?? current.startedAt ?? 0,
    current.updatedAt ?? 0,
    encode(current.runId),
    encode(scopedKey(current.scope, current.runId))
  ];
};

const supportsFilters = (options: AgentRunListOptions): boolean =>
  optional(options.agentId, "string") && optional(options.parentRunId, "string") &&
  [options.updatedAfter, options.updatedBefore].every(value => value === undefined || (typeof value === "number" && Number.isFinite(value))) &&
  (options.statuses === undefined || options.statuses === null ||
    (Array.isArray(options.statuses) && options.statuses.length <= MAX_STATUS_FILTERS));

/**
 * Derived listing index kept beside the run table, whose columns stay unchanged.
 * Triggers mark every inserted or updated run as pending. This store indexes its
 * own writes in the same transaction; rows from older SDK versions or direct SQL
 * are indexed by the next listing.
 * Returns undefined when the driver cannot support the index.
 */
export const sqliteListIndex = (
  db: SqliteDatabaseLike,
  prepare: (sql: string) => SqliteStatementLike,
  table: string
) => {
  const index = `${table}_list_index`;
  const triggers = ["insert", "update", "delete"].map(event => `${index}_${event}`);
  const order = "sort_time DESC, id_sort DESC, identity_key DESC";
  const columns = "scope_key, agent_key, parent_key, status_key, sort_time, updated_time, id_sort, identity_key";
  const write = <T>(work: () => T): T => {
    db.exec("SAVEPOINT zhivex_list_index");
    try {
      // Take the write lock before reading so a concurrent commit cannot
      // invalidate the snapshot halfway through.
      db.exec(`DELETE FROM ${table} WHERE 0`);
      const result = work();
      db.exec("RELEASE zhivex_list_index");
      return result;
    } catch (error) {
      db.exec("ROLLBACK TO zhivex_list_index");
      db.exec("RELEASE zhivex_list_index");
      throw error;
    }
  };

  const installedTriggers = () => {
    const row = prepare(`SELECT COUNT(*) AS installed FROM sqlite_master WHERE type = 'trigger' AND tbl_name = '${table}' COLLATE NOCASE AND name IN (${triggers.map(name => `'${name}'`).join(", ")}) COLLATE NOCASE`).get([]);
    return getRecordField(row, ["installed"]);
  };
  const installed = installedTriggers();
  if (typeof installed !== "number" && typeof installed !== "bigint") return undefined;

  if (Number(installed) !== triggers.length) {
    write(() => {
      db.exec(`CREATE TABLE IF NOT EXISTS ${index} (
        run_key TEXT PRIMARY KEY,
        state INTEGER NOT NULL DEFAULT ${PENDING},
        scope_key TEXT,
        agent_key TEXT,
        parent_key TEXT,
        status_key TEXT,
        sort_time REAL,
        updated_time REAL,
        id_sort TEXT,
        identity_key TEXT
      )`);
      db.exec(`CREATE INDEX IF NOT EXISTS ${index}_state_idx ON ${index} (state) WHERE state <> ${INDEXED}`);
      db.exec(`CREATE INDEX IF NOT EXISTS ${index}_page_idx ON ${index} (${order})`);
      db.exec(`CREATE INDEX IF NOT EXISTS ${index}_scope_idx ON ${index} (scope_key, ${order})`);
      db.exec(`CREATE INDEX IF NOT EXISTS ${index}_status_idx ON ${index} (status_key, ${order})`);
      db.exec(`CREATE INDEX IF NOT EXISTS ${index}_agent_idx ON ${index} (agent_key, ${order})`);
      db.exec(`CREATE INDEX IF NOT EXISTS ${index}_parent_idx ON ${index} (parent_key, ${order})`);
      // DELETE then INSERT, because an outer INSERT OR ... overrides the
      // conflict clause of statements inside a trigger.
      const markPending = `DELETE FROM ${index} WHERE run_key = NEW.run_id; INSERT INTO ${index} (run_key) VALUES (NEW.run_id);`;
      db.exec(`CREATE TRIGGER IF NOT EXISTS ${triggers[0]} AFTER INSERT ON ${table} BEGIN ${markPending} END`);
      db.exec(`CREATE TRIGGER IF NOT EXISTS ${triggers[1]} AFTER UPDATE ON ${table} BEGIN DELETE FROM ${index} WHERE run_key = OLD.run_id; ${markPending} END`);
      db.exec(`CREATE TRIGGER IF NOT EXISTS ${triggers[2]} AFTER DELETE ON ${table} BEGIN DELETE FROM ${index} WHERE run_key = OLD.run_id; END`);
      db.exec(`DELETE FROM ${index}`);
      db.exec(`INSERT INTO ${index} (run_key) SELECT run_id FROM ${table}`);
    });
  }

  const nextUnindexed = prepare(`SELECT state AS index_state FROM ${index} WHERE state <> ${INDEXED} ORDER BY state LIMIT 1`);
  const pending = prepare(`SELECT idx.run_key AS index_key, runs.state_json AS index_json FROM ${index} idx INNER JOIN ${table} runs ON runs.run_id = idx.run_key WHERE idx.state <> ${INDEXED} AND idx.state = ${PENDING} LIMIT ${BACKFILL_BATCH}`);
  const store = prepare(`UPDATE ${index} SET state = ${INDEXED}, ${columns.split(", ").map(column => `${column} = ?`).join(", ")} WHERE run_key = ?`);
  const reject = prepare(`UPDATE ${index} SET state = ${UNINDEXABLE} WHERE run_key = ?`);
  if (typeof pending.all !== "function") return undefined;

  const unindexedState = () => {
    const value = getRecordField(nextUnindexed.get([]), ["index_state", "indexState"]);
    return value === undefined ? INDEXED : Number(value);
  };

  const backfill = () => write(() => {
    for (;;) {
      const rows = pending.all!([]);
      for (const row of rows) record(getRecordField(row, ["index_key", "indexKey"]), getRecordField(row, ["index_json", "indexJson"]));
      if (rows.length < BACKFILL_BATCH) return;
    }
  });

  const statements = new Map<string, SqliteStatementLike>();
  const cached = (sql: string) => {
    let statement = statements.get(sql);
    if (!statement) {
      if (statements.size >= MAX_CACHED_STATEMENTS) statements.clear();
      statement = prepare(sql);
      statements.set(sql, statement);
    }
    return statement;
  };

  const record = (key: unknown, json: unknown) => {
    const values = project(json);
    if (values) store.run([...values, key]);
    else reject.run([key]);
  };

  return {
    /** Indexes a run written by the current transaction. */
    record,
    /** Indexes rows written outside this store. Call outside a read snapshot. */
    refresh() {
      if (unindexedState() === PENDING) backfill();
    },
    /**
     * Returns at most limit + 1 serialized states in listing order, or
     * undefined when the caller must use the in-memory scan. Call inside a
     * read snapshot so no entry becomes pending between the two queries.
     */
    select(options: AgentRunListOptions = {}, scope?: AgentStoreScope): string[] | undefined {
      const { limit, cursor } = parseAgentRunListOptions(options);
      if (!supportsFilters(options) || unindexedState() !== INDEXED) return undefined;
      const predicates: string[] = [];
      const params: unknown[] = [];
      const where = (predicate: string, ...values: unknown[]) => { predicates.push(predicate); params.push(...values); };
      if (scope) where("idx.scope_key = ?", scopeKey(scope));
      if (options.agentId !== undefined) where("idx.agent_key = ?", encode(options.agentId));
      if (options.parentRunId !== undefined) where("idx.parent_key = ?", encode(options.parentRunId));
      if (options.statuses?.length) {
        const statuses = [...new Set(options.statuses.filter(status => typeof status === "string"))];
        if (!statuses.length) return [];
        where(`idx.status_key IN (${statuses.map(() => "?").join(", ")})`, ...statuses.map(encode));
      }
      if (options.updatedAfter !== undefined) where("idx.updated_time > ?", options.updatedAfter);
      if (options.updatedBefore !== undefined) where("idx.updated_time < ?", options.updatedBefore);
      const keyset = ["idx.sort_time", "idx.id_sort", "idx.identity_key"];
      if (cursor) {
        if (cursor[2] === undefined) where(descendingKeysetPredicateSql(keyset.slice(0, 2), ["?", "?"]), cursor[0], encode(cursor[1]));
        else where(descendingKeysetPredicateSql(keyset, ["?", "?", "?"]), cursor[0], encode(cursor[1]), encode(cursor[2]));
      }
      // CROSS JOIN keeps the index as the outer loop, so SQLite walks it in
      // listing order and stops after one page.
      const sql = `SELECT runs.state_json FROM ${index} idx CROSS JOIN ${table} runs ON runs.run_id = idx.run_key
        ${predicates.length ? `WHERE ${predicates.join(" AND ")}` : ""}
        ORDER BY ${descendingKeysetOrderSql(keyset)} LIMIT ?`;
      return cached(sql).all!([...params, lookaheadLimit(limit)]).map(row => getRecordField(row, ["state_json", "stateJson"]) as string);
    }
  };
};
