import { canAcquireLease, grantLease, holdsLease } from "../persistence-primitives.js";
import { assertSnapshotCheckpoint, historyCheckpointBytes, type HistoryCheckpoint, type HistoryPage } from "./history.js";
import { sqliteHistory } from "./sqlite-history.js";
import { sqliteListIndex } from "./sqlite-list-index.js";
import { normalizeAgentRunState } from "../agent-state.js";
import { ConflictError, ValidationError } from "../errors.js";
import type {
  AgentMemoryContext,
  AgentMemoryStore,
  AgentRunLease,
  AgentRunPage,
  AgentRunState,
  AgentRunStore,
  AgentStoreScope,
  AgentToolCallJournalEntry,
  ModelMessage,
  SqliteAgentMemoryStoreOptions,
  SqliteAgentRunStoreOptions,
  SqliteDatabaseLike,
  SqliteStatementLike
} from "../types.js";
import {
  validateIdentifier,
  builtInStoreCapabilities,
  scopedKey,
  legacyScopedKey,
  matchesRun,
  matchesScope,
  resolveScope,
  getRecordField,
  assertExpectedRevision,
  assertLeaseOwner,
  leaseFromRow,
  nextStoredState,
  listStates,
  validateLeaseOptions,
  assertJournalRevision,
  nextJournalEntry,
  defaultMemoryKey,
  legacyDefaultMemoryKey,
  encodeAgentMemory,
  decodeAgentMemory,
  LEGACY_MEMORY_MIGRATION_MESSAGE,
  defaultMemoryMessages
} from "./shared.js";

const mutationCount = (result: unknown): number | undefined => {
  if (!result || typeof result !== "object") return undefined;
  const record = result as { changes?: unknown; rowCount?: unknown };
  const value = record.changes ?? record.rowCount;
  return typeof value === "number" ? value : undefined;
};

const prepareSqliteStatement = <TResult extends Record<string, unknown>>(
  db: SqliteDatabaseLike,
  sql: string
): SqliteStatementLike<TResult> => {
  if (typeof db.prepare === "function") {
    return db.prepare<TResult>(sql);
  }

  if (typeof db.query === "function") {
    return db.query<TResult>(sql);
  }

  throw new ValidationError('The "db" option must expose either a "prepare()" or "query()" method.');
};

const initializeSqliteTable = (db: SqliteDatabaseLike, sql: string) => {
  db.exec(sql);
};

