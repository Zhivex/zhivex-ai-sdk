---
"@zhivex-ai/qwen": patch
"@zhivex-ai/gemini": patch
"@zhivex-ai/core": patch
"@zhivex-ai/sdk": patch
---

Fix ID generation on Node.js 18, where global Web Crypto is unavailable. This restores Qwen Responses streaming and search metering, Qwen Cloud speech and transcription task IDs, Qwen Audio 4 Live event IDs, Gemini streaming and search metering, default MCP HTTP server session IDs, and A2A IDs.
