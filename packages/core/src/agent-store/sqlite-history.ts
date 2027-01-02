import { ValidationError } from "../errors.js";
import type { AgentRunState, SqliteDatabaseLike, SqliteStatementLike } from "../types.js";
import {
  assertHistoryCount, assertHistoryPage, extractHistoryText, historyCheckpoint, historyDigest as digest,
  historyFields as fields, restoreHistoryText, type EncodedHistoryEntry, type HistoryCheckpoint as Checkpoint, type HistoryField as Field
} from "./history.js";

/** All writes run inside the run store's CAS transaction. Content is scoped to
 * the run; deleting a run deletes its history and artifacts together. */
export const sqliteHistory = (db: SqliteDatabaseLike, table: string) => {
  const prepare = (sql: string): SqliteStatementLike => {
    const statement = db.prepare?.(sql) ?? db.query?.(sql);
    if (!statement) throw new ValidationError("SQLite history requires statements.");
    return statement;
  };
  db.exec(`CREATE TABLE IF NOT EXISTS ${table}_history (
    run_key TEXT NOT NULL, field TEXT NOT NULL, ordinal INTEGER NOT NULL, entry_json TEXT NOT NULL,
    PRIMARY KEY (run_key, field, ordinal))`);
  db.exec(`CREATE TABLE IF NOT EXISTS ${table}_blobs (
    run_key TEXT NOT NULL, digest TEXT NOT NULL, content TEXT NOT NULL,
    PRIMARY KEY (run_key, digest))`);
  const put = prepare(`INSERT INTO ${table}_history VALUES (?, ?, ?, ?)
    ON CONFLICT(run_key, field, ordinal) DO UPDATE SET entry_json=excluded.entry_json
    WHERE entry_json <> excluded.entry_json`);
  const trim = prepare(`DELETE FROM ${table}_history WHERE run_key=? AND field=? AND ordinal>=?`);
  const read = prepare(`SELECT ordinal, entry_json FROM ${table}_history
    WHERE run_key=? AND field=? AND ordinal>=? ORDER BY ordinal LIMIT ?`);
  const putBlob = prepare(`INSERT INTO ${table}_blobs VALUES (?, ?, ?) ON CONFLICT DO NOTHING`);
  const getBlob = prepare(`SELECT content FROM ${table}_blobs WHERE run_key=? AND digest=?`);
  const deleteHistory = prepare(`DELETE FROM ${table}_history WHERE run_key=?`);
  const deleteBlobs = prepare(`DELETE FROM ${table}_blobs WHERE run_key=?`);
  if (!read.all) throw new ValidationError("SQLite incremental history requires statement.all().");
  const encode = (key: string, entry: unknown, blobs: Map<string, string>) =>
    JSON.stringify(extractHistoryText(entry, 16_384, (value) => {
      let hash = blobs.get(value);
      if (!hash) {
        const serialized = JSON.stringify(value);
        hash = digest(serialized);
        putBlob.run([key, hash, serialized]);
        blobs.set(value, hash);
      }
      return hash;
    }));
  const decode = (key: string, serialized: string) =>
    restoreHistoryText(JSON.parse(serialized) as EncodedHistoryEntry, (hash) => {
      const serialized = getBlob.get([key, hash])?.content;
      if (typeof serialized !== "string" || digest(serialized) !== hash) throw new ValidationError("Agent history artifact is missing or corrupt.");
      return JSON.parse(serialized);
    });
  const page = (key: string, field: Field, offset: number, limit: number) => {
    assertHistoryPage(field, offset, limit);
    return read.all!([key, field, offset, limit]).map(row => ({
      ordinal: row.ordinal as number, value: decode(key, row.entry_json as string)
    }));
  };
  return {
    save(key: string, state: AgentRunState) {
      const blobs = new Map<string, string>();
      for (const field of fields) {
        const entries = state[field] ?? [];
        const previous = new Map(read.all!([key, field, 0, Number.MAX_SAFE_INTEGER]).map(row => [row.ordinal, row.entry_json]));
        entries.forEach((entry, i) => {
          const encoded = encode(key, entry, blobs);
          if (previous.get(i) !== encoded) put.run([key, field, i, encoded]);
        });
        trim.run([key, field, entries.length]);
      }
      return historyCheckpoint(state);
    },
    hydrate(key: string, state: Checkpoint): AgentRunState {
      const marker = state.checkpointHistory;
      if (!marker) return state;
      if (marker.version !== 1) throw new ValidationError("Unsupported agent history checkpoint.");
      const result = { ...state };
      delete result.checkpointHistory;
      for (const field of fields) {
        const count = assertHistoryCount(marker.counts[field]);
        const entries: any[] = [];
        while (entries.length < count) {
          const rows = page(key, field, entries.length, Math.min(1000, count - entries.length));
          if (!rows.length) throw new ValidationError("Agent history is incomplete.");
          for (const row of rows) {
            if (row.ordinal !== entries.length) throw new ValidationError("Agent history is incomplete.");
            entries.push(row.value);
          }
        }
        (result as any)[field] = entries;
      }
      if (!marker.hasCompactions) delete result.compactions;
      return result;
    },
    page,
    delete(key: string) { deleteHistory.run([key]); deleteBlobs.run([key]); }
  };
};