export const createSqliteAgentRunStore = (options: SqliteAgentRunStoreOptions): AgentRunStore => {
  const tableName = validateIdentifier(options.tableName ?? "zhivex_agent_runs", "tableName");
  const idempotencyTableName = `${tableName}_idempotency`;
  const parentTableName = `${tableName}_parents`;
  const leaseTableName = `${tableName}_leases`;
  const journalTableName = `${tableName}_tool_journal`;
  const history = options.history === "incremental" ? sqliteHistory(options.db, tableName) : undefined;
  const dbKey = (value: string, scope?: AgentStoreScope) => scopedKey(resolveScope(options.scope, scope), value);
  initializeSqliteTable(
    options.db,
    `CREATE TABLE IF NOT EXISTS ${tableName} (
      run_id TEXT PRIMARY KEY,
      state_json TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    )`
  );
  initializeSqliteTable(options.db, `CREATE INDEX IF NOT EXISTS ${tableName}_updated_idx ON ${tableName} (updated_at_ms, run_id)`);
  initializeSqliteTable(options.db, `CREATE TABLE IF NOT EXISTS ${leaseTableName} (
    run_key TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    expires_at_ms INTEGER NOT NULL
  )`);
  initializeSqliteTable(options.db, `CREATE INDEX IF NOT EXISTS ${leaseTableName}_expiry_idx ON ${leaseTableName} (expires_at_ms)`);
  initializeSqliteTable(options.db, `CREATE TABLE IF NOT EXISTS ${journalTableName} (
    run_key TEXT NOT NULL,
    tool_call_id TEXT NOT NULL,
    entry_json TEXT NOT NULL,
    revision INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    PRIMARY KEY (run_key, tool_call_id)
  )`);
  initializeSqliteTable(options.db, `CREATE INDEX IF NOT EXISTS ${journalTableName}_run_idx ON ${journalTableName} (run_key, updated_at_ms)`);
  initializeSqliteTable(
    options.db,
    `CREATE TABLE IF NOT EXISTS ${idempotencyTableName} (
      idempotency_key TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    )`
  );
  initializeSqliteTable(
    options.db,
    `CREATE TABLE IF NOT EXISTS ${parentTableName} (
      run_id TEXT PRIMARY KEY,
      parent_run_id TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    )`
  );

  initializeSqliteTable(options.db, `CREATE INDEX IF NOT EXISTS ${parentTableName}_parent_idx ON ${parentTableName} (parent_run_id, updated_at_ms)`);

  const loadStatement = prepareSqliteStatement<{ state_json?: string; stateJson?: string }>(
    options.db,
    `SELECT state_json FROM ${tableName} WHERE run_id = ?`
  );
  const saveStatement = prepareSqliteStatement(options.db, `
    INSERT INTO ${tableName} (run_id, state_json, updated_at_ms)
    VALUES (?, ?, ?)
    ON CONFLICT(run_id) DO UPDATE SET
      state_json = excluded.state_json,
      updated_at_ms = excluded.updated_at_ms
  `);
  const insertRunStatement = prepareSqliteStatement(options.db, `
    INSERT INTO ${tableName} (run_id, state_json, updated_at_ms)
    VALUES (?, ?, ?)
    ON CONFLICT(run_id) DO NOTHING
  `);
  const deleteStatement = prepareSqliteStatement(options.db, `DELETE FROM ${tableName} WHERE run_id = ?`);
  const findIdempotencyStatement = prepareSqliteStatement<{ state_json?: string; stateJson?: string }>(
    options.db,
    `SELECT runs.state_json
     FROM ${tableName} runs
     INNER JOIN ${idempotencyTableName} keys ON keys.run_id = runs.run_id
     WHERE keys.idempotency_key = ?`
  );
  const saveIdempotencyStatement = prepareSqliteStatement(options.db, `
    INSERT INTO ${idempotencyTableName} (idempotency_key, run_id, updated_at_ms)
    VALUES (?, ?, ?)
    ON CONFLICT(idempotency_key) DO NOTHING
  `);
  const deleteOrphanIdempotencyStatement = prepareSqliteStatement(options.db, `
    DELETE FROM ${idempotencyTableName}
    WHERE idempotency_key = ?
      AND NOT EXISTS (
        SELECT 1 FROM ${tableName} runs WHERE runs.run_id = ${idempotencyTableName}.run_id
      )
  `);
  const deleteIdempotencyStatement = prepareSqliteStatement(options.db, `DELETE FROM ${idempotencyTableName} WHERE run_id = ?`);
  const findParentStatement = prepareSqliteStatement<{ state_json?: string; stateJson?: string }>(
    options.db,
    `SELECT runs.state_json
     FROM ${tableName} runs
     INNER JOIN ${parentTableName} parents ON parents.run_id = runs.run_id
     WHERE parents.parent_run_id = ?`
  );
  const saveParentStatement = prepareSqliteStatement(options.db, `
    INSERT INTO ${parentTableName} (run_id, parent_run_id, updated_at_ms)
    VALUES (?, ?, ?)
    ON CONFLICT(run_id) DO UPDATE SET
      parent_run_id = excluded.parent_run_id,
      updated_at_ms = excluded.updated_at_ms
  `);
  const deleteParentStatement = prepareSqliteStatement(options.db, `DELETE FROM ${parentTableName} WHERE run_id = ?`);
  const listStatement = prepareSqliteStatement<{ state_json?: string; stateJson?: string }>(options.db, `SELECT state_json FROM ${tableName}`);
  const loadLeaseStatement = prepareSqliteStatement<{ owner_id?: string; ownerId?: string; expires_at_ms?: number; expiresAtMs?: number }>(options.db, `SELECT owner_id, expires_at_ms FROM ${leaseTableName} WHERE run_key = ?`);
  const saveLeaseStatement = prepareSqliteStatement(options.db, `INSERT INTO ${leaseTableName} (run_key, run_id, owner_id, expires_at_ms) VALUES (?, ?, ?, ?) ON CONFLICT(run_key) DO UPDATE SET owner_id = excluded.owner_id, expires_at_ms = excluded.expires_at_ms`);
  const deleteLeaseStatement = prepareSqliteStatement(options.db, `DELETE FROM ${leaseTableName} WHERE run_key = ? AND owner_id = ?`);
  const deleteRunLeaseStatement = prepareSqliteStatement(options.db, `DELETE FROM ${leaseTableName} WHERE run_key = ?`);
  const deleteRunJournalStatement = prepareSqliteStatement(options.db, `DELETE FROM ${journalTableName} WHERE run_key = ?`);
  const loadJournalStatement = prepareSqliteStatement<{ entry_json?: string; entryJson?: string }>(options.db, `SELECT entry_json FROM ${journalTableName} WHERE run_key = ? AND tool_call_id = ?`);
  const listJournalStatement = prepareSqliteStatement<{ entry_json?: string; entryJson?: string }>(options.db, `SELECT entry_json FROM ${journalTableName} WHERE run_key = ? ORDER BY updated_at_ms, tool_call_id`);
  const insertJournalStatement = prepareSqliteStatement(options.db, `INSERT INTO ${journalTableName} (run_key, tool_call_id, entry_json, revision, updated_at_ms) VALUES (?, ?, ?, ?, ?) ON CONFLICT(run_key, tool_call_id) DO NOTHING`);
  const saveJournalStatement = prepareSqliteStatement(options.db, `INSERT INTO ${journalTableName} (run_key, tool_call_id, entry_json, revision, updated_at_ms) VALUES (?, ?, ?, ?, ?) ON CONFLICT(run_key, tool_call_id) DO UPDATE SET entry_json = excluded.entry_json, revision = excluded.revision, updated_at_ms = excluded.updated_at_ms`);

  const listIndex = typeof listStatement.all === "function"
    ? sqliteListIndex(options.db, sql => prepareSqliteStatement(options.db, sql), tableName)
    : undefined;

  const physicalKey = (runId: string, scope?: AgentStoreScope): string => {
    const targetScope = resolveScope(options.scope, scope);
    const canonical = dbKey(runId, scope);
    for (const key of [canonical, legacyScopedKey(targetScope, runId)]) {
      const json = getRecordField(loadStatement.get([key]), ["state_json", "stateJson"]);
      if (typeof json === "string") {
        if (matchesRun(JSON.parse(json) as AgentRunState, runId, targetScope)) return key;
        if (key === canonical) throw new ConflictError("Canonical agent key is occupied by a different legacy identity; migrate that identity before writing.");
      }
    }
    return canonical;
  };
  const deserialize = (json: string): AgentRunState => {
    const state = JSON.parse(json) as HistoryCheckpoint;
    if (!history) assertSnapshotCheckpoint(state);
    return normalizeAgentRunState(history ? history.hydrate(physicalKey(state.runId, state.scope), state) : state);
  };
  const serialize = (state: AgentRunState) => JSON.stringify(history ? history.save(physicalKey(state.runId, state.scope), state) : state);
  // A checkpoint and its history must be read from the same WAL snapshot,
  // including when another process commits a new revision during hydration.
  const readSnapshot = <T>(read: () => T, required = Boolean(history)): T => {
    if (!required) return read();
    options.db.exec("SAVEPOINT zhivex_history_read");
    try {
      const result = read();
      options.db.exec("RELEASE zhivex_history_read");
      return result;
    } catch (error) {
      options.db.exec("ROLLBACK TO zhivex_history_read");
      options.db.exec("RELEASE zhivex_history_read");
      throw error;
    }
  };

  const loadLease = (runId: string, scope?: AgentStoreScope): AgentRunLease | undefined =>
    leaseFromRow(runId, loadLeaseStatement.get([physicalKey(runId, scope)]));

  const findByIdempotencyKey = (idempotencyKey: string, scope?: AgentStoreScope): AgentRunState | undefined => {
    const targetScope = resolveScope(options.scope, scope);
    for (const key of [dbKey(idempotencyKey, scope), legacyScopedKey(targetScope, idempotencyKey)]) {
      const json = getRecordField(findIdempotencyStatement.get([key]), ["state_json", "stateJson"]);
      if (typeof json !== "string") continue;
      const state = JSON.parse(json) as AgentRunState;
      if (state.idempotencyKey === idempotencyKey && matchesScope(state.scope, targetScope)) return deserialize(json);
      if (key === dbKey(idempotencyKey, scope)) throw new ConflictError("Canonical idempotency key is occupied by a different legacy identity; migrate that index before writing.");
    }
    return undefined;
  };

  return {
    capabilities: builtInStoreCapabilities({ durable: true, coordination: "host", listing: listIndex ? "indexed" : "scan", history: history ? "incremental" : "snapshot" }),
    reconciliationFencing: true,
    ...(history ? {
      checkpointBytes: historyCheckpointBytes,
      loadHistory: (runId: string, page: HistoryPage, scope?: AgentStoreScope) =>
        readSnapshot(() => {
          const key = physicalKey(runId, scope);
          const values = history.page(key, page.field, page.offset ?? 0, page.limit ?? 50).map(row => row.value);
          const row = loadStatement.get([key]);
          const json = getRecordField(row, ["state_json", "stateJson"]);
          if (typeof json !== "string") return [];
          const checkpoint = JSON.parse(json) as HistoryCheckpoint;
          return checkpoint.checkpointHistory ? values : (normalizeAgentRunState(checkpoint)[page.field] ?? []).slice(page.offset ?? 0, (page.offset ?? 0) + (page.limit ?? 50));
        })
    } : {}),
    load(runId, scope) {
      return readSnapshot(() => {
        const row = loadStatement.get([physicalKey(runId, scope)]);
        const stateJson = getRecordField(row, ["state_json", "stateJson"]);
        if (typeof stateJson !== "string") return undefined;
        const state = deserialize(stateJson);
        return matchesRun(state, runId, resolveScope(options.scope, scope)) ? state : undefined;
      });
    },
    findByIdempotencyKey(idempotencyKey, scope) {
      return readSnapshot(() => findByIdempotencyKey(idempotencyKey, scope));
    },
    findByParentRunId(parentRunId, scope) {
      return readSnapshot(() => {
        const targetScope = resolveScope(options.scope, scope);
        const states = new Map<string, AgentRunState>();
        for (const key of [dbKey(parentRunId, scope), legacyScopedKey(targetScope, parentRunId)]) {
          const rows = findParentStatement.all?.([key]) ?? [findParentStatement.get([key])];
          for (const row of rows) {
            const json = getRecordField(row, ["state_json", "stateJson"]);
            if (typeof json !== "string") continue;
            const state = JSON.parse(json) as AgentRunState;
            if (state.parentRunId === parentRunId && matchesScope(state.scope, targetScope)) states.set(state.runId, deserialize(json));
          }
        }
        return [...states.values()];
      });
    },
    claimIdempotencyKey(state) {
      options.db.exec("BEGIN IMMEDIATE");
      try {
        const scope = resolveScope(options.scope, state.scope);
        const existingState = findByIdempotencyKey(state.idempotencyKey, scope);
        if (existingState) {
          options.db.exec("COMMIT");
          return { claimed: false, state: existingState };
        }

        const normalized = normalizeAgentRunState({ ...state, ...(scope ? { scope } : {}) });
        const updatedAt = Date.now();
        const runKey = physicalKey(normalized.runId, scope);
        const inserted = insertRunStatement.run([runKey, serialize(normalized), updatedAt]);
        const storedJson = getRecordField(loadStatement.get([runKey]), ["state_json", "stateJson"]);
        const stored = typeof storedJson === "string" ? deserialize(storedJson) : undefined;
        if (
          mutationCount(inserted) === 0 ||
          !stored ||
          stored.runId !== normalized.runId ||
          stored.idempotencyKey !== normalized.idempotencyKey
        ) {
          throw new ConflictError("Agent run identity already exists.");
        }
        listIndex?.record(runKey, storedJson);
        const idempotencyKey = dbKey(state.idempotencyKey, scope);
        let idempotencyInsert = saveIdempotencyStatement.run([idempotencyKey, runKey, updatedAt]);
        if (mutationCount(idempotencyInsert) === 0) {
          deleteOrphanIdempotencyStatement.run([idempotencyKey]);
          idempotencyInsert = saveIdempotencyStatement.run([idempotencyKey, runKey, updatedAt]);
        }
        if (mutationCount(idempotencyInsert) === 0) {
          throw new ConflictError("Agent run identity already exists.");
        }
        if (normalized.parentRunId) {
          saveParentStatement.run([physicalKey(normalized.runId, scope), dbKey(normalized.parentRunId, scope), updatedAt]);
        }
        options.db.exec("COMMIT");
        return { claimed: true, state: normalized };
      } catch (error) {
        options.db.exec("ROLLBACK");
        throw error;
      }
    },
    save(state, saveOptions) {
      options.db.exec("BEGIN IMMEDIATE");
      try {
        const scope = resolveScope(options.scope, state.scope);
        assertLeaseOwner(loadLease(state.runId, scope), saveOptions?.leaseOwnerId);
        const currentRow = loadStatement.get([physicalKey(state.runId, scope)]);
        const currentJson = getRecordField(currentRow, ["state_json", "stateJson"]);
        const current = typeof currentJson === "string"
          ? JSON.parse(currentJson) as AgentRunState
          : undefined;
        assertExpectedRevision(current, saveOptions?.expectedRevision);

        const normalized = nextStoredState(state, saveOptions);
        if (normalized.idempotencyKey) {
          const owner = findByIdempotencyKey(normalized.idempotencyKey, scope);
          if (owner && owner.runId !== normalized.runId) {
            throw new ConflictError("AgentRunState idempotency key conflict.");
          }
        }

        const updatedAt = Date.now();
        const stored = { ...normalized, ...(scope ? { scope } : {}) };
        const storedKey = physicalKey(normalized.runId, scope);
        const storedJson = serialize(stored);
        saveStatement.run([storedKey, storedJson, updatedAt]);
        listIndex?.record(storedKey, storedJson);
        if (normalized.idempotencyKey) {
          saveIdempotencyStatement.run([dbKey(normalized.idempotencyKey, scope), physicalKey(normalized.runId, scope), updatedAt]);
        }
        deleteParentStatement.run([physicalKey(normalized.runId, scope)]);
        if (normalized.parentRunId) {
          saveParentStatement.run([physicalKey(normalized.runId, scope), dbKey(normalized.parentRunId, scope), updatedAt]);
        }
        options.db.exec("COMMIT");
      } catch (error) {
        options.db.exec("ROLLBACK");
        throw error;
      }
    },
    delete(runId, scope) {
      const key = physicalKey(runId, scope);
      options.db.exec("BEGIN IMMEDIATE");
      try {
        deleteStatement.run([key]);
        deleteIdempotencyStatement.run([key]);
        deleteParentStatement.run([key]);
        deleteRunLeaseStatement.run([key]);
        deleteRunJournalStatement.run([key]);
        history?.delete(key);
        options.db.exec("COMMIT");
      } catch (error) {
        options.db.exec("ROLLBACK");
        throw error;
      }
    },
    list(listOptions, scope) {
      listIndex?.refresh();
      // Index readiness and page selection must observe the same commit.
      return readSnapshot(() => {
        const targetScope = resolveScope(options.scope, scope);
        const selected = listIndex?.select(listOptions, targetScope);
        const rows = selected ? selected.map(state_json => ({ state_json })) : listStatement.all?.([]) ?? [];
        const states = rows.flatMap((row) => {
          const value = getRecordField(row, ["state_json", "stateJson"]);
          if (typeof value !== "string") return [];
          const state = JSON.parse(value) as AgentRunState;
          return !targetScope || matchesScope(state.scope, targetScope) ? [state] : [];
        });
        return listStates(states, listOptions, state => deserialize(JSON.stringify(state)));
      }, Boolean(history || listIndex));
    },
    deleteExpired(retention, scope) {
      const page = this.list?.({ statuses: retention.statuses, updatedBefore: retention.before, limit: retention.limit ?? 1_000 }, scope) as AgentRunPage;
      for (const state of page.items) this.delete?.(state.runId, state.scope);
      return page.items.length;
    },
    acquireLease(runId, leaseOptions, scope) {
      validateLeaseOptions(leaseOptions);
      const now = leaseOptions.now ?? Date.now();
      const key = physicalKey(runId, scope);
      options.db.exec("BEGIN IMMEDIATE");
      try {
        const row = loadLeaseStatement.get([key]);
        const owner = getRecordField(row, ["owner_id", "ownerId"]);
        const expiry = getRecordField(row, ["expires_at_ms", "expiresAtMs"]);
        if (typeof owner === "string" && typeof expiry === "number" && !canAcquireLease({ ownerId: owner, expiresAt: expiry }, leaseOptions.ownerId, now)) {
          options.db.exec("COMMIT");
          return undefined;
        }
        const lease = { runId, ...grantLease(leaseOptions.ownerId, now, leaseOptions.ttlMs) };
        saveLeaseStatement.run([key, runId, lease.ownerId, lease.expiresAt]);
        options.db.exec("COMMIT");
        return lease;
      } catch (error) {
        options.db.exec("ROLLBACK");
        throw error;
      }
    },
    renewLease(runId, leaseOptions, scope) {
      validateLeaseOptions(leaseOptions);
      const now = leaseOptions.now ?? Date.now();
      const key = physicalKey(runId, scope);
      options.db.exec("BEGIN IMMEDIATE");
      try {
        const row = loadLeaseStatement.get([key]);
        const owner = getRecordField(row, ["owner_id", "ownerId"]);
        const expiry = getRecordField(row, ["expires_at_ms", "expiresAtMs"]);
        if (typeof owner !== "string" || typeof expiry !== "number" || !holdsLease({ ownerId: owner, expiresAt: expiry }, leaseOptions.ownerId, now)) {
          options.db.exec("COMMIT");
          return undefined;
        }
        const lease = { runId, ...grantLease(leaseOptions.ownerId, now, leaseOptions.ttlMs) };
        saveLeaseStatement.run([key, runId, lease.ownerId, lease.expiresAt]);
        options.db.exec("COMMIT");
        return lease;
      } catch (error) {
        options.db.exec("ROLLBACK");
        throw error;
      }
    },
    releaseLease(runId, ownerId, scope) {
      const key = physicalKey(runId, scope);
      options.db.exec("BEGIN IMMEDIATE");
      try {
        const row = loadLeaseStatement.get([key]);
        if (getRecordField(row, ["owner_id", "ownerId"]) !== ownerId) {
          options.db.exec("COMMIT");
          return false;
        }
        deleteLeaseStatement.run([key, ownerId]);
        options.db.exec("COMMIT");
        return true;
      } catch (error) {
        options.db.exec("ROLLBACK");
        throw error;
      }
    },
    loadToolCall(runId, toolCallId, scope) {
      const row = loadJournalStatement.get([physicalKey(runId, scope), toolCallId]);
      const value = getRecordField(row, ["entry_json", "entryJson"]);
      const entry = typeof value === "string" ? JSON.parse(value) as AgentToolCallJournalEntry : undefined;
      if (entry && (!matchesRun(entry, runId, resolveScope(options.scope, scope)) || entry.toolCallId !== toolCallId)) throw new ConflictError("Persisted journal identity cannot be verified; reconcile or migrate before executing the tool.");
      return entry;
    },
    loadToolExecution(runId, toolCallId, scope) {
      return this.loadToolCall?.(runId, toolCallId, scope);
    },
    listToolCalls(runId, scope) {
      const rows = listJournalStatement.all?.([physicalKey(runId, scope)]) ?? [];
      return rows.flatMap((row) => {
        const value = getRecordField(row, ["entry_json", "entryJson"]);
        const entry = typeof value === "string" ? JSON.parse(value) as AgentToolCallJournalEntry : undefined;
        if (entry && !matchesRun(entry, runId, resolveScope(options.scope, scope))) throw new ConflictError("Persisted journal identity cannot be verified; reconcile or migrate before continuing.");
        return entry ? [entry] : [];
      });
    },
    saveToolCall(entry, journalOptions) {
      options.db.exec("BEGIN IMMEDIATE");
      try {
        assertLeaseOwner(loadLease(entry.runId, entry.scope), journalOptions?.leaseOwnerId);
        const current = this.loadToolCall?.(entry.runId, entry.toolCallId, entry.scope) as AgentToolCallJournalEntry | undefined;
        assertJournalRevision(current, journalOptions?.expectedRevision);
        const scope = resolveScope(options.scope, entry.scope);
        const next = nextJournalEntry({ ...entry, ...(scope ? { scope } : {}) }, journalOptions);
        saveJournalStatement.run([physicalKey(entry.runId, entry.scope), entry.toolCallId, JSON.stringify(next), next.revision, next.updatedAt]);
        options.db.exec("COMMIT");
        return next;
      } catch (error) {
        options.db.exec("ROLLBACK");
        throw error;
      }
    },
    claimToolExecution(entry) {
      options.db.exec("BEGIN IMMEDIATE");
      try {
        const current = this.loadToolCall?.(entry.runId, entry.toolCallId, entry.scope) as AgentToolCallJournalEntry | undefined;
        if (current) {
          options.db.exec("COMMIT");
          return { claimed: false, entry: current };
        }
        const scope = resolveScope(options.scope, entry.scope);
        const next = nextJournalEntry({ ...entry, ...(scope ? { scope } : {}), status: "running", revision: 0 });
        insertJournalStatement.run([physicalKey(entry.runId, entry.scope), entry.toolCallId, JSON.stringify(next), 0, next.updatedAt]);
        options.db.exec("COMMIT");
        return { claimed: true, entry: next };
      } catch (error) {
        options.db.exec("ROLLBACK");
        throw error;
      }
    },
    completeToolExecution(entry, journalOptions) {
      return this.saveToolCall?.({ ...entry, status: entry.status === "failed" ? "failed" : "completed" }, journalOptions) as AgentToolCallJournalEntry;
    }
  };
};

