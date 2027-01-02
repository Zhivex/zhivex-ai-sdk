---
"@zhivex-ai/meta": patch
"@zhivex-ai/qwen": patch
---

Emit `finish` on Chat Completions streams only after the provider sends a finish reason. A stream cut short after an early `usage` chunk no longer produces an empty `finish` event, so `missingFinishMode: "error"` detects it.
