# Agents Guide

This guide is the adoption path for the agent-focused release of Zhivex AI SDK.

Zhivex agents are designed for server-side TypeScript applications that need portable tool-using agents across providers, resumable state, human approvals, memory, tracing, evaluations, and provider capability routing.

Related guides:

- [Next.js Runner Guide](./NEXTJS.md): server route handlers and streaming UI shape.
- [Workflows Guide](./WORKFLOWS.md): deterministic multi-step agent workflows.
- [Agent Observability Guide](./OBSERVABILITY.md): traces, audit records, ledgers, golden traces, and evaluations.
- [Workspace Agents Guide](./WORKSPACE_AGENTS.md): shell/apply-patch harnesses, approvals, and app-owned execution boundaries.

## Explicit unlimited cumulative steps

`generateText`, `streamText`, `Agent` / `createAgent`, run/resume inputs, and subagent definitions accept `maxSteps: "unlimited"`. This JSON-safe opt-in removes the cumulative step ceiling until a terminal response, approval pause, cancellation, or another explicit limit stops execution. Positive safe integers retain their existing behavior; omission still resolves to one step for fresh runs (or the agent default / persisted ceiling on resume). Setting `stopWhen` without `maxSteps` uses a 20-step safety ceiling instead of an unbounded loop. `null`, `Infinity`, fractions, and other strings are invalid.

```ts
const agent = new Agent({
  model,
  tools,
  maxSteps: "unlimited",
  toolExecution: { timeoutMs: 30_000 },
  policy: { budget: { maxToolCalls: 100 } }
});
const result = await agent.run({ prompt: "Continue the task", timeoutMs: 60_000, abortSignal });
```

The existing `policy.timeoutMs` is an optional timer for one invocation, not a persisted deadline across resumptions. Omit it from the effective policy to have no run-policy timer. An input policy is merged with the agent policy, so omitting the input field does **not** erase an agent-level timeout. A harness with a persisted “unlimited duration” setting should omit this field when constructing the effective agent policy. There is no new unlimited value for request or tool timeouts: keep those independently finite. `timeoutMs` on run/generation input remains a per-provider-operation option, with its existing validation.

The literal `"unlimited"` is retained in durable run state, run views, telemetry, and streaming events; JSON serialization never substitutes a huge number or `Infinity`. Consumers doing arithmetic on `maxSteps` must first narrow `typeof maxSteps === "number"`. Older SDK readers do not understand the new literal; upgrade readers before enabling this opt-in. Numeric persisted runs remain compatible. Explicit finite step/token/tool budgets, permissions, approval interruption, leases, cancellation, replay buffers, and checkpoint-size limits remain enforced. For a durable terminal stop, use `cancelAgentRun(store, runId, { mode: "final", reason })` to retain cancellation intent and checkpoint; aborting only a request signal does not promise a persisted `cancelled` status. This opt-in adds no new pause/resume state. Child agents keep their own configured ceiling; the parent opt-in does not silently propagate to children. Compaction does not reset the cumulative step counter. Workflow agent steps use the same agent contract; workflow-level limits are unchanged.

## Recovering agent runs

Use the same agent definition, execution environment, raw context and scope when recovering a run. A terminal provider receipt can be saved with `status: "running"` and `pendingOutputFromStep` while schema validation and output guardrails are pending. A worker that acquires the expired lease can finish validation at the step ceiling without issuing another model request. Keep output guardrails safe to repeat. Upgrade all workers before sharing these checkpoints with them.

Treat stored messages, steps and streamed deltas as provisional. Wait for `collect()` and check `status` before treating an answer as accepted. Each model request emits its own `agent-step-start`. The agent publishes step details after output checks. Failed runs and pending terminal responses are excluded from memory saves.

