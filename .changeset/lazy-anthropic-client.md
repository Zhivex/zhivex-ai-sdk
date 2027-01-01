---
"@zhivex-ai/anthropic": patch
---

Load the native Anthropic client on first access to Managed Agents on Node.js and defer credential helpers until refreshable authentication is needed. Direct API key requests and Vertex Claude can use the Messages transport without loading the native client.
