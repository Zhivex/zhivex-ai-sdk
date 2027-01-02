---
"@zhivex-ai/core": minor
"@zhivex-ai/sdk": minor
"@zhivex-ai/agents": minor
---

Share tool execution, journaling, and checkpoints between `runAgent()` and `streamLiveAgent()`. Live agents now enforce per-tool `isEnabled`, `inputGuardrails`, `outputGuardrails`, and `onError`, which they previously ignored. They also journal an `undefined` tool output as `null`, continue with the persisted output after a lost journal acknowledgement, and fail with `IndeterminateToolExecutionError` when an MCP call times out after dispatch. Cancelling a live run while a tool may have taken effect still rejects with the abort error and records `INDETERMINATE_TOOL_EXECUTION` in `state.error`. Live state includes `taskOutcome`, which also lists calls the provider cancelled. `@zhivex-ai/agents` re-exports `IndeterminateToolExecutionError`, `AgentRunStoreCapabilities` from `/ops`, and `getAgentApprovalQueueErrorCode` with its `AgentApprovalQueueErrorCode` type from `/control-plane`.