Pass the original scope when reading a run in a shared store. Control-plane methods accept `getRun(runId, scope)`, `getTrace(runId, scope)` and `getRunTree(runId, scope)`. Standalone helpers accept `createAgentRunTreeSnapshot(store, runId, scope)` and `createHierarchicalAgentTrace(store, runId, traceOptions, scope)`.

For a batch of approval requests, each successful `resumeApproval()` saves the decision with a revision check. The run stays in `waiting_approval` until all decisions arrive. Supply `prepareStep` again when resuming dynamically selected tools. The runtime rebuilds the tool set for the pending step before execution. Use the absolute `step` to select tools consistently across invocations. Recovered calls count once toward the tool budget and keep their receipts on the originating step.

## Choose The Entry Point

Use `Agent` for new agent code:

```ts
import { Agent } from "@zhivex-ai/sdk";
import { createOpenAI } from "@zhivex-ai/openai";

const openai = createOpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

const agent = new Agent({
  model: openai("gpt-5"),
  instructions: "Be concise and use tools when they help.",
  maxSteps: 4
});

const result = await agent.run({
  prompt: "Plan the next support response."
});
```

Use `createAgent()` and `runAgent()` when you prefer a functional API, plain object definitions, or compatibility with existing integrations:

```ts
import { createAgent, runAgent } from "@zhivex-ai/sdk";

const agent = createAgent({ model, instructions: "Keep answers short." });
const result = await runAgent(agent, { prompt: "Summarize this case." });
```

Use `@zhivex-ai/agents` instead of `@zhivex-ai/sdk` when you want the smaller agent-only facade. Its root contains only the stable application runtime. Import stable persistence, tracing, and evaluation helpers from `@zhivex-ai/agents/ops`; stable control-plane contracts from `@zhivex-ai/agents/control-plane`; stable live agents from `@zhivex-ai/agents/realtime`; and deterministic doubles from `@zhivex-ai/agents/testing`. The legacy `@zhivex-ai/agents/beta` path remains a compatibility alias and also exposes governance helpers that have not been promoted.

```ts
import { Agent } from "@zhivex-ai/agents";
import { createPostgresAgentRunStore } from "@zhivex-ai/agents/ops";
import { createAgentApprovalQueue } from "@zhivex-ai/agents/control-plane";
```

Use `@zhivex-ai/sdk` when the app also needs `Runner`, workflows, artifacts, embeddings, media generation, or the CLI.

## Runtime Contract

Every agent run returns a serializable `state`:

- `messages`: normalized messages and tool results.
- `steps`: model calls with immutable request/response snapshots and actual call timings.
- `toolResults`: executed local tool results.
- `pendingApprovals`: provider and SDK-managed local-tool approval requests that need a human decision.
- `approvalHistory`: resolved local-tool approvals, including the input digest and tool version used for replay protection.
- `harness` and `executionEnvironment`: immutable fingerprints checked before a durable resume.
- `compactions`: replay-visible records of context summaries persisted before the next provider request.
- `finalOutput`: the validated typed result when the agent has an `outputSchema`.
- `usage`: normalized token usage aggregated across every model call in the run.
- `status`: `completed`, `waiting_approval`, `failed`, `timed_out`, `cancel_requested`, or another production state.
- `schemaVersion` and `revision`: the persistence format version and monotonic compare-and-swap revision.

Persist the state in your app, or attach an SDK run store:

```ts
import { Agent, createPostgresAgentRunStore } from "@zhivex-ai/sdk";

const agent = new Agent({
  model,
  store: createPostgresAgentRunStore({ client: postgresClient })
});
```

Built-in stores atomically claim idempotency keys before model or tool side effects. They also compare revisions before each transition, so duplicate requests share one run and stale concurrent resumes or cancellations raise `ConflictError`. Custom run stores must implement `claimIdempotencyKey()` to accept idempotent inputs. Use SQLite or Postgres for concurrent production workers; the file store is a local-development option.