export const createSqliteAgentMemoryStore = (options: SqliteAgentMemoryStoreOptions): AgentMemoryStore => {
  const tableName = validateIdentifier(options.tableName ?? "zhivex_agent_memory", "tableName");
  const keyFor = (context: AgentMemoryContext) => (options.key ?? defaultMemoryKey)({ ...context, scope: resolveScope(options.scope, context.scope) });
  const memoryContext = (context: AgentMemoryContext) => ({ ...context, scope: resolveScope(options.scope, context.scope) });
  const encode = (context: AgentMemoryContext, messages: ModelMessage[]) => options.key ? messages : encodeAgentMemory(memoryContext(context), messages);
  const decode = (context: AgentMemoryContext, value: unknown) => options.key ? value as ModelMessage[] : decodeAgentMemory(memoryContext(context), value);

  const selectMessages = options.selectMessages ?? defaultMemoryMessages;

  initializeSqliteTable(
    options.db,
    `CREATE TABLE IF NOT EXISTS ${tableName} (
      memory_key TEXT PRIMARY KEY,
      messages_json TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    )`
  );

  const loadStatement = prepareSqliteStatement<{ messages_json?: string; messagesJson?: string }>(
    options.db,
    `SELECT messages_json FROM ${tableName} WHERE memory_key = ?`
  );
  const saveStatement = prepareSqliteStatement(options.db, `
    INSERT INTO ${tableName} (memory_key, messages_json, updated_at_ms)
    VALUES (?, ?, ?)
    ON CONFLICT(memory_key) DO UPDATE SET
      messages_json = excluded.messages_json,
      updated_at_ms = excluded.updated_at_ms
  `);

  const assertMemoryIdentity = (context: AgentMemoryContext) => {
    if (options.key) return;
    const current = getRecordField(loadStatement.get([keyFor(context)]), ["messages_json", "messagesJson"]);
    if (typeof current === "string") { decode(context, JSON.parse(current)); return; }
    const legacy = legacyDefaultMemoryKey({ ...context, scope: resolveScope(options.scope, context.scope) });
    if (loadStatement.get([legacy])) throw new ValidationError(LEGACY_MEMORY_MIGRATION_MESSAGE);
  };

  return {
    load(context) {
      assertMemoryIdentity(context);
      const row = loadStatement.get([keyFor(context)]);
      const messagesJson = getRecordField(row, ["messages_json", "messagesJson"]);
      return typeof messagesJson === "string" ? decode(context, JSON.parse(messagesJson)) : [];
    },
    save(context) {
      assertMemoryIdentity(context);
      saveStatement.run([keyFor(context), JSON.stringify(encode(context, selectMessages(context.state))), Date.now()]);
    }
  };
};
