---
"@zhivex-ai/core": minor
"@zhivex-ai/sdk": minor
"@zhivex-ai/agents": patch
---

Run `generateText` and `streamText` on one shared step executor. `finish` events from `streamText` now include `scope` to distinguish the end of a step (`"step"`) from the end of the call (`"operation"`). Set `missingFinishMode: "error"` on `streamText` or `streamObject` to fail when a model stream ends without a `finish` event.
