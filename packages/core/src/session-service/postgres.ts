import { ConflictError } from "../errors.js";
import { assertPostgresClient } from "../postgres-client.js";
import type { PostgresClientLike } from "../types.js";
import type { AgentSession, PostgresSessionServiceOptions, SessionLookup, SessionSaveOptions, SessionService } from "./shared.js";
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

const ensurePostgresTable = (() => {
  const initializedTables = new WeakMap<PostgresClientLike, Map<string, Promise<void>>>();

  return async (client: PostgresClientLike, tableName: string, createSql: string) => {
    let tables = initializedTables.get(client);
    if (!tables) {
      tables = new Map<string, Promise<void>>();
      initializedTables.set(client, tables);
    }

    let initialization = tables.get(tableName);
    if (!initialization) {
      initialization = Promise.resolve(client.query(createSql, [])).then(() => undefined);
      tables.set(tableName, initialization);
    }

    await initialization;
  };
})();

export const createPostgresSessionService = (options: PostgresSessionServiceOptions): SessionService => {
  assertPostgresClient(options.client);
  const tableName = validateIdentifier(options.tableName ?? "zhivex_agent_sessions", "tableName");
  const createSql = `
    CREATE TABLE IF NOT EXISTS ${tableName} (
      session_key TEXT PRIMARY KEY,
      app_name TEXT NOT NULL,
      user_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      session_json JSONB NOT NULL,
      updated_at_ms BIGINT NOT NULL
    )
  `;

  const load = async (input: SessionLookup): Promise<AgentSession | undefined> => {
    await ensurePostgresTable(options.client, tableName, createSql);
    for (const key of [sessionKey(input), legacySessionKey(input)]) {
      const result = await options.client.query<{ session_json?: AgentSession; sessionJson?: AgentSession }>(
        `SELECT session_json FROM ${tableName} WHERE session_key = $1`,
        [key]
      );
      const session = parseSessionJson(getRecordField(result.rows[0], ["session_json", "sessionJson"]));
      if (session && matchesSessionLookup(session, input)) {
        return session;
      }
    }
    return undefined;
  };

  const save = async (session: AgentSession, saveOptions?: SessionSaveOptions): Promise<AgentSession> => {
    await ensurePostgresTable(options.client, tableName, createSql);
    const existing = await load(session);
    assertExpectedRevision(existing, saveOptions?.expectedRevision, "AgentSession");
    const next = cloneSession({ ...session, updatedAt: Date.now() });
    next.revision = existing ? existing.revision + 1 : next.revision;
    if (saveOptions?.expectedRevision !== undefined && existing) {
      const result = await options.client.query(
        `UPDATE ${tableName}
         SET app_name = $2,
             user_id = $3,
             session_id = $4,
             session_json = $5::jsonb,
             updated_at_ms = $6
         WHERE session_key = $1
           AND updated_at_ms = $7
         RETURNING session_json`,
        [sessionKey(next), next.appName, next.userId, next.sessionId, JSON.stringify(next), next.updatedAt, existing.updatedAt]
      );
      if (result.rows.length === 0) {
        const migrated = await options.client.query(
          `UPDATE ${tableName}
           SET session_key = $1,
               app_name = $2,
               user_id = $3,
               session_id = $4,
               session_json = $5::jsonb,
               updated_at_ms = $6
           WHERE session_key = $7
             AND updated_at_ms = $8
           RETURNING session_json`,
          [
            sessionKey(next),
            next.appName,
            next.userId,
            next.sessionId,
            JSON.stringify(next),
            next.updatedAt,
            legacySessionKey(next),
            existing.updatedAt
          ]
        );
        if (migrated.rows.length === 0) {
          throw new ConflictError("AgentSession revision conflict.");
        }
      }
    } else {
      await options.client.query(
        `INSERT INTO ${tableName} (session_key, app_name, user_id, session_id, session_json, updated_at_ms)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6)
         ON CONFLICT(session_key) DO UPDATE SET
           app_name = EXCLUDED.app_name,
           user_id = EXCLUDED.user_id,
           session_id = EXCLUDED.session_id,
           session_json = EXCLUDED.session_json,
           updated_at_ms = EXCLUDED.updated_at_ms`,
        [sessionKey(next), next.appName, next.userId, next.sessionId, JSON.stringify(next), next.updatedAt]
      );
    }
    const legacyResult = await options.client.query<{ session_json?: AgentSession; sessionJson?: AgentSession }>(
      `SELECT session_json FROM ${tableName} WHERE session_key = $1`,
      [legacySessionKey(next)]
    );
    const legacy = parseSessionJson(getRecordField(legacyResult.rows[0], ["session_json", "sessionJson"]));
    if (legacy && matchesSessionLookup(legacy, next)) {
      await options.client.query(`DELETE FROM ${tableName} WHERE session_key = $1`, [legacySessionKey(next)]);
    }
    return next;
  };

  return {
    loadSession(input) {
      return load(input);
    },

    createSession(input) {
      return save(createEmptySession(input));
    },

    async saveSession(session, options) {
      await save(session, options);
    },

    async appendEvent(input) {
      const existing = await load(input);
      assertExpectedRevision(existing, input.expectedRevision, "AgentSession");
      const base = existing ?? createEmptySession(input);
      return save(
        appendEventToSession(base, input.event),
        input.expectedRevision === undefined ? undefined : { expectedRevision: input.expectedRevision }
      );
    }
  };
};
