---
"@zhivex-ai/xai": patch
"@zhivex-ai/vertex": patch
---

Run xAI language models and Vertex Grok Responses on the shared `@zhivex-ai/openai/transport` engine. Requests, results and stored history are unchanged. Errors and warnings that used to name OpenAI now name `xai` or `vertex`, including `ProviderToolCallError.provider`; `diagnosticCode` and `reason` stay the same.
