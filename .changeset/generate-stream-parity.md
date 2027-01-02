---
"@zhivex-ai/core": patch
"@zhivex-ai/sdk": patch
"@zhivex-ai/agents": patch
---

Stop `generateText` between steps when `abortSignal` is aborted, even if the model ignores the signal. When output redaction leaves a step's text unchanged, `streamText` now keeps the collected part order and text `providerMetadata`. Collected stream output also masks matches that only appear inside a single text part.
