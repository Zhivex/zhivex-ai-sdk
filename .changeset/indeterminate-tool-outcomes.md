---
"@zhivex-ai/core": minor
"@zhivex-ai/sdk": minor
---

Add `IndeterminateToolExecutionError` for tool executions whose outcome is unknown. `createMcpToolSet()` now raises it by default when an MCP call fails with `INDETERMINATE` or is interrupted after dispatch, so agent runs stop for reconciliation. `createMcpToolSet()`, `createHttpTool()`, and `createRemoteA2aAgentTool()` accept `externalEffects`, and the MCP server reports unknown outcomes with code `INDETERMINATE`. The agent journal stores `null` when a tool returns `undefined` and returns the persisted output when only the acknowledgement of a journal write was lost.
