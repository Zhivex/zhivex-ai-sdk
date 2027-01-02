import { createHash, randomUUID } from "node:crypto";
import { normalizeAgentRunState } from "../agent-state.js";
import { ValidationError } from "../errors.js";
import { assertRevision, jsonbRevisionPredicateSql, retryOptimisticWrite, revisionConflict } from "../persistence-primitives.js";
import type { AgentRunState, PostgresClientLike } from "../types.js";
import {
  assertHistoryCount, extractHistoryText, historyFields, restoreHistoryText,
  type EncodedHistoryEntry, type HistoryField
} from "./history.js";
import { getRecordField } from "./shared.js";

const fields = ["messages", ...historyFields] as const;
type Field = typeof fields[number];
const BLOB = "blob";
// Tool output is repeated in messages, steps and tool results.
const TEXT_THRESHOLD = 1_024;
const MAX_CACHED_RUNS = 64;
const MAX_CACHED_CHARS = 16 * 1024 * 1024;
const MAX_ORDINAL = 2_147_483_647;

interface Marker { version: 1; lineage: string; seq: number; hasCompactions: boolean; counts: Record<Field, number> }
type Checkpoint = AgentRunState & { checkpointHistory?: Marker };
interface Row { field: string; ordinal: number; digest: string; entry?: EncodedHistoryEntry; refs?: string[] }

/** What a delta write needs to know about the stored history. */
interface Index {
  lineage: string;
  seq: number;
  revision: number;
  entries: Record<Field, { digest: string; refs: string[] }[]>;
  blobs: Set<string>;
}
/** A confirmed copy of one run's history. Strings keep callers isolated. */
interface Cached extends Index {
  json: Record<Field, string[]>;
  texts: Map<string, string>;
  size: number;
}

const digest = (value: string) => createHash("sha256").update(value).digest("base64url");
// JSONB reorders object keys, so digests must not depend on key order.
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).filter((key) => record[key] !== undefined).sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
};
const perField = <T>(create: (field: Field) => T) =>
  Object.fromEntries(fields.map((field) => [field, create(field)])) as Record<Field, T>;
const incomplete = () => new ValidationError("Agent history is incomplete.");

const checkpointFromRow = (row: unknown) =>
  (getRecordField(row, ["state_json", "stateJson"]) as Checkpoint | undefined) ?? undefined;
const rowsFrom = (row: unknown): Row[] => (getRecordField(row, ["history_json", "historyJson"]) as Row[] | null | undefined) ?? [];

const markerOf = (checkpoint: Checkpoint): Marker | undefined => {
  const marker = checkpoint.checkpointHistory;
  if (!marker) return undefined;
  if (marker.version !== 1 || typeof marker.lineage !== "string") throw new ValidationError("Unsupported agent history checkpoint.");
  if (!Number.isSafeInteger(marker.seq) || marker.seq < 0 || !marker.counts || typeof marker.counts !== "object") {
    throw new ValidationError("Invalid agent history checkpoint.");
  }
  for (const field of fields) assertHistoryCount(marker.counts[field]);
  return marker;
};

const refsOf = (entry: EncodedHistoryEntry | undefined): string[] => {
  if (!entry || typeof entry !== "object" || (entry.refs !== undefined && !Array.isArray(entry.refs))) throw incomplete();
  return [...new Set((entry.refs ?? []).map((ref) => ref.digest))];
};

const decode = (entry: EncodedHistoryEntry, texts: Map<string, string>): unknown =>
  restoreHistoryText(entry, (hash) => {
    const text = texts.get(hash);
    if (text === undefined) throw new ValidationError("Agent history artifact is missing or corrupt.");
    return text;
  });

const blobText = (row: Row): string => {
  const text = row.entry?.value;
  if (typeof text !== "string" || digest(JSON.stringify(text)) !== row.digest) {
    throw new ValidationError("Agent history artifact is missing or corrupt.");
  }
  return text;
};

const assemble = (checkpoint: Checkpoint, marker: Marker, values: Record<Field, unknown[]>): AgentRunState => {
  const state = { ...checkpoint, ...values } as Checkpoint;
  delete state.checkpointHistory;
  if (!marker.hasCompactions) delete state.compactions;
  return normalizeAgentRunState(state);
};

