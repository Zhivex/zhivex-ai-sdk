---
"@zhivex-ai/core": minor
"@zhivex-ai/sdk": minor
---

Add opt-in server-side chat APIs: `parseChatRequest()` and `validateChatRequest()` accept only user content and approval decisions, `createChatHandler()` serves chat over Runner sessions, and `projection: "public"` reduces approvals, removes provider data, and hides internal errors in UI output. `parseUIMessageRequest()` accepts `allowedRoles`, and calling it without that option is deprecated for untrusted input. Approval queue errors carry stable codes readable with `getAgentApprovalQueueErrorCode()`, and `createMcpDestinationPolicy()` blocks private MCP HTTP destinations. `core/a2a` no longer loads filesystem session backends.
