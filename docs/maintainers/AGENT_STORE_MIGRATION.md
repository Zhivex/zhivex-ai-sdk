# Agent store identity upgrade

The agent stores use canonical keys that distinguish the complete run ID, tenant,
user and namespace. An omitted user or namespace differs from a literal `*` or
`default`. Journal IDs encode run ID and tool-call ID as separate components.

## Existing run stores

Stop all workers sharing the store before upgrading them together. Older SDK
workers cannot resolve the new canonical keys or the upgraded file-store locks.
Keep a backup of the complete store, including journals, indices, leases and
incremental history.

File, SQLite and PostgreSQL stores continue to read existing runs after verifying
that the stored run ID and scope match the requested identity exactly. Verified
runs retain their existing physical key for writes, leases and history; no bulk
rewrite or deletion occurs. New runs use canonical keys. Legacy idempotency and
parent indices are read only after checking the stored state's identity.

If a legacy identity occupies another identity's canonical key, the operation
raises a conflict instead of overwriting it. Resolve this offline using a complete
store export: move the identified run and all its indices, journal entries,
leases and incremental history consistently, or import the complete verified
run into a separate store. Do not edit the JSON run ID or scope merely to bypass
verification. Journal entries with missing or conflicting identity metadata must
be reconciled before resuming side-effecting tools; they are not treated as absent
operations that can be executed again.

## Existing memory stores

Persistent agent memory now stores messages in an envelope containing its
canonical identity. Legacy memory arrays do not include a verifiable owner.
The default stores therefore reject legacy memory on both load and save instead
of guessing the scope or discarding existing messages. A literal `*` user cannot
read the omitted user's legacy memory through an alias.

To migrate memory:

1. Stop workers and back up the source. Establish the owner of each legacy key from
   trusted application records. If ownership is ambiguous, keep the record
   quarantined until it can be resolved.
2. Read the verified source using the memory store's explicit `key` callback,
   selecting that exact legacy key. Explicit custom keys remain application-owned
   and retain their existing serialization; do not expose this migration reader
   to agents or untrusted scope selection.
3. Write into a **new directory or table** using the default key function and the
   verified `runId`, `agentId` and `scope`. Use `selectMessages: state =>
   state.messages` during migration to preserve the complete selected message
   array; the usual default retains only the final assistant message.
4. Reload each migrated record under its intended identity and verify its message
   array. Verify that other scopes cannot load it, then switch workers to the new
   store. Retain the backup according to the application's retention policy.

Custom `key` callbacks continue to define their own isolation contract. Applications
using them must ensure that distinct users and namespaces cannot select the same
key unless sharing is intentional.

## Existing pagination cursors

New run-list cursors include the scoped identity as a third component, so aggregate
lists can page through different scopes that reuse a run ID and timestamp. Legacy
two-component cursors remain accepted with their original boundary semantics.
They cannot recover scope ties that the old cursor never recorded; restart an
aggregate listing without a cursor to enumerate those tied records completely.

## PostgreSQL listing and retention

PostgreSQL applies scope, status, time, cursor and page-size constraints before
returning run states. It transfers at most the requested limit plus one matching
state for cursor construction. Retention uses the same bounded selection. Scope
matching uses tenant, user and namespace fields, including legacy rows, rather
than relying on physical key prefixes. Additional scope properties do not change
the identity contract.

Store initialization adds indexes for logical timestamps and scope-filtered
pagination with `CREATE INDEX IF NOT EXISTS`; existing rows and keys are unchanged.
The scope index stores fixed-size hashes so long scope identifiers fit within
PostgreSQL index limits; exact field comparisons remain in the query.
Index creation can block writes while the indexes are built, so initialize the upgraded
store during the application's usual database maintenance window when necessary.

## Incremental PostgreSQL history

The first operation of a store created with `history: "incremental"` creates
`<tableName>_history`. Its `run_key` column references `<tableName>(run_id)` with
`ON DELETE CASCADE`, so the database role needs the `REFERENCES` privilege on the
run table and creating the table briefly locks it. Drop the history table before
the run table. Back up and restore both tables together.

Enable the option on every worker that shares the table. Existing inline rows
stay readable and move to the history table on their next save, keeping their
physical keys. A store from this release without the option rejects incremental
rows with `This run requires incremental history storage.` Older SDK versions
cannot read them, and an unconditional `save()` from a store without the option
replaces the checkpoint with an inline one. The next incremental save cleans up
the leftover rows.

To return to snapshot storage, stop the workers, load each run with the option
enabled, and save that complete state through a store without the option.

## SQLite listing and retention

SQLite applies the same scope, status, time, cursor and page-size constraints in
the database and reads at most the requested limit plus one matching state.
Ordering and cursors are identical to the in-memory scan.

Store initialization creates a derived `<tableName>_list_index` table, its
indexes, and three triggers on the run table. The run table keeps its columns,
rows and keys. The store indexes its own writes in the same transaction. The
triggers mark rows written by older SDK versions or direct SQL, and the next
`list()` indexes those rows, including every row that existed before the upgrade.
The first initialization and that first listing therefore need write access.

Rows whose listing fields have unexpected types, and filters with unexpected
types, fall back to the in-memory scan. Drivers that do not expose the index
through `sqlite_master` also keep the scan and report `listing: "scan"`.

To rebuild the index, drop the three `<tableName>_list_index_*` triggers and the
`<tableName>_list_index` table, then create the store again. Dropping only the
table leaves triggers that reject writes.

## Shared persistence primitives

`packages/core/src/persistence-primitives.ts` holds the internal compare-and-swap,
lease and pagination rules used by the agent, session, artifact and workflow
stores. `packages/core/src/agent-store/history.ts` holds the checkpoint projection
and text extraction shared by incremental SQLite and PostgreSQL history.

## AgentRunState schema migrations

`normalizeAgentRunState()` and `migrateAgentRunState()` share an internal chain
in `packages/core/src/agent-state.ts`. Its only step upgrades unversioned legacy
states to schema version 1. To add a version, append one contiguous step that
validates the previous shape and returns the next one, including nested
`childRuns[].resumeState` documents, and update the validator for the new shape.
