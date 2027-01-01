---
"@zhivex-ai/core": patch
"@zhivex-ai/sdk": patch
"@zhivex-ai/agents": patch
"@zhivex-ai/gateway": patch
"@zhivex-ai/qwen": patch
"@zhivex-ai/minimax": patch
---

Enable lease-fenced reconciliation on SQLite and PostgreSQL agent stores, split session backends out of the runner facade, share journal replay helpers between text and live agents, declare MiniMax tier-c agent capabilities, route Qwen satellite modules through `core/provider`, and make Gateway the sole retry owner for routed model calls.
