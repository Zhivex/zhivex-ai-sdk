---
"@zhivex-ai/core": minor
"@zhivex-ai/sdk": minor
"@zhivex-ai/agents": minor
---

Recognize core errors across duplicate installed copies of `@zhivex-ai/core` with `instanceof`. Add `externalEffects` to `ToolDefinition` so interrupted side-effecting tools stop with an unknown outcome; the OpenAI computer metadata remains an alias. Leave a journaled tool execution indeterminate when saving its result fails after the tool returned, and reject `policy.leaseMode: "required"` when the store does not support leases.