const materialize = (cached: Cached) =>
  perField((field) => cached.json[field].map((json) => decode(JSON.parse(json) as EncodedHistoryEntry, cached.texts)));

const measure = (cached: Omit<Cached, "size">): Cached => {
  let size = 0;
  for (const field of fields) for (const json of cached.json[field]) size += json.length + 64;
  for (const text of cached.texts.values()) size += text.length + 64;
  return { ...cached, size };
};

const merge = (checkpoint: Checkpoint, marker: Marker, rows: Row[], base?: Cached): Cached => {
  const entries = perField((field) => (base?.entries[field] ?? []).slice(0, marker.counts[field]));
  const json = perField((field) => (base?.json[field] ?? []).slice(0, marker.counts[field]));
  const texts = new Map(base?.texts);
  for (const row of rows) {
    if (row.field === BLOB) { texts.set(row.digest, blobText(row)); continue; }
    const field = row.field as Field;
    if (!fields.includes(field) || !Number.isSafeInteger(row.ordinal) || row.ordinal < 0 || row.ordinal >= marker.counts[field]) throw incomplete();
    entries[field][row.ordinal] = { digest: row.digest, refs: refsOf(row.entry) };
    json[field][row.ordinal] = JSON.stringify(row.entry);
  }
  const blobs = new Set<string>();
  for (const field of fields) {
    for (let index = 0; index < marker.counts[field]; index++) {
      const entry = entries[field][index];
      if (!entry) throw incomplete();
      for (const ref of entry.refs) blobs.add(ref);
    }
  }
  for (const hash of texts.keys()) if (!blobs.has(hash)) texts.delete(hash);
  return measure({ lineage: marker.lineage, seq: marker.seq, revision: checkpoint.revision ?? 0, entries, blobs, json, texts });
};

interface Plan { checkpoint: Checkpoint; payload: Record<string, unknown>; next: Cached | Index }

const plan = (state: AgentRunState, base: Index | Cached | undefined): Plan => {
  const lineage = base?.lineage ?? randomUUID();
  const seq = (base?.seq ?? 0) + 1;
  const cachedBase = base && "json" in base ? base : undefined;
  const seen = new Map<string, string>();
  const fresh = new Map<string, string>();
  const rows: Row[] = [];
  const blobs = new Set<string>();
  const entries = perField<Index["entries"][Field]>(() => []);
  const json = perField<string[]>(() => []);
  let released = !base;

  for (const field of fields) {
    const values: unknown[] = state[field] ?? [];
    const previous = base?.entries[field] ?? [];
    values.forEach((value, ordinal) => {
      const extracted = extractHistoryText(value, TEXT_THRESHOLD, (text) => {
        let hash = seen.get(text);
        if (!hash) { hash = digest(JSON.stringify(text)); seen.set(text, hash); fresh.set(hash, text); }
        return hash;
      });
      const entry: EncodedHistoryEntry = extracted.refs.length ? extracted : { value: extracted.value };
      const hash = digest(canonical(entry));
      const refs = refsOf(entry);
      for (const ref of refs) blobs.add(ref);
      entries[field].push({ digest: hash, refs });
      const before = previous[ordinal];
      if (before?.digest === hash) {
        if (cachedBase) json[field].push(cachedBase.json[field][ordinal]!);
        return;
      }
      if (before?.refs.length) released = true;
      rows.push({ field, ordinal, digest: hash, entry });
      json[field].push(JSON.stringify(entry));
    });
    if (previous.slice(values.length).some((entry) => entry.refs.length)) released = true;
  }
  for (const [hash, text] of fresh) {
    if (!base?.blobs.has(hash)) rows.push({ field: BLOB, ordinal: 0, digest: hash, entry: { value: text } });
  }

  const counts = perField((field) => entries[field].length);
  const needsTrim = !base || fields.some((field) => base.entries[field].length > counts[field]);
  const index: Index = { lineage, seq, revision: state.revision ?? 0, entries, blobs };
  return {
    checkpoint: {
      ...state, messages: [], steps: [], toolResults: [], compactions: [],
      checkpointHistory: { version: 1, lineage, seq, hasCompactions: state.compactions !== undefined, counts }
    },
    payload: {
      seq, rows,
      trim: needsTrim ? fields.map((field) => ({ field, total: counts[field] })) : [],
      collect: released, live: released ? [...blobs] : []
    },
    next: !base || cachedBase ? measure({ ...index, json, texts: fresh }) : index
  };
};

