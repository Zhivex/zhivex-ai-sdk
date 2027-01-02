// Compares snapshot and incremental PostgreSQL checkpoints for an agent loop
// whose history grows by one distinct 4 KiB tool result per step.
// Run after `bun run build` with ZHIVEX_POSTGRES_INTEGRATION_URL set.
import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { z } from "zod";
import { createAgent, createPostgresAgentRunStore, createTextMessage, runAgent, tool } from "../../packages/core/dist/index.js";
import { createMockLanguageModel } from "../../packages/core/dist/testing.js";

const url = process.env.ZHIVEX_POSTGRES_INTEGRATION_URL;
if (!url) throw new Error("Set ZHIVEX_POSTGRES_INTEGRATION_URL to a disposable PostgreSQL database.");
const steps = Number(process.argv[2] ?? 50);
const sql = postgres(url, { max: 4, onnotice: () => {} });
const bytes = (value) => Buffer.byteLength(JSON.stringify(value ?? null));
const mib = (value) => +(value / 1048576).toFixed(2);

const measure = async (history) => {
  const tableName = `zhivex_bench_${randomBytes(4).toString("hex")}`;
  const totals = { writes: 0, logical: 0, checkpointSent: 0, checkpointReceived: 0, sent: 0, received: 0 };
  const client = {
    async query(text, params = []) {
      const rows = await sql.unsafe(text, [...params]);
      const sent = bytes(params), received = bytes(rows);
      totals.sent += sent;
      totals.received += received;
      // Statements that read or write run state, as opposed to leases and the tool journal.
      if (text.includes("state_json")) { totals.checkpointSent += sent; totals.checkpointReceived += received; }
      return { rows };
    }
  };
  const store = createPostgresAgentRunStore({ client, tableName, ...(history ? { history } : {}) });
  await store.load("warmup");
  Object.keys(totals).forEach((key) => { totals[key] = 0; });
  const counted = { ...store, save(state, options) { totals.writes++; totals.logical += bytes(state); return store.save(state, options); } };

  const model = createMockLanguageModel();
  let calls = 0;
  model.generate = async () => (++calls < steps)
    ? { messages: [{ role: "assistant", parts: [{ type: "tool-call", toolCall: { id: `call-${calls}`, name: "inspect", input: {} } }] }], finishReason: "tool-calls" }
    : { text: "done", messages: [createTextMessage("assistant", "done")], finishReason: "stop" };
  const agent = createAgent({
    id: "postgres-history", model, maxSteps: steps, store: counted,
    policy: { maxStateBytes: 256 * 1024 * 1024 },
    // Distinct, incompressible text keeps deduplication and TOAST compression honest.
    tools: { inspect: tool({ name: "inspect", schema: z.object({}), execute: () => randomBytes(3072).toString("base64") }) }
  });
  const tables = ["_history", "_tool_journal", "_leases", "_parents", "_idempotency", ""].map((suffix) => tableName + suffix);
  try {
    const [{ lsn: before }] = await sql`SELECT pg_current_wal_insert_lsn()::text AS lsn`;
    const start = performance.now();
    const result = await runAgent(agent, { prompt: "Inspect every item." });
    const elapsedMs = Math.round(performance.now() - start);
    if (result.status !== "completed" || result.steps.length !== steps) throw new Error(`Unexpected agent result: ${result.status}`);
    const [{ wal }] = await sql`SELECT pg_wal_lsn_diff(pg_current_wal_insert_lsn(), ${before}::pg_lsn)::text AS wal`;
    const historyBytes = history ? `+ (SELECT COALESCE(sum(octet_length(entry_json::text) + octet_length(digest)), 0) FROM ${tableName}_history)` : "";
    const [{ stored }] = await sql.unsafe(`SELECT (SELECT sum(octet_length(state_json::text)) FROM ${tableName}) ${historyBytes} AS stored`);
    return {
      history: history ?? "snapshot", steps, writes: totals.writes,
      finalStateKiB: Math.round(bytes(result.state) / 1024),
      logicalMiB: mib(totals.logical),
      checkpointSentMiB: mib(totals.checkpointSent), checkpointReceivedMiB: mib(totals.checkpointReceived),
      sentMiB: mib(totals.sent), receivedMiB: mib(totals.received),
      walMiB: mib(Number(wal)), storedMiB: mib(Number(stored)), elapsedMs
    };
  } finally {
    for (const name of tables) await sql.unsafe(`DROP TABLE IF EXISTS ${name}`);
  }
};

try {
  const snapshot = await measure();
  const incremental = await measure("incremental");
  const saved = (key) => `${(100 * (1 - incremental[key] / snapshot[key])).toFixed(1)}%`;
  console.log(JSON.stringify({
    results: [snapshot, incremental],
    savings: {
      checkpointSent: saved("checkpointSentMiB"), checkpointReceived: saved("checkpointReceivedMiB"),
      sent: saved("sentMiB"), received: saved("receivedMiB"), wal: saved("walMiB"), stored: saved("storedMiB")
    }
  }, null, 2));
} finally {
  await sql.end({ timeout: 1 });
}
