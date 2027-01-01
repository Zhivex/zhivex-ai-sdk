---
"@zhivex-ai/core": minor
"@zhivex-ai/sdk": minor
---

Add an optional `capabilities` descriptor to `AgentRunStore` and declare it on every built-in store. SQLite `list()` and `deleteExpired()` now use an index instead of reading the whole table, with unchanged results and cursors. PostgreSQL fenced writes hold a `FOR SHARE` lock on the lease row until they commit. `migrateAgentRunState()` and `normalizeAgentRunState()` run an internal chain of forward-only schema migrations.
