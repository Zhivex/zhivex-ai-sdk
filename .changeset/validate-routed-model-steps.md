---
"@zhivex-ai/core": patch
"@zhivex-ai/sdk": patch
"@zhivex-ai/agents": patch
"@zhivex-ai/bedrock": patch
"@zhivex-ai/gateway": patch
---

Validate the effective model and messages after step preparation, including audio, reasoning and structured output. Preserve the last responding model in durable agent state. Bedrock Converse rejects conflicting model IDs and unsupported media and advertises reasoning only for mapped families.

Gateway resolves capabilities per destination, keeps model selection and attempt reporting aligned, excludes tools from exact caching and accepts equivalent route bindings with reordered keys.
