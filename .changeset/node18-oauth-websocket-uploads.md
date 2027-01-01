---
"@zhivex-ai/core": patch
"@zhivex-ai/sdk": patch
"@zhivex-ai/openai": patch
"@zhivex-ai/azure-openai": patch
"@zhivex-ai/xai": patch
"@zhivex-ai/deepseek": patch
"@zhivex-ai/qwen": patch
---

Fix MCP OAuth PKCE on Node.js 18 and open WebSocket connections without custom headers, such as Gemini Live, through `ws` on Node.js 18 and 20. Multipart uploads for OpenAI, Azure OpenAI, and xAI transcription and for DeepSeek and Qwen files no longer require the global `File` constructor.
