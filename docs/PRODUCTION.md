# Production Guide

This SDK is a runtime library. Your application still owns auth, tenancy, billing, provider credentials, rate limits, and HTTP contracts.

If you are moving from direct provider SDKs, Vercel AI SDK core usage, or a custom tool loop, start with the [Migration Guide](./MIGRATION.md) and then apply the production path below. For long-term semantic memory and retrieval-augmented generation, see the [RAG Guide](./RAG.md).

Production adoption path:

1. Start with `Runner + SessionService`.
2. Use `createPostgresSessionService()` for shared or serverless production state.
3. Keep provider credentials, tools, database clients, and safety policies on the server.
4. Wrap tool-using agents with `createProductionSafetyPolicy()` before exposing them to real users. The [Governance kit](./GOVERNANCE.md) shows the real budget, redaction, audit, approval, and egress calls.
5. Export redacted trace summaries and tool-call audit records from server-side runs.
6. Use app-owned retrievers and vector stores for long-term semantic memory.

## Recommended Architecture

```text
Client
  -> your API route/server action
    -> auth and tenant lookup
    -> provider/model selection
    -> Runner or Workflow
    -> durable SessionService / WorkflowStateService / ArtifactService
```

Keep this boundary:

- Browser: UI, user input, display state.
- App/API server: SDK usage, provider credentials, tools, stores, policy.
- Database/object store: durable session, workflow state, artifact metadata, blobs.

## Production Runner Path

For most chat or multi-turn agent products, start with `Runner + SessionService`.

```ts
import { createAgent, createPostgresSessionService, createRunner } from "@zhivex-ai/sdk";
import { createOpenAI } from "@zhivex-ai/openai";

const openai = createOpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

const agent = createAgent({
  model: openai("gpt-4o-mini"),
  instructions: "You are a concise support assistant."
});

const sessionService = createPostgresSessionService({
  client: postgresClient
});

const runner = createRunner({
  appName: "support-api",
  agent,
  sessionService
});
```

`postgresClient` is app-owned. The SDK expects a compatible client with a `query(sql, params)` method; it does not import or require a specific database driver. This keeps the package dependency surface small and lets the application decide whether it uses `pg`, `postgres`, Neon, Supabase, or another Postgres-compatible client.

Use the runner from server code:

```ts
const result = await runner.run({
  userId: authenticatedUser.id,
  sessionId: request.sessionId,
  prompt: request.message,
  eventMetadata: {
    route: "POST /api/chat"
  }
});

return {
  sessionId: result.session.sessionId,
  status: result.output.status,
  text: result.output.outputText
};
```

The application resolves `authenticatedUser`, workspace, billing, provider credentials, rate limits, and model selection before calling the SDK.

## Store Choices

Use the lowest durable store that matches the runtime:

| Runtime | Recommended store |
| --- | --- |
| Unit tests | in-memory |
| Local scripts | file-backed |
| Local app demo | file-backed or SQLite |
| Long-running Node service | Postgres or SQLite |
| Serverless / Vercel | Postgres |
| Large binary artifacts | file/in-memory for SDK-managed blobs, or app-owned object storage with external artifact references |

File-backed stores are intentionally simple and inspectable, but they rely on local disk. In serverless production, that disk may disappear or differ between instances.

New file-store directories and files use private permissions (`0700` and `0600`). Session, workflow, artifact, run, idempotency, lease, journal, and memory identities are encoded as canonical opaque digests rather than delimiter-joined strings. Matching legacy records remain readable for compatibility and are removed after a successful migrated write; applications must not construct or parse physical store keys themselves.

`createPostgresSessionService()` lazily creates its session table by default. Use `tableName` when a product needs an app-specific table name, and keep migrations or database ownership in the application if your deployment process requires strict schema control.

## Identity Mapping

The SDK uses application-level identifiers:

- `appName`: logical application or tenant namespace.
- `userId`: app-resolved user identifier.
- `sessionId`: app-visible conversation/session key.

In a SaaS API, you can map these from your own control plane:

