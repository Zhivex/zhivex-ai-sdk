---
"@zhivex-ai/core": minor
"@zhivex-ai/sdk": minor
---

Add the optional `history: "incremental"` setting to `createPostgresAgentRunStore()`. Each checkpoint and its changed history entries are written atomically in one SQL statement, and the store exposes `loadHistory()` and `checkpointBytes()`. The default snapshot storage is unchanged.
