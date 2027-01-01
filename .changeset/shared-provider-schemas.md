---
"@zhivex-ai/anthropic": patch
"@zhivex-ai/bedrock": patch
"@zhivex-ai/deepseek": patch
"@zhivex-ai/gemini": patch
"@zhivex-ai/gateway": patch
"@zhivex-ai/meta": patch
"@zhivex-ai/ollama": patch
"@zhivex-ai/openrouter": patch
"@zhivex-ai/qwen": patch
"@zhivex-ai/vertex": patch
"@zhivex-ai/zai": patch
"@zhivex-ai/kimi": patch
"@zhivex-ai/openai": patch
"@zhivex-ai/azure-openai": patch
---

Use the shared Core converter for tool inputs and native structured output. Providers that only convert schemas no longer declare their own Zod dependency. Gateway derives its schema type from the Core structured output contract. Applications that import Zod directly should declare it in their own dependencies.
