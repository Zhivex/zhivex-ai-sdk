import type { SqliteDatabaseLike, SqliteStatementLike } from "../types.js";
import { ConflictError, ValidationError } from "../errors.js";
import type { AgentSession, SessionLookup, SessionSaveOptions, SessionService, SqliteSessionServiceOptions } from "./shared.js";
import {
  appendEventToSession,
  assertExpectedRevision,
  cloneSession,
  createEmptySession,
  getRecordField,
  legacySessionKey,
  matchesSessionLookup,
  parseSessionJson,
  sessionKey,
  validateIdentifier
} from "./shared.js";

const sqliteMutationCount = (result: unknown): number | undefined => {
  if (!result || typeof result !== "object") {
    return undefined;
  }
  const record = result as Record<string, unknown>;
  const value = record.changes ?? record.changeset ?? record.rowCount;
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

export const createSqliteSessionService = (options: SqliteSessionServiceOptions): SessionService => {
  const tableName = validateIdentifier(options.tableName ?? "zhivex_agent_sessions", "tableName");

  options.db.exec(`
    CREATE TABLE IF NOT EXISTS ${tableName} (
      session_key TEXT PRIMARY KEY,
      app_name TEXT NOT NULL,
      user_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      session_json TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    )
  `);

  const loadStatement = prepareSqliteStatement<{ session_json?: string; sessionJson?: string }>(
    options.db,
    `SELECT session_json FROM ${tableName} WHERE session_key = ?`
  );
  const saveStatement = prepareSqliteStatement(options.db, `
    INSERT INTO ${tableName} (session_key, app_name, user_id, session_id, session_json, updated_at_ms)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(session_key) DO UPDATE SET
      app_name = excluded.app_name,
      user_id = excluded.user_id,
      session_id = excluded.session_id,
      session_json = excluded.session_json,
      updated_at_ms = excluded.updated_at_ms
  `);
  const updateCasStatement = prepareSqliteStatement(options.db, `
    UPDATE ${tableName}
    SET app_name = ?,
        user_id = ?,
        session_id = ?,
        session_json = ?,
        updated_at_ms = ?
    WHERE session_key = ?
      AND updated_at_ms = ?
  `);
  const deleteStatement = prepareSqliteStatement(options.db, `DELETE FROM ${tableName} WHERE session_key = ?`);

  const save = (session: AgentSession, saveOptions?: SessionSaveOptions) => {
    const existing = load(session);
    assertExpectedRevision(existing, saveOptions?.expectedRevision, "AgentSession");
    const next = cloneSession({ ...session, updatedAt: Date.now() });
    next.revision = existing ? existing.revision + 1 : next.revision;
    if (saveOptions?.expectedRevision !== undefined && existing) {
      const canonical = parseSessionJson(
        getRecordField(loadStatement.get([sessionKey(next)]), ["session_json", "sessionJson"])
      );
      if (canonical && matchesSessionLookup(canonical, next)) {
        const result = updateCasStatement.run([
          next.appName,
          next.userId,
          next.sessionId,
          JSON.stringify(next),
          next.updatedAt,
          sessionKey(next),
          existing.updatedAt
        ]);
        if (sqliteMutationCount(result) === 0) {
          throw new ConflictError("AgentSession revision conflict.");
        }
      } else {
        const legacy = parseSessionJson(
          getRecordField(loadStatement.get([legacySessionKey(next)]), ["session_json", "sessionJson"])
        );
        if (!legacy || !matchesSessionLookup(legacy, next) || legacy.updatedAt !== existing.updatedAt) {
          throw new ConflictError("AgentSession revision conflict.");
        }
        saveStatement.run([
          sessionKey(next),
          next.appName,
          next.userId,
          next.sessionId,
          JSON.stringify(next),
          next.updatedAt
        ]);
      }
    } else {
      saveStatement.run([
        sessionKey(next),
        next.appName,
        next.userId,
        next.sessionId,
        JSON.stringify(next),
        next.updatedAt
      ]);
    }
    const legacy = parseSessionJson(
      getRecordField(loadStatement.get([legacySessionKey(next)]), ["session_json", "sessionJson"])
    );
    if (legacy && matchesSessionLookup(legacy, next)) {
      deleteStatement.run([legacySessionKey(next)]);
    }
    return next;
  };
  const load = (input: SessionLookup): AgentSession | undefined => {
    for (const key of [sessionKey(input), legacySessionKey(input)]) {
      const row = loadStatement.get([key]);
      const session = parseSessionJson(getRecordField(row, ["session_json", "sessionJson"]));
      if (session && matchesSessionLookup(session, input)) {
        return session;
      }
    }
    return undefined;
  };

  return {
    loadSession(input) {
      return load(input);
    },

    createSession(input) {
      return save(createEmptySession(input));
    },

    saveSession(session, options) {
      save(session, options);
    },

    appendEvent(input) {
      const existing = load(input);
      assertExpectedRevision(existing, input.expectedRevision, "AgentSession");
      const base = existing ?? createEmptySession(input);
      return save(
        appendEventToSession(base, input.event),
        input.expectedRevision === undefined ? undefined : { expectedRevision: input.expectedRevision }
      );
    }
  };
};