```ts
const runner = createRunner({
  appName: workspace.id,
  agent,
  sessionService
});

const result = await runner.run({
  userId: authenticatedUser.id,
  sessionId: request.sessionId,
  prompt: request.message
});
```

Do not put workspace, API key, billing, or BYOK rules inside the SDK layer. Resolve them before constructing the agent/runner.

## Concurrency

Durable records include `revision`. Stores support compatible last-write-wins by default, and optimistic concurrency when you pass `expectedRevision`.

```ts
const session = await sessionService.loadSession(lookup);

if (session) {
  await sessionService.saveSession(updatedSession, {
    expectedRevision: session.revision
  });
}
```

If the stored revision changed, the SDK raises `ConflictError`.

Agent run stores use the same rule for every state transition. When an input includes `idempotencyKey`, the store must claim it atomically before any model or tool side effect. Concurrent duplicates share one `runId`; stale concurrent resumes and cancellations fail with `ConflictError` before another step begins.

The built-in in-memory, SQLite, and Postgres stores implement atomic claims and revision checks. The file store serializes revision CAS across local processes with a private, bounded lock that recovers after the owner exits or the lock becomes stale. Continue to use SQLite or Postgres for durable concurrent workers because file-store leases and broader expired-worker recovery remain local-development facilities. A custom store must implement `claimIdempotencyKey()` to accept idempotent agent inputs.

Persisted agent states are normalized to `AGENT_RUN_STATE_SCHEMA_VERSION`. Legacy states without a version or revision remain readable, while unknown future versions are rejected instead of silently downgraded.

Treat `scope: { tenantId, userId?, namespace? }` as mandatory when a store serves more than one tenant or user. The same scope must be supplied to run, resume, query, retention, and cancellation operations. It partitions state, memory, idempotency markers, parents, leases, and tool journals.

Production workers acquire and renew a run lease, poll durable cancellation, and recover only after the previous lease expires. Model responses are checkpointed before local tools execute, and tool results are checkpointed before the next model call. The tool journal returns completed results without re-executing the effect and blocks indeterminate executions for reconciliation. External exactly-once behavior still depends on the target API honoring `context.idempotencyKey`; tools should also forward `context.abortSignal`.

Set `policy: { leaseMode: "required" }` to reject a run with `ConfigurationError` unless its store implements `acquireLease`, `renewLease`, and `releaseLease`. The check runs before any state is written or resumed. When `leaseMode` is omitted, leases are used only if the store supports them; `"disabled"` skips them. If a journaled tool returns and its output cannot be serialized or saved, the run fails with `INDETERMINATE_TOOL_EXECUTION` and the journal entry stays `running` for reconciliation. This applies to every tool. A tool that returns `undefined` is journaled with `null` as its output. When the store confirms that the completion was saved and only its acknowledgement was lost, the run continues with the persisted output, as a replay would. A tool with `externalEffects` that was interrupted during that write still fails as indeterminate. Mark side-effecting tools with `externalEffects: true` so interrupted executions are treated the same way.

Bounded replay and subscriber queues prevent unbounded stream growth. Persisted state defaults to a 4 MiB ceiling and uses incremental request snapshots; large tool payloads should be stored as artifacts and referenced from state. Telemetry and memory hooks are isolated from the durable path by default, with failures available through `hookFailurePolicy.onError`.

## Safety Path

For agents with tools, apply a safety policy before creating the runner. This composes existing guardrails, approval policy, redaction, and budget limits without changing the agent runtime contract.

```ts
import { applySafetyPolicyToAgent, createProductionSafetyPolicy } from "@zhivex-ai/sdk";

const safeAgent = applySafetyPolicyToAgent(
  agent,
  createProductionSafetyPolicy()
);
```

`createProductionSafetyPolicy()` is a stable preset for first production deployments. It uses `review-sensitive`, email redaction, and conservative budget defaults. Sensitive calls return `approvalRequired: true`, which persists a local approval interrupt before any side effect; explicit deny rules remain final denials. Pass the same options accepted by `createSafetyPolicy()` when a product needs to override or disable a layer. Use `locked-down` when every tool call should require approval. Use `permissive` only for trusted internal tools or local development.

