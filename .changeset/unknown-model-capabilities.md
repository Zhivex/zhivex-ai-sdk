---
"@zhivex-ai/anthropic": minor
"@zhivex-ai/azure-openai": minor
"@zhivex-ai/bedrock": minor
"@zhivex-ai/deepseek": minor
"@zhivex-ai/gemini": minor
"@zhivex-ai/kimi": minor
"@zhivex-ai/meta": minor
"@zhivex-ai/ollama": minor
"@zhivex-ai/qwen": minor
"@zhivex-ai/vertex": minor
"@zhivex-ai/xai": minor
"@zhivex-ai/zai": minor
---

Add the opt-in `unknownModelCapabilities: "conservative"` policy, per-model `modelCapabilities` declarations and the `warnOnUnknownModel` warning for language models. Azure OpenAI also accepts `capabilities` in each `deployments` entry, and Ollama maps shared reasoning for models declared with `reasoning: true`. The default behavior is unchanged.
