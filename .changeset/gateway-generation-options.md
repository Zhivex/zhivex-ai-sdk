---
"@zhivex-ai/gateway": minor
---

Accept `streamBuffer`, `redaction`, `toolApprovalPolicy`, `stopWhen`, `prepareStep`, `topP` and `output` on gateway requests, and `streamBuffer` as a gateway default. Responses expose `output` and `approvalRequests`. Requests with hooks or redaction bypass the cache, and `prepareStep` cannot replace the routed model. `GatewayProviderId` now accepts custom IDs registered on the gateway.