Approval is not authorization. Keep identity, role checks, queue-token validation, expiration, and one-time consumption in the application boundary. The SDK binds local decisions to the run, step, call id, tool name, canonical input, and tool version and can verify an application-provided `toolApprovalSigner` on resume.

For audited domains, add the Beta production-agent kit on top of the stable policy:

```ts
import {
  createAgentAuditRecord,
  createReadOnlyToolApprovalPolicy,
  createSensitiveDataPolicy,
  createToolAuditRecords
} from "@zhivex-ai/sdk";

const redaction = createSensitiveDataPolicy();
const toolApprovalPolicy = createReadOnlyToolApprovalPolicy();

const agentAudit = createAgentAuditRecord(result.state, { redaction });
const toolAudit = createToolAuditRecords(result.state, { redaction });
```

`createReadOnlyToolApprovalPolicy()` blocks write/side-effect-looking tools by default and can be used directly as an agent or request `toolApprovalPolicy`. Audit records omit full tool input/output unless explicitly included.

### Durable Agent Output Redaction

`createRedactionPolicy().outputGuardrail` sanitizes the authoritative final agent state before persistence and before subsequent output guardrails run. Returned output, stored state, and failures reconstructed after a later guardrail rejection retain the same redacted content. This covers `outputText`, text message parts (including step request/response history), step response text, tool result outputs/error messages, `finalOutput`, and run metadata. Finalized step events and memory saves use this sanitized content too. Structured output is redacted after schema validation; replacements can change domain-specific string constraints.

The policy preserves run identity, scope, approvals, usage/budget controls, tool call IDs/names/inputs, provider control data and provider metadata, and non-text media. It does not copy arbitrary guardrail snapshot mutations back into the durable state. Apply the policy to each subagent to sanitize its own store and results before the parent receives them.

This is a terminal output policy: live stream chunks, earlier tool/telemetry events, intermediate checkpoints, external artifacts, and historical store revisions are not retroactively sanitized. A reopened final checkpoint retains redaction; resuming a checkpoint written before the terminal guardrail still requires appropriate input policies and protected storage. Child control records, compaction/handoff records, and reconciliation evidence are not rewritten by this policy. Configure trace/export redaction separately, and use storage access controls and retention rules for execution records. An output guardrail is not a guarantee of censorship before streaming.

## Observability Export Path

Agent runs already produce enough SDK data for production dashboards without adding a required telemetry backend. Keep observability server-side, attach a collector or OTEL observer to the agent, and export only redacted records to your log, queue, warehouse, or tracing vendor.

```ts
import {
  createAgent,
  createAgentTraceArtifact,
  createProductionTraceCollector,
  estimateAgentRunCost,
  runAgent,
  summarizeAgentTrace
} from "@zhivex-ai/sdk";

const collector = createProductionTraceCollector({
  includeToolInputs: false,
  includeToolOutputs: false,
  includeApprovalArguments: false,
  includeOutputText: false,
  outputPreviewLength: 500
});

const agent = createAgent({
  model,
  onTelemetryEvent: collector.observer,
  tools
});

const result = await runAgent(agent, {
  userId: authenticatedUser.id,
  prompt: request.message
});

const trace =
  collector.getTrace(result.state.runId) ??
  createAgentTraceArtifact(result.state, {
    includeToolInputs: false,
    includeToolOutputs: false,
    includeApprovalArguments: false,
    includeOutputText: false,
    redaction: { includeEmails: true },
    outputPreviewLength: 500
  });

const summary = summarizeAgentTrace(trace, {
  pricing: {
    inputCostPer1kTokens: 1,
    outputCostPer1kTokens: 3,
    currency: "USD"
  }
});

const costFromSavedState = estimateAgentRunCost(result.state, {
  costPer1kTokens: 0.6,
  currency: "USD"
});
```

Use the summary for stable dashboard dimensions:

