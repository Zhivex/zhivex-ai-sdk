---
"@zhivex-ai/openai": minor
---

Add the Beta `@zhivex-ai/openai/transport` entrypoint. `createResponsesModel` and `createOpenAIChatCompletionsModel` let other adapters reuse the Responses and Chat Completions wire mapping with their own authentication, endpoint, retries and capabilities. `createOpenAI` now runs on the same engine with unchanged behavior.
