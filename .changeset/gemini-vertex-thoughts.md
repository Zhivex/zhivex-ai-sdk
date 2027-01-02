---
"@zhivex-ai/gemini": minor
"@zhivex-ai/vertex": minor
---

Stop returning `thought: true` parts as ordinary text or media. `reasoning.includeThoughts: true` now requests thought summaries from `generateContent`, which arrive as `provider-data` of type `reasoning_summary` and are omitted when history is replayed. Unrequested thoughts and intermediate thought images are dropped, and Vertex Live reports thoughts as `realtime-provider-data`.
