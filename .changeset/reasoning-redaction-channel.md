---
"@zhivex-ai/core": minor
"@zhivex-ai/sdk": minor
"@zhivex-ai/agents": patch
---

Add the experimental, opt-in `redaction.reasoning` channel. `"hide"` removes and `"redact"` masks reasoning in returned results and stream events, while the provider and durable agent state keep the original reasoning.