export interface HistoryWrite {
  key: string;
  state: AgentRunState;
  updatedAt: number;
  expectedRevision?: number;
  /** Fenced writes only update an existing run. */
  fence?: { predicate: (bind: (value: unknown) => string) => string; assertHeld: () => Promise<void> };
}

export const postgresHistory = (client: PostgresClientLike, table: string) => {
  const history = `${table}_history`;
  const cache = new Map<string, Cached>();
  let cachedChars = 0;
  const forget = (key: string) => {
    const cached = cache.get(key);
    if (cached) { cachedChars -= cached.size; cache.delete(key); }
  };
  const remember = (key: string, cached: Cached) => {
    const current = cache.get(key);
    // A slower read must not replace a newer copy of the same lineage.
    if (current && current.lineage === cached.lineage && current.seq > cached.seq) return;
    forget(key);
    if (cached.size > MAX_CACHED_CHARS) return;
    cache.set(key, cached);
    cachedChars += cached.size;
    for (const oldest of cache.keys()) {
      if (cache.size <= MAX_CACHED_RUNS && cachedChars <= MAX_CACHED_CHARS) break;
      forget(oldest);
    }
  };

  const rowJson = `'field', h.field, 'ordinal', h.ordinal, 'digest', h.digest, 'entry', h.entry_json`;
  const aggregate = (shape: string, filter = "") =>
    `(SELECT COALESCE(jsonb_agg(jsonb_build_object(${shape})), '[]'::jsonb) FROM ${history} h WHERE h.run_key = runs.run_id${filter}) AS history_json`;
  const lineageSql = `(runs.state_json #>> '{checkpointHistory,lineage}')`;

  /** Data-modifying CTEs that apply a plan only when `source` yields the run key. */
  const writeCtes = (source: string, param: string) => `, written_history AS (
      INSERT INTO ${history} (run_key, field, entry_id, ordinal, digest, entry_json, written_seq)
      SELECT saved.run_id, e.field, CASE WHEN e.field = '${BLOB}' THEN e.digest ELSE e.ordinal::text END,
        e.ordinal, e.digest, e.entry, (${param}::jsonb->>'seq')::bigint
      FROM ${source} saved, jsonb_to_recordset(${param}::jsonb->'rows') AS e(field text, ordinal integer, digest text, entry jsonb)
      ON CONFLICT (run_key, field, entry_id) DO UPDATE SET
        digest = EXCLUDED.digest, entry_json = EXCLUDED.entry_json, written_seq = EXCLUDED.written_seq
    ), trimmed_history AS (
      DELETE FROM ${history} h USING ${source} saved, jsonb_to_recordset(${param}::jsonb->'trim') AS t(field text, total integer)
      WHERE h.run_key = saved.run_id AND h.field = t.field AND h.ordinal >= t.total
    ), collected_history AS (
      DELETE FROM ${history} h USING ${source} saved
      WHERE h.run_key = saved.run_id AND h.field = '${BLOB}' AND (${param}::jsonb->>'collect')::boolean
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(${param}::jsonb->'live') AS live(digest) WHERE live.digest = h.digest)
    )`;

  const readBase = async (key: string): Promise<{ exists: boolean; revision: number; index?: Index }> => {
    const shape = `'field', h.field, 'ordinal', h.ordinal, 'digest', h.digest, 'refs',
      CASE WHEN h.field = '${BLOB}' THEN '[]'::jsonb ELSE
        (SELECT COALESCE(jsonb_agg(DISTINCT r->>'digest'), '[]'::jsonb) FROM jsonb_array_elements(COALESCE(h.entry_json->'refs', '[]'::jsonb)) r) END`;
    const result = await client.query(`SELECT runs.state_json, ${aggregate(shape)} FROM ${table} runs WHERE runs.run_id = $1`, [key]);
    const checkpoint = checkpointFromRow(result.rows[0]);
    if (!checkpoint) return { exists: false, revision: 0 };
    const revision = checkpoint.revision ?? 0;
    const marker = markerOf(checkpoint);
    if (!marker) return { exists: true, revision };
    const entries = perField<Index["entries"][Field]>(() => []);
    const blobs = new Set<string>();
    for (const row of rowsFrom(result.rows[0])) {
      if (row.field === BLOB) blobs.add(row.digest);
      else if (fields.includes(row.field as Field)) entries[row.field as Field][row.ordinal] = { digest: row.digest, refs: row.refs ?? [] };
    }
    for (const field of fields) {
      if (entries[field].length !== marker.counts[field]) throw incomplete();
      for (let index = 0; index < marker.counts[field]; index++) if (!entries[field][index]) throw incomplete();
    }
    return { exists: true, revision, index: { lineage: marker.lineage, seq: marker.seq, revision, entries, blobs } };
  };

  const commit = (key: string, next: Index | Cached) => {
    if ("json" in next) remember(key, next); else forget(key);
  };

  return {
    // The foreign key removes history with its run, including rows committed
    // by a writer that raced the delete and runs deleted without this option.
    createSql: `CREATE TABLE IF NOT EXISTS ${history} (
      run_key TEXT NOT NULL REFERENCES ${table}(run_id) ON DELETE CASCADE,
      field TEXT NOT NULL,
      entry_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL,
      digest TEXT NOT NULL,
      entry_json JSONB NOT NULL,
      written_seq BIGINT NOT NULL,
      PRIMARY KEY (run_key, field, entry_id)
    )`,
    /** Select list for queries over `${table} runs`. */
    columns: `runs.state_json, ${aggregate(rowJson)}`,
    hydrate(row: unknown): AgentRunState {
      const checkpoint = checkpointFromRow(row)!;
      const marker = markerOf(checkpoint);
      return marker ? assemble(checkpoint, marker, materialize(merge(checkpoint, marker, rowsFrom(row)))) : normalizeAgentRunState(checkpoint);
    },
    /** Reads the checkpoint and any history this store has not confirmed, in one snapshot. */
    async load(key: string, accept: (state: AgentRunState) => boolean): Promise<{ found: boolean; state?: AgentRunState }> {
      const base = cache.get(key);
      const result = await client.query(
        `SELECT runs.state_json, ${aggregate(rowJson, ` AND NOT (${lineageSql} IS NOT DISTINCT FROM $2::text AND h.written_seq <= $3::bigint)`)}
         FROM ${table} runs WHERE runs.run_id = $1`,
        [key, base?.lineage ?? "", base?.seq ?? -1]
      );
      const checkpoint = checkpointFromRow(result.rows[0]);
      if (!checkpoint) { forget(key); return { found: false }; }
      if (!accept(checkpoint)) return { found: true };
      const marker = markerOf(checkpoint);
      if (!marker) { forget(key); return { found: true, state: normalizeAgentRunState(checkpoint) }; }
      const reusable = base && base.lineage === marker.lineage ? base : undefined;
      if (reusable && marker.seq < reusable.seq) {
        // Only a restored backup moves a lineage backwards.
        forget(key);
        return this.load(key, accept);
      }
      const merged = reusable && reusable.seq === marker.seq ? reusable : merge(checkpoint, marker, rowsFrom(result.rows[0]), reusable);
      const state = assemble(checkpoint, marker, materialize(merged));
      remember(key, merged);
      return { found: true, state };
    },
    async page(key: string, page: { field: HistoryField; offset: number; limit: number }, accept: (state: AgentRunState) => boolean): Promise<unknown[]> {
      const start = Math.min(page.offset, MAX_ORDINAL);
      const end = Math.min(page.offset + page.limit, MAX_ORDINAL);
      const result = await client.query(
        `WITH runs AS (SELECT run_id, state_json FROM ${table} WHERE run_id = $1),
         page AS (
           SELECT h.field, h.ordinal, h.digest, h.entry_json FROM ${history} h JOIN runs ON h.run_key = runs.run_id
           WHERE h.field = $2::text AND h.ordinal >= $3::integer AND h.ordinal < $4::integer
         ), selected AS (
           SELECT * FROM page
           UNION ALL
           SELECT h.field, h.ordinal, h.digest, h.entry_json FROM ${history} h JOIN runs ON h.run_key = runs.run_id
           WHERE h.field = '${BLOB}' AND h.entry_id IN (
             SELECT r->>'digest' FROM page, jsonb_array_elements(COALESCE(page.entry_json->'refs', '[]'::jsonb)) r)
         )
         SELECT runs.state_json,
           (SELECT COALESCE(jsonb_agg(jsonb_build_object(${rowJson})), '[]'::jsonb) FROM selected h) AS history_json
         FROM runs`,
        [key, page.field, start, end]
      );
      const checkpoint = checkpointFromRow(result.rows[0]);
      if (!checkpoint || !accept(checkpoint)) return [];
      const marker = markerOf(checkpoint);
      if (!marker) return (normalizeAgentRunState(checkpoint)[page.field] ?? []).slice(page.offset, page.offset + page.limit);
      const rows = rowsFrom(result.rows[0]);
      const texts = new Map(rows.filter((row) => row.field === BLOB).map((row) => [row.digest, blobText(row)]));
      const entries = rows.filter((row) => row.field === page.field).sort((left, right) => left.ordinal - right.ordinal);
      const expected = Math.max(0, Math.min(marker.counts[page.field], page.offset + page.limit) - page.offset);
      if (entries.length !== expected || entries.some((row, index) => row.ordinal !== page.offset + index)) throw incomplete();
      return entries.map((row) => { refsOf(row.entry); return decode(row.entry!, texts); });
    },
    /** Prepares the history of a run inserted by another statement. */
    insert(key: string, state: AgentRunState, source: string, param: string) {
      const prepared = plan(state, undefined);
      return { checkpoint: prepared.checkpoint, payload: prepared.payload, ctes: writeCtes(source, param), commit: () => commit(key, prepared.next) };
    },
    async save(write: HistoryWrite): Promise<void> {
      const { key, state, expectedRevision, fence } = write;
      await retryOptimisticWrite(async (attempt) => {
        const cached = attempt === 0 ? cache.get(key) : undefined;
        const base = cached && (expectedRevision === undefined || cached.revision === expectedRevision)
          ? { exists: true, revision: cached.revision, index: cached as Index }
          : await readBase(key);
        if (base.exists) assertRevision(base, expectedRevision, "AgentRunState");
        else if (fence) {
          await fence.assertHeld();
          throw revisionConflict("AgentRunState");
        }
        const prepared = plan(state, base.index);
        const params: unknown[] = [key, prepared.checkpoint, write.updatedAt, prepared.payload];
        const bind = (value: unknown) => { params.push(value); return `$${params.length}`; };
        let mutation = `INSERT INTO ${table} (run_id, state_json, updated_at_ms) VALUES ($1, $2::jsonb, $3)
          ON CONFLICT (run_id) DO NOTHING RETURNING run_id`;
        if (base.exists) {
          // The delta is valid only against the exact history it was computed from.
          const guards = base.index
            ? [`${table}.state_json #>> '{checkpointHistory,lineage}' = ${bind(base.index.lineage)}::text`,
              `${table}.state_json #>> '{checkpointHistory,seq}' = ${bind(String(base.index.seq))}::text`]
            : [`${table}.state_json->'checkpointHistory' IS NULL`];
          if (expectedRevision !== undefined) guards.push(jsonbRevisionPredicateSql(`${table}.state_json`, bind(expectedRevision)));
          if (fence) guards.push(fence.predicate(bind));
          mutation = `UPDATE ${table} SET state_json = $2::jsonb, updated_at_ms = $3
            WHERE run_id = $1 AND ${guards.join(" AND ")} RETURNING run_id`;
        }
        let saved: unknown;
        try {
          const result = await client.query(`WITH saved_run AS (${mutation})${writeCtes("saved_run", "$4")} SELECT run_id FROM saved_run`, params);
          saved = getRecordField(result.rows[0], ["run_id", "runId"]);
        } catch (error) {
          forget(key);
          throw error;
        }
        if (saved === key) { commit(key, prepared.next); return true; }
        forget(key);
        await fence?.assertHeld();
        return undefined;
      }, "AgentRunState");
    },
    forget
  };
};
