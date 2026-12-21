---
"@zhivex-ai/core": minor
"@zhivex-ai/sdk": minor
"@zhivex-ai/anthropic": minor
"@zhivex-ai/bedrock": minor
"@zhivex-ai/vertex": minor
"@zhivex-ai/openrouter": minor
---

Add Claude Opus 5.6 and Sonnet 5.6 to the Anthropic, Bedrock, Vertex and OpenRouter routes and the SDK catalog. Both models require adaptive thinking. The Anthropic Messages adapter supports streaming thinking titles and withholds client tool calls until a successful tool stop.

Core now lets adapters preserve interleaved stream parts for signed history. Object helpers reject provider error finishes even when the text parses as JSON.
