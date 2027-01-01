---
"@zhivex-ai/vertex": major
---

Vertex gRPC prediction streams now require an explicit installation of `@google-cloud/aiplatform@^7.10.1`. REST requests and Live WebSocket sessions work with the base installation. Starting a gRPC stream without the client raises a configuration error with installation instructions.
