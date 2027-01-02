---
"@zhivex-ai/gemini": minor
"@zhivex-ai/vertex": patch
---

Report blocked GenerateContent responses as `finishReason: "content-filter"`. Gemini now recognizes `promptFeedback.blockReason` and filtering reasons such as `SAFETY` and `RECITATION`, and a blocked prompt ends a stream with a `finish` event, so `missingFinishMode: "error"` no longer treats it as truncated. Grounded generation on Gemini and Vertex uses the same mapping. The Beta `@zhivex-ai/gemini/transport` entrypoint exports `normalizeGenerateContentFinish()`.