For shared stores, always pass `scope: { tenantId, userId?, namespace? }`. It partitions runs, memory, idempotency, leases, parent indexes, and tool journals. SQL workers use renewable leases and durable checkpoints to recover expired runs. A completed tool result is reused from its journal; an indeterminate tool execution is not repeated automatically. Side-effecting tools must forward `context.idempotencyKey` and `context.abortSignal` to the external service. Set `policy: { leaseMode: "required" }` to reject a run with `ConfigurationError` unless its store implements `acquireLease`, `renewLease`, and `releaseLease`. The check runs before any state is written or resumed. When `leaseMode` is omitted, leases are used only if the store supports them; `"disabled"` skips them.

Streams have bounded replay/backpressure and state has a 4 MiB default serialized limit. Request snapshots are incremental, so multi-step histories grow linearly. Telemetry and memory adapters are best effort unless `hookFailurePolicy` explicitly selects strict failure semantics.

Legacy states without a schema version or revision are normalized. Unknown future schema versions are rejected; use `normalizeAgentRunState()` or `migrateAgentRunState()` at application persistence boundaries. Both apply an ordered chain of forward-only migrations, so a state moves through each intermediate schema version on its way to the current one.

Capsules created with `createAgentCapsule()` bind a canonical SHA-256 harness fingerprint to their agent definition. Resume with `capsule.agent`; a mismatched id, version, fingerprint, or execution-environment binding is rejected before model or tool work. The legacy migration flags in `AgentRunPolicy` are explicit one-time escape hatches, not compatibility defaults.

Use `executionEnvironment` when the application has a container, microVM, remote worker, or policy boundary that must own tool execution. The runtime acquires it once per run, authorizes every call during atomic batch preflight, reauthorizes immediately before execution, and releases it with the final status. The adapter must provide the actual isolation; the SDK contract alone is not a sandbox. `@zhivex-ai/sandbox-docker` is the experimental reference Docker adapter. It is not a hosted sandbox and it does not include a local Unix fallback.

Use `compaction` to bound active model context without rewriting prior completed runs through `AgentMemoryStore`. The runtime preserves leading system messages and a recent atomic tool tail, persists the compacted messages and digests before the provider call, resets the step snapshot offset at that boundary, and exposes compactions in replay and streaming.

### Run store capabilities

Every built-in run store exposes a read-only `store.capabilities` descriptor (`AgentRunStoreCapabilities`, also exported from `@zhivex-ai/agents/ops`). Use it to inspect a store before deploying it, for example to require `store.capabilities?.durable` in production.

| Store | `durable` | `coordination` | `listing` | `history` |
| --- | --- | --- | --- | --- |
| In-memory | `false` | `"process"` | `"scan"` | `"snapshot"` |
| File | `true` | `"process"` | `"scan"` | `"snapshot"` |
| SQLite | `true` | `"host"` | `"indexed"` | `"snapshot"`, or `"incremental"` with `history: "incremental"` |
| Postgres | `true` | `"cluster"` | `"indexed"` | `"snapshot"`, or `"incremental"` with `history: "incremental"` |

All four built-in stores also report `compareAndSwap`, `idempotency`, `leases`, `toolJournal`, `reconciliation`, and `retention` as `true`. `coordination` names the widest set of workers the store is intended to coordinate. The file store reports `"process"` because its leases are meant for local development.

The descriptor is optional and informational. The runtime still decides from the methods a store implements, so custom stores without `capabilities` behave as before. A wrapper that removes methods from a built-in store should update or omit the descriptor it copies.

