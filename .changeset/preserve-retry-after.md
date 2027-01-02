---
"@zhivex-ai/core": patch
"@zhivex-ai/sdk": patch
"@zhivex-ai/deepseek": patch
"@zhivex-ai/meta": patch
"@zhivex-ai/vertex": patch
"@zhivex-ai/xai": patch
---

Preserve `Retry-After` as `ProviderHTTPError.retryAfterMs` in the shared Chat Completions transport and in the DeepSeek, Meta, Vertex and xAI adapters. Adapter retries and Gateway backoff now honor the server-requested delay, and existing error messages stay the same.
