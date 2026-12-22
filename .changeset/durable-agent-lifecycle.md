---
"@zhivex-ai/core": minor
"@zhivex-ai/sdk": minor
"@zhivex-ai/agents": minor
---

Add scoped control-plane and run-tree reads. Share the execution lifecycle across run and stream, validate terminal responses before publishing success, and recover pending validation without another provider request.

Preserve winning checkpoints, partial approvals, step receipts and budgets on resume. Journal dynamically prepared tools, isolate duplicate realtime requests, release worker leases on cleanup failures and reduce repeated subagent tree lookups.