SQLite `list()` and `deleteExpired()` filter, order, and page inside the database and read at most one row more than the page size. Results and cursors are unchanged. The store keeps a derived `<tableName>_list_index` table beside the run table; see [SQLite listing and retention](./maintainers/AGENT_STORE_MIGRATION.md#sqlite-listing-and-retention) for upgrade details.

## Incremental Postgres History

By default `createPostgresAgentRunStore()` rewrites the complete run state on every checkpoint. Pass `history: "incremental"` to keep `messages`, `steps`, `toolResults`, and `compactions` as separate rows in a `<tableName>_history` table:

```ts
const store = createPostgresAgentRunStore({ client: postgresClient, history: "incremental" });
const results = await store.loadHistory!(runId, { field: "toolResults", offset: 0, limit: 50 });
```

- One SQL statement writes the checkpoint and only the entries that changed, together with the revision check and lease fence. It works with any `PostgresClientLike` and needs no transaction support.
- Text longer than 1,024 characters is stored once per run, so a tool output repeated in messages, steps, and tool results is written once. Text that no entry references is removed in the same statement.
- `load()`, `list()`, and resume return complete states. `loadHistory()` reads up to 1,000 entries of `steps`, `toolResults`, or `compactions`.
- `policy.maxStateBytes` measures the same projection as the incremental SQLite store. Messages still count toward the limit, so long conversations still need compaction.
- Each store instance keeps a bounded in-memory copy of recently used history, up to 64 runs and about 16 million characters. Every read still checks the database and fetches only newer entries. `list()` and the first read in a new process fetch the full history.
- Deleting a run deletes its history. The tool journal is stored as before.

See [measured savings](./PERFORMANCE.md#incremental-postgres-checkpoints) and [rollout notes](./maintainers/AGENT_STORE_MIGRATION.md#incremental-postgresql-history).

## Tools And Safety

Tools are app-owned functions with Zod schemas:

```ts
import { Agent, applySafetyPolicyToAgent, createProductionSafetyPolicy, tool } from "@zhivex-ai/sdk";
import { z } from "zod";

const baseAgent = new Agent({
  model,
  maxSteps: 4,
  tools: {
    lookupOrder: tool({
      name: "lookupOrder",
      schema: z.object({ orderId: z.string() }),
      execute: async ({ orderId }) => ({ orderId, status: "shipped" })
    })
  }
});

const agent = applySafetyPolicyToAgent(
  baseAgent.toDefinition(),
  createProductionSafetyPolicy()
);
```

Use approval policies for write, network, filesystem, code-execution, shell, payment, deployment, or other external side-effect tools. Use redaction policies before exporting traces or audit records.

## Human-In-The-Loop

Provider approval waits and local tools configured with `approvalMode: "interrupt"` use the same resumable state pattern:

```ts
import { Agent, tool } from "@zhivex-ai/agents";
import { z } from "zod";

const agent = new Agent({
  model,
  tools: {
    deploy: tool({
      name: "deploy",
      schema: z.object({ target: z.string() }),
      requiresApproval: true,
      approvalMode: "interrupt",
      approvalVersion: "2026-07-29",
      execute: async ({ target }, context) => {
        return deploy(target, {
          signal: context?.abortSignal,
          idempotencyKey: context?.idempotencyKey
        });
      }
    })
  }
});

const waiting = await agent.run({ prompt: "Deploy staging." });

if (waiting.status === "waiting_approval") {
  const approved = await agent.resume({
    state: waiting.state,
    approvals: waiting.state.pendingApprovals.map((request) => ({
      provider: request.provider,
      approvalRequestId: request.id,
      approve: true
    }))
  });

  console.log(approved.outputText);
}
```

A tool policy has three outcomes: `{ approved: true }` allows execution, `{ approved: false }` denies it, and `{ approved: false, approvalRequired: true }` creates a resumable approval request. The runtime preflights the complete tool-call batch before executing any call, then revalidates the schema, enablement rule, guardrails, bound input digest, tool version, and optional `toolApprovalSigner` on resume. Local approval records stay in agent state and are not injected into provider messages.

Context is ephemeral and must be supplied again on resume. Use `contextSchema` to validate it and access it from policies, tool guardrails, and `tool.execute` through `executionContext.context` or `context.context`. Use `outputSchema` with `outputMode: "auto" | "native" | "prompted"` for a validated `result.finalOutput`. Both accept Zod or, through `createAgent()` and `new Agent()`, a [Standard Schema](./reference/GENERATION.md#standard-schema) validator. Add `outputJsonSchema` when that validator cannot produce JSON Schema.

For app-facing queues, import `createAgentApprovalQueue()` from `@zhivex-ai/agents/control-plane` to turn pending requests into redacted items with cryptographically random approval tokens, fingerprints, expiration, and resume URLs. Persist the queue item and token server-side, authorize the caller in the application, then call `controlPlane.resumeApproval()`; it validates the token, expiry, request fingerprint, and durable pending state before using store CAS to consume the approval exactly once. The SDK does not provide an HTTP authorization boundary.

Rejections from the approval queue remain `ValidationError` instances with their existing messages and also carry a stable `code`. Read it with `getAgentApprovalQueueErrorCode(error)` from `@zhivex-ai/sdk`, `@zhivex-ai/core`, `@zhivex-ai/core/control-plane`, or `@zhivex-ai/agents/control-plane`:

| Code | Meaning |
| --- | --- |
| `APPROVAL_QUEUE_ITEM_INVALID` | The queue item is malformed. |
| `APPROVAL_TOKEN_INVALID` | The token is missing or does not match. |
| `APPROVAL_DECISION_INVALID` | `approve`, `reason`, or `now` is invalid. |
| `APPROVAL_EXPIRED` | The queue item has expired. |
| `APPROVAL_STORE_REQUIRED` | The agent has no run store. |
| `APPROVAL_RUN_NOT_FOUND` | The run does not exist in this scope. |
| `APPROVAL_ALREADY_CONSUMED` | The approval is no longer pending. |
| `APPROVAL_AGENT_MISMATCH`, `APPROVAL_REQUEST_MISMATCH`, `APPROVAL_FINGERPRINT_MISMATCH`, `APPROVAL_KIND_MISMATCH` | The queue item does not match the persisted request. |

A concurrent resume can still raise `ConflictError`, which has no approval code.

Tool execution timeouts abort the `AbortSignal` passed as the second argument to `tool.execute(input, context)`. Tools that perform I/O should forward `context.abortSignal` to their client so cancellation stops the underlying work; timeout cancellation is cooperative for tools that ignore the signal.

Child approvals are promoted to the parent as `kind: "subagent"` requests. The parent embeds the waiting child checkpoint in `state.childRuns`; after the parent decision is collected, `resumeAgent()` re-enters the same unresolved subagent tool and resumes the same child run. Child provider-approval messages remain isolated from the parent model transcript.

## Streaming And UI

Use `agent.stream()` for lifecycle-aware streaming:

```ts
const stream = agent.stream({ prompt: "Draft a status update." });

for await (const text of stream.textStream) {
  process.stdout.write(text);
}

const final = await stream.collect();
```

Use `toUIAgentStreamResponse()` for server routes that need UI stream chunks with agent lifecycle events, approval requests, and tool progress. Step chunks are status summaries, and terminal `agent-run-finish` state is omitted unless `includeAgentRunFinish` is set on `toUIMessageStream`, `toUIMessageStreamResponse`, or `toUIAgentStreamResponse`. For untrusted clients, pass `projection: "public"` to reduce approvals, drop provider data, and hide internal errors; see [server-side chat](./SERVER_CHAT.md).

## Sessions

`Agent` runs are single-run primitives. For multi-turn applications, use `Runner + SessionService` from `@zhivex-ai/sdk`. The [session recipes](./reference/AGENTS.md#runner-and-sessions) contain the complete two-turn example, storage choices, schema migration and revision semantics. Use Postgres sessions for production serverless deployments. `createChatHandler()` exposes a Runner as a chat endpoint; see [server-side chat](./SERVER_CHAT.md).

## Multi-Agent Patterns

Use the smallest pattern that matches the workflow:

- Handoffs: sequential ownership transfer from one agent to another.
- Subagents: model-driven delegation inside an agent loop through generated tool calls.
- Remote A2A agents: experimental JSON-RPC delegation through `createRemoteA2aAgentTool()`. See [A2A](./A2A.md).
- `runAgentGroup()`: deterministic fan-out from application code.
- Workflows: explicit deterministic control flow with sequential, parallel, and loop steps.

Use subagents when the model should decide whether to delegate. Use workflows when your app already knows the step order.

## Evaluation And Operations

Production agent work should produce inspectable artifacts:

- `createAgentRunSnapshot()` and `replayAgentRun()` for deterministic review.
- `createAgentTraceArtifact()` and `summarizeAgentTrace()` for trace summaries.
- `createAgentAuditRecord()` and `createToolAuditRecords()` for redacted audit logs.
- `createAgentRunLedger()` for control-plane records that combine snapshot, replay, audit, tool audit, trace, summary, and optional cost.
- `createAgentEvaluationFixture()` and `runAgentEvaluationFixture()` for regression suites.
- `promoteAgentGoldenTrace()` for turning a successful run into a regression baseline.

With the focused package, stable trace, replay, cost, provider-support, and evaluation helpers come from `@zhivex-ai/agents/ops`. Stable capsules, approval queues, ledgers, golden traces, capability routing, and the durable control-plane facade come from `@zhivex-ai/agents/control-plane`. Generic audit/governance and hosted-tool classification helpers remain Beta under `@zhivex-ai/agents/beta`.

The CLI in `@zhivex-ai/sdk` can inspect saved states and ledgers locally:

```bash
zhivex-ai agents ledger --state agent-run-state.json --out run-ledger.json
zhivex-ai agents inspect --ledger run-ledger.json
zhivex-ai agents golden --ledger run-ledger.json --name happy-path --out golden-trace.json
```

## Release Validation

Maintainers use the [agent release checklist](./maintainers/AGENT_RELEASE.md) and the [canonical release workflow](./maintainers/RELEASE.md).

## External effect reconciliation (Beta)

`status: "completed"` still means the agent loop finished. The additive
`taskOutcome` on state and output distinguishes `resolved`, `denied`, `failed`,
`in_progress`, and `needs_reconciliation`. The latter includes durable tool IDs,
idempotency keys and the typed `INDETERMINATE_TOOL_EXECUTION` diagnostic. Historical
states can omit this field. An ordinary tool error does not imply an indeterminate
external effect. `resolved` means the runtime has finished without unresolved
journal entries; applications must still validate their business success criteria.
A denied approval is reported as `denied`. Agent evaluations reject pending
reconciliation even when the technical status is completed.

If a journaled tool returns and its output cannot be serialized or saved, the run fails with `INDETERMINATE_TOOL_EXECUTION` and the journal entry stays `running` for reconciliation. This applies to every tool. A tool that returns `undefined` is journaled with `null` as its output. When the store confirms that the completion was saved and only its acknowledgement was lost, the run continues with the persisted output, as a replay would. A tool with `externalEffects` that was interrupted during that write still fails as indeterminate.

Declare `externalEffects: true` on [tools with external effects](./reference/TOOLS.md#tools-with-external-effects) so that a timeout or cancellation after execution starts has the same result. Agents without a journal record the same diagnostic and refuse an automatic resume. Tools from `createMcpToolSet()` report an indeterminate MCP call the same way by default. `streamLiveAgent()` shares these rules and records cancellations in run state; see [live tool execution](./reference/REALTIME.md#tool-execution-and-checkpoints).

Use `reconcileAgentToolExecution` from `@zhivex-ai/sdk` or
`@zhivex-ai/agents/beta` with FileAgentRunStore, InMemoryAgentRunStore, SqliteAgentRunStore, or PostgresAgentRunStore:

```ts
const state = await reconcileAgentToolExecution({
  store,
  evidence, // operationId, runId, scope, toolCallId, toolName, idempotencyKey,
            // exact input, confirmed output, source, proof (all JSON)
  verifyEvidence: async (candidate, journal) => {
    // Application-owned verification against an authenticated external ledger.
    // Verify operationId, tenant, arguments, receipt integrity AND output.
    return externalLedger.verifyConfirmedEffect(candidate, journal);
  }
});
const result = await runAgent(agent, { state, maxSteps: state.currentStep + 2 });
const successful = result.taskOutcome?.status === "resolved" && validateBusinessResult(result);
```

The SDK binds evidence to the persisted run, scope, tool and input. The required
verifier authenticates the source and binds the external operation ID and result;
returning `true` without verification is unsafe. No evidence, rejection, conflicting
evidence or an active worker leaves the operation blocked. Evidence is stored in
the journal with its decision, timestamp and previous task outcome/output. Keep
receipts minimal and free of secrets. Identical reconciliation is idempotent.

The journal decision precedes the CAS state projection. A crash between those
writes is repaired by repeating reconciliation with the same evidence. The state
becomes queued; continuation is required to resolve the task. Previous steps and
output remain in audit records. Exact repeats of the confirmed tool/input reuse
its result within this run; use a distinct operation ID for a new intentional
mutation. Other inputs are separate operations. Lease ownership is fenced at each
write. File, memory, SQLite, and PostgreSQL stores implement this fencing
capability; direct journal editing is not a supported reconciliation workflow.
PostgreSQL locks the lease row with `FOR SHARE` until each fenced write commits,
so another worker cannot take over or release that lease in between. The
database role needs `UPDATE` privilege on the lease table for this lock.

## Per-invocation memory opt-out

Pass `memory: false` to `Agent.run`, `Agent.stream`, `Agent.resume`, `runAgent`,
`streamAgent`, or `resumeAgent` to disable all `AgentMemoryStore.load` and `save`
calls. The runtime records `memory: false` in the run state and in declared
subagents' states, so the policy survives serialization and later resumes.

Precedence is explicit:

1. A persisted `state.memory: false` always disables memory, even when the new
   invocation omits the option or uses a definition with a memory adapter.
2. An invocation's `memory: false` disables memory for that run and every declared
   descendant, overriding inherited and explicit child adapters.
3. When neither input nor state disables memory, existing definition defaults and
   subagent inheritance apply unchanged.

There is no `memory: true` override for an opted-out run. Start a separate fresh run
to use memory again. Definitions are not mutated, so independent invocations may
choose different policies. Resuming by serialized state, durable `runId`, or
`idempotencyKey` retains the opt-out; only the winner of a fresh idempotency claim
may read memory. A child checkpoint also retains opt-out when resumed directly
with its original definition.

Before initializing memory, the runtime claims execution with a revision check,
including when leases are unavailable or disabled. Custom stores must enforce
`save(state, { expectedRevision })` atomically so a concurrent retry cannot also
initialize memory. The initialized context is checkpointed before model execution.

```ts
const result = await agent.run({ prompt: "Handle this without memory", memory: false });
// The saved state carries the policy; omission cannot re-enable memory.
const resumed = await agent.resume({ state: result.state, maxSteps: 4 });
```

Keep the complete SDK state when serializing checkpoints. Legacy states without
the marker preserve their historical defaults: an empty message list cannot prove
that memory was disabled. If the original policy of an unmarked checkpoint is
unknown, pass `memory: false` on resume to establish a disabled policy. Invalid
persisted marker values are rejected rather than interpreted as permission to
access memory.

A state may contain messages loaded before memory was disabled; opt-out prevents
new memory access but does not erase those messages. Run stores, checkpoints,
tool journals and compaction remain independent. New handoff runs and custom tools
that start agents outside the declared `subagents` tree are independent invocations;
pass the opt-out explicitly when they should also disable memory.