| Field | Source |
| --- | --- |
| `runId`, `agentId` | `summary` |
| `sessionId`, `userId`, workspace | app-owned request/session context |
| `provider`, `modelId` | `summary` |
| `status`, `steps`, `toolCalls`, `toolErrors`, `approvals` | `summary` |
| `latency.durationMs` | `summary` |
| `usage`, `cost` | `summary`, reproducible with `estimateAgentRunCost()` |

Export a separate tool-call audit record when a run uses local or provider tools. A minimal record usually needs `runId`, `agentId`, `step`, `toolName`, `toolCallId`, `status`, redacted `input`, redacted `output`, and `error`.

Redaction should happen before data leaves the API process. Keep `includeMessages`, `includeToolInputs`, `includeToolOutputs`, `includeApprovalArguments`, and `includeOutputText` disabled unless the destination is approved for sensitive payloads. `createProductionTraceCollector()` installs common credential and email redaction by default; custom product rules should also cover domain-specific personal or payment data. Preserve metric keys such as `inputTokens`, `outputTokens`, and `totalTokens` so cost dashboards stay useful.

For JSONL exports, write one line per summary, trace artifact, and tool-call audit record:

```ts
const records = [
  { type: "agent_trace_summary", ...summary },
  { type: "agent_trace_artifact", ...trace },
  ...toolAuditRecords
];

for (const record of records) {
  await observabilitySink.write(JSON.stringify(redact(record)) + "\n");
}
```

Use OTEL helpers when your application already has OpenTelemetry configured:

```ts
import { createOtelAgentObserver, createOtelTelemetryMiddleware, wrapLanguageModel } from "@zhivex-ai/sdk";

const agent = createAgent({
  model: wrapLanguageModel(model, [await createOtelTelemetryMiddleware()]),
  onTelemetryEvent: await createOtelAgentObserver()
});
```

See `examples/sdk/observability-export.ts` for a runnable local example that captures a trace, produces a cost/latency summary, builds tool-call audit records, and redacts sensitive fields before emitting JSONL.

## Workflows

Use workflows when the process has named steps:

```text
intake -> research -> review -> final
```

Use `WorkflowStateService` for durable workflow state. Session metadata fallback exists for compatibility and compact apps, but the first-class state service is the recommended production shape.

## Artifacts

Use artifacts for outputs you want to keep, inspect, or attach to workflow steps:

- workflow final reports
- intermediate JSON outputs
- generated files
- evaluation reports
- replay timelines

For large production binaries, prefer app-owned blob storage and keep an SDK artifact record as metadata:

For base64 artifacts stored directly through `saveArtifact()`, set `encoding: "base64"`. The SDK calculates missing `size` and `sha256` metadata and validates any values you provide. `saveBinaryArtifact()` likewise rejects a caller-provided SHA-256 that does not match the bytes before persisting.

File-backed binary blob paths are always generated by the SDK under the configured `blobs/` directory. Caller-supplied paths are ignored and persisted metadata that does not match the expected managed path is rejected before read, prune, or delete operations.

```ts
import { createExternalArtifactReference } from "@zhivex-ai/sdk";

const externalFile = createExternalArtifactReference({
  uri: "s3://bucket/path/contract.pdf",
  metadata: {
    storageProvider: "s3"
  }
});

await artifactService.saveArtifact({
  appName,
  userId,
  sessionId,
  name: "contract.pdf",
  contentType: "application/pdf",
  ...externalFile,
  metadata: {
    ...externalFile.metadata,
    kind: "external-file"
  }
});
```

## Operational Checklist

- Use server-side SDK imports only.
- Keep provider keys in server environment variables or your secret manager.
- Use Postgres for shared production session state.
- Keep `Runner + SessionService` as the default chat/multi-turn surface.
- Wrap tool-using agents with `createSafetyPolicy()` before exposing them to real users.
- Use workflows only when named steps and replay/eval matter.
- Store artifacts explicitly; `runWorkflow()` does not auto-save them.
- Keep semantic/RAG memory in an app-owned retriever or vector store.
- Log `runId`, `sessionId`, `status`, and provider/model identifiers.
- Log or export trace/cost summaries when the agent performs tool calls or uses expensive models.
- Treat Beta surfaces behind an app-owned abstraction until they are promoted.
