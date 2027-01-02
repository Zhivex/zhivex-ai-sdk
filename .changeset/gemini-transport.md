---
"@zhivex-ai/gemini": minor
"@zhivex-ai/vertex": patch
---

Add the Beta `@zhivex-ai/gemini/transport` and `@zhivex-ai/gemini/profiles` entrypoints, which share the GenerateContent protocol and model facts between Gemini and Vertex. `@zhivex-ai/gemini/neon` and the root `usesGeminiThinkingLevel` and `geminiImageGenerationConfig` exports are deprecated aliases. Existing requests and responses are unchanged.
