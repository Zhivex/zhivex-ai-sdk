# @zhivex-ai/core

Shared contracts, runtime helpers, stream utilities, middleware, catalog helpers, and generation primitives for Zhivex AI SDK.

> **Building an app?** Install [`@zhivex-ai/sdk`](https://www.npmjs.com/package/@zhivex-ai/sdk) instead. It re-exports this package with the high-level API, and every provider adapter installs `@zhivex-ai/core` for you. Use `@zhivex-ai/core` directly only when you write a provider adapter or need the low-level contracts. Start with the [main README](https://github.com/Zhivex/zhivex-ai-sdk#readme).

The Beta provider-conformance helpers (`normalizeProviderConformanceReport`, `compareProviderConformanceReports`, `evaluateProviderConformanceGate`, and `renderProviderConformanceMarkdown`) validate schema-versioned support evidence without persisting prompts, responses, or secrets. They distinguish declared, offline, installed-package, and authenticated live results and apply fail-closed TTL/baseline rules.

`@zhivex-ai/core` owns the stable catalog contract and `createModelCatalog`.
Its deprecated `defaultModelCatalog` export is a frozen compatibility snapshot
that remains available until the next major; the release-managed default
inventory and all future snapshot updates live in `@zhivex-ai/sdk`.

## Install

```bash
bun add @zhivex-ai/core @zhivex-ai/openai
```

On Node.js and Bun, realtime connections with custom headers use the included `ws` transport. Connections without custom headers use the global `WebSocket`, or `ws` on Node.js 18 and 20, which have no global `WebSocket`. You can supply a `realtimeConnectionFactory` to customize the transport.

## Usage

Use `@zhivex-ai/core` when you are building custom adapters or need the lower-level shared contract directly.

```ts
import { generateText } from "@zhivex-ai/core";
import { createOpenAI } from "@zhivex-ai/openai";

const openai = createOpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

const result = await generateText({
  model: openai("gpt-4o-mini"),
  prompt: "Describe the shared provider contract."
});

console.log(result.text);
```

If you are implementing an adapter rather than running this example, `@zhivex-ai/core` can be installed on its own. Applications that want the recommended high-level entry point should use `@zhivex-ai/sdk`.

### Streaming and cache limits

`streamObject` accepts `snapshotIntervalChars` (default `1`) to coalesce
`object-delta` and partial-object updates without dropping text deltas or final
validation. `createInMemoryGenerateCache` accepts optional `maxEntries`,
`maxBytes`, and `ttlMs` limits; no-argument calls retain their previous behavior.
See [performance tuning](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/PERFORMANCE.md) for details and measurements.

### Focused entry points

Use a focused import when an application does not need the complete server
surface. The package root remains backward compatible.

| Import | Intended surface | Node.js built-ins |
| --- | --- | --- |
| `@zhivex-ai/core/contracts` | Provider-neutral TypeScript contracts | No runtime module |
| `@zhivex-ai/core/agents` | Agent runtime and safety, without storage backends | Server-side |
| `@zhivex-ai/core/generation` | Server-side generation and model wrapping, without stores or agents | Crypto only |
| `@zhivex-ai/core/provider` | Adapter HTTP, SSE, realtime, and message helpers | Server-side |
| `@zhivex-ai/core/catalog` | Catalog contracts, factory and opt-in auxiliary model recommendations, without a default inventory | None |
| `@zhivex-ai/core/mcp-http` | Opt-in Stable MCP HTTP transport and host-owned OAuth authentication | None |
| `@zhivex-ai/core/mcp-stdio` | Opt-in Experimental MCP stdio transport. Spawns a local server process | `node:child_process` on Node and Bun; browser bundles load a stub that throws |
| `@zhivex-ai/core/mcp-server` | Opt-in Experimental MCP server. Exposes local tools and agents | Server-only (`node:crypto` through agent streaming) |
| `@zhivex-ai/core/mcp-server-stdio` | Opt-in Experimental binder for that server on process stdio | `node:stream` on Node and Bun; browser bundles load a stub that throws |
| `@zhivex-ai/core/a2a` | Opt-in Experimental Agent2Agent 1.0 JSON-RPC server and client | `node:http` on Node and Bun; browser bundles keep the client and throw from the server |
| `@zhivex-ai/core/runtime` | Adapter, message, tool, media, retrieval, and realtime primitives | None |
| `@zhivex-ai/core/workflows` | Portable workflow orchestration, evaluation contracts, diffs, and gates | None |
| `@zhivex-ai/core/ui` | UI messages, request parsing, and response streams | None |
| `@zhivex-ai/core/node` | Complete server surface, including file-backed stores and middleware | Yes |
| `@zhivex-ai/core/testing` | Evaluation harnesses and deterministic test doubles | Server/test runtimes |

```ts
import type { LanguageModel } from "@zhivex-ai/core/contracts";
import { createProviderAdapter, tool } from "@zhivex-ai/core/runtime";
import { createWorkflow } from "@zhivex-ai/core/workflows";
import { toUIMessage } from "@zhivex-ai/core/ui";
```

`generateText`, agents, middleware, persistence implementations, and all legacy
root exports remain available from `@zhivex-ai/core`. Prefer
`@zhivex-ai/core/node` when making the server-only dependency explicit.

Provider authors can model new capability metadata with the Beta discriminated
`ModelCapabilityProfile` contract and derive the existing boolean shape with
`deriveLegacyModelCapabilities()`. This keeps current providers compatible while
allowing `native`, `prompted`, and `model-dependent` support to remain explicit.

Most applications should install `@zhivex-ai/sdk` and follow the main adoption guides:

- Quickstart: <https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/QUICKSTART.md>
- Production guide: <https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/PRODUCTION.md>
- Artifact Service: <https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/ARTIFACTS.md>
- Model Catalog: <https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/MODEL_CATALOG.md>
- Observability: <https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/OBSERVABILITY.md>

## Stability

The shared realtime session and live-agent lifecycle is Stable, including
`CallbackRealtimeSession`, frame encoders, WebSocket helpers, and
`streamLiveAgent`. Provider-specific options and upstream preview model
availability remain provider-scoped. Review the machine-enforced manifest and
policy in <https://github.com/Zhivex/zhivex-ai-sdk/blob/main/STABILITY.md>.

## Security Defaults

- File-backed session, workflow, artifact, run, and memory stores create private directories and files (`0700`/`0600`) and use canonical opaque identity keys. Matching legacy delimiter-based records are read for compatibility and migrated on the next write.
- Generation cache keys are hashed and omit unsafe callback/signal identity. In-memory caches isolate entries by model instance unless `createCachedGenerateMiddleware({ scope })` names a shared authentication boundary. `createFileGenerateCache()` requires an explicit stable `scope` (or a fully partitioned custom `getKey`) before middleware reads or writes, preventing cross-tenant reuse and unreachable files across restarts. Never share a scope across credentials, tenants, or upstream base URLs.
- `createHttpTool()` propagates caller cancellation and idempotency, rejects redirects by default, validates its timeout, and bounds response bodies. Override `maxResponseBytes` or `redirect` only for an application-owned endpoint.
- `parseChatRequest()` and `createChatHandler()` accept only user content and approval decisions from chat clients. `projection: "public"` on the UI helpers removes provider data, reduces approvals, and replaces errors. See the [server-side chat guide](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/SERVER_CHAT.md).
- The experimental `getReasoning()` and `redactReasoning()` helpers in `@zhivex-ai/core/experimental` read, hide, or mask reasoning stored in `provider-data`. `redaction: { reasoning: "hide" }` applies the same channel during generation. See [reading and hiding reasoning](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/reference/GENERATION.md#reading-and-hiding-reasoning).
- `parseUIMessageRequest()` validates the runtime message/part shape and bounds request bytes, message count, and JSONL line size. Its use without `allowedRoles` is deprecated for untrusted input; pass `allowedRoles: ["user"]` to reject other roles and non-user content.
- The default browser WebSocket connection rejects oversized incoming frames. Set `maxIncomingFrameBytes` only when the provider contract requires a different bound.
- `assertTrustedEndpoint()` rejects credentials, unsafe schemes, and private, loopback, link-local, or metadata hosts unless a trusted server configuration explicitly opts in. Blocked hosts include IPv4 and IPv6 literals (mapped, compatible, 6to4, NAT64, and Teredo), decimal and dotted aliases, and embedded private-IP DNS names. Because it is synchronous, arbitrary DNS rebinding still requires an application-owned host allowlist plus resolver and egress controls.

Repository and full documentation:

- <https://github.com/Zhivex/zhivex-ai-sdk>


Model adapters can advertise `ModelCapabilities.toolHistory` as `"native"` or
`"json"`. The latter must honor the low-level `ModelGenerateInput.toolResultFormat`
option `"envelope"`, using `toolResultPayload()` to preserve a discriminated
`{ output }` / `{ error }` payload for every callable tool result. These optional
contract fields are also available through the SDK's ModelCapabilities and
ModelGenerateInput type exports.

## Typed output and Standard Schema

`generateText()` and `streamText()` infer the type of `result.output` from the `output` option. `Output.object()`, `generateObject()`, `streamObject()`, `tool()`, and `dynamicTool()` accept Zod and Standard Schema v1 validators. A validator that does not implement Standard JSON Schema needs a `jsonSchema` option beside it. `createAgent()` and `new Agent()` accept them in `outputSchema` and `contextSchema`, with `outputJsonSchema` for output. Core wraps each validator in a Zod schema. See the [generation reference](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/reference/GENERATION.md#standard-schema).

`toolsContext`, `stepNumber` in `prepareStep`, and `inputSchema` in `tool()` are deprecated in favor of `toolContext: { context }`, the one-based `step`, and `schema`. They keep working in 1.x.

## Structured output prompt helper

`createStructuredOutputPrompt(schema, { name?, description? })` builds the same JSON Schema instruction used by prompted object generation. It rejects schemas that cannot be represented as JSON Schema. Custom routers can reuse it when adapting a native request to a prompted destination; consumers must still validate the returned JSON. The helper is also exported by `@zhivex-ai/sdk`.

## HTTP retries and generation policies

`withResponseRetry(operation, retryOptions, providerLabel?)` validates HTTP status inside the retry boundary, honors numeric/date `Retry-After` headers, and returns successful responses with their body unread. Pass the combined timeout/caller signal as `retryOptions.abortSignal` and to the HTTP request. The helper is also exported by `@zhivex-ai/sdk`.

`createChatCompletionsModel` and the `openaiCompatible` provider built on it read the same headers. They expose the delay as `ProviderHTTPError.retryAfterMs` and honor it in retry waits.

Object generation forwards the same tool approval policies, tool choice, context and lifecycle hooks as text generation. A provider stream `error` event rejects `collect()` and stops pending tool execution; it cannot become a successful partial result.

### Recovering invalid tool arguments

`generateText`, `streamText`, and `Agent` accept `toolExecution: { validationErrorMode: "tool-result" }` to return schema errors for bounded model correction. Set `maxSteps`; agents can additionally set `policy.budget.maxToolErrors`. The default is `"throw"`, regardless of `stopOnError: false`. Invalid calls receive correlated `isError` results with `error.code: "TOOL_INPUT_VALIDATION_ERROR"` and issue codes/paths, without schema messages or received values. They never execute or request approval. Corrected calls follow the normal checks. Tools with input-dependent `isEnabled` remain strict; `stopOnError: true`, guardrails, unavailable tools and cancellation are not relaxed.

### Tools with external effects

Set `externalEffects: true` on a tool that changes state outside the runtime, such as a payment or a write to another service. If `toolExecution.timeoutMs` expires or the call is cancelled after execution starts, or if the returned output cannot be recorded, the run stops with an `IndeterminateToolExecutionError` carrying `outcome: "unknown"`, `effectsPossible: true`, and `retryable: false`. `onError` is not called, the model receives no tool result, and an agent journal entry stays open for reconciliation. Errors thrown by `execute` before an interruption remain ordinary tool failures. When `execute` cannot tell whether the effect happened, throw `new IndeterminateToolExecutionError("Charge outcome unknown", { cause })`. Both arguments are optional, and the original error stays in `cause`. The runtime also accepts any `Error` with the same three fields, such as `ComputerUseExecutionError`; `instanceof IndeterminateToolExecutionError` matches only that class. Triggered output guardrails still raise `GuardrailTriggeredError`. The `metadata["openai.responses_tool_type"] = "computer"` marker used by `openAIComputerTool` remains an alias for this behavior; `externalEffects` does not enable native computer execution.

If a journaled tool returns and its output cannot be serialized or saved, the run fails with `INDETERMINATE_TOOL_EXECUTION` and the journal entry stays `running` for reconciliation. This applies to every tool. A tool that returns `undefined` is journaled with `null` as its output. When the store confirms that the completion was saved and only its acknowledgement was lost, the run continues with the persisted output, as a replay would. A tool with `externalEffects` that was interrupted during that write still fails as indeterminate. Set `policy: { leaseMode: "required" }` to reject a run with `ConfigurationError` unless its store implements `acquireLease`, `renewLease`, and `releaseLease`. The check runs before any state is written or resumed. When `leaseMode` is omitted, leases are used only if the store supports them; `"disabled"` skips them.

`createMcpToolSet()` throws `IndeterminateToolExecutionError` by default when an MCP call fails with code `INDETERMINATE` or is interrupted after dispatch. `createMcpToolSet()`, `createHttpTool()`, and `createRemoteA2aAgentTool()` accept `externalEffects`.

`streamLiveAgent()` shares these journal and outcome rules and enforces per-tool `isEnabled`, guardrails, and `onError`. When cancellation interrupts such a call, it keeps its usual cancellation behavior and records the possible effects in `state.error` and `state.taskOutcome`.

### Errors across duplicate core copies

`instanceof` checks against core error classes also recognize errors created by another installed copy of `@zhivex-ai/core`, for example when a package manager nests a second version under an adapter. Each core class carries a stable brand, and subclass relationships are preserved: a `ToolNotRegisteredError` from either copy is a `ValidationError`. Errors from older copies without the brand are recognized by `name` and their distinctive fields; classes without such fields, such as `ValidationError` and `ConflictError`, must also extend a `ZhivexAIError`. Subclasses defined outside core match their core ancestors across copies and keep exact `instanceof` identity for themselves. An older copy that performs the check itself still recognizes only its own errors.

## Streaming retention and step limits

Adapters can set `capabilities.preserveStreamPartOrder` to keep text, tool calls and provider data interleaved in collected assistant messages. This matters when replaying signed history. The default keeps text first. With output redaction enabled, each step whose text the policy leaves unchanged keeps that order and the `providerMetadata` of its text parts. If the policy changes any text in the step, including a match split across parts, the step's text is collected as one leading block without `providerMetadata`, so a redacted transcript can invalidate signatures. Live `eventStream` delivery still holds back redacted text, so withheld text can arrive after later tool calls or provider data.

`generateObject` and `streamObject().collect()` reject a final `finishReason` of `"error"` even if the received text parses as JSON. Treat partial objects as provisional.

`maxSteps` must be a positive safe integer; invalid values throw `ValidationError` before generation. The default remains one step.

`streamText` sets `scope` on `finish` events: `"step"` for each model response and `"operation"` for the final event with aggregated usage. A model stream that ends without `finish` is reported as `"stop"` by default. Set `missingFinishMode: "error"` on `streamText` or `streamObject` to fail with `ParseError` before that step's tools run. Adapters that already reject truncated streams keep raising their own error.

`generateText` and `streamText` check `abortSignal` between steps. Completed tool results still reach `onToolExecutionComplete`, and the call then rejects with the signal's reason before the next model request, even if the model ignores the signal.

Text, object, and agent streams accept `streamBuffer: { maxHistory, maxSubscriberQueue, replayOverflow }`. Defaults retain 4,096 replay events and queue up to 256 events per active subscriber, with `replayOverflow: "error"`. Full replay can therefore reach its limit even with an active reader. For long responses, explicitly select `replayOverflow: "drop-oldest"`: active subscribers keep ordered delivery with backpressure, while readers starting later receive only the retained tail. `collect()` still returns the complete generated result. Retention limits count events, not tokens or bytes.

`textStream` exposes text only. Always await `collect()` after consuming it to detect provider failures; a normally ended text iterator alone does not establish success. `eventStream` exposes error events.

### Incremental SQLite and PostgreSQL agent history

`createSqliteAgentRunStore({ db, history: "incremental" })` keeps the active checkpoint separate from `steps`, `toolResults`, and `compactions`. History is stored in scoped per-run rows in the same CAS transaction. Repeated text larger than 16,384 characters is stored once per run in SHA-256-addressed artifact rows. Unchanged historical rows are not rewritten. Deleting a run removes its history and artifacts.

`createPostgresAgentRunStore({ client, history: "incremental" })` offers the same behavior on PostgreSQL. It also stores `messages` as separate rows, writes the checkpoint and changed entries in one SQL statement, and stores repeated text longer than 1,024 characters once per run. See [incremental Postgres history](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/AGENTS.md#incremental-postgres-history).

`policy.maxStateBytes` limits the active checkpoint for these stores. It still includes messages, pending approvals, metadata, usage and control state; model context compaction remains necessary. Other stores retain the full-state limit. The database and hydrated in-memory state can grow with history: this option bounds checkpoints, not total RAM or disk usage. Applications should retain their run-retention policy.

`load()`, list and resume keep returning complete states for compatibility. For bounded inspection use `store.loadHistory(runId, { field: "toolResults", offset: 0, limit: 50 }, scope)` (maximum page size: 1,000). Existing inline rows are migrated on the next save. Read incremental rows with this option enabled; older SDKs cannot read that storage format. Export hydrated states for portable backups rather than copying checkpoint JSON without its history tables.

On a state-size failure the runtime can persist a terminal diagnostic on the last durable checkpoint with at most 4 KiB of emergency overhead. The last unsaved payload is not presented as durable. Tool journal receipts remain available for reconciliation; the recovery path never re-executes a tool.

### Run store capabilities

Built-in run stores expose a read-only `store.capabilities` descriptor with `durable`, `coordination`, `compareAndSwap`, `idempotency`, `leases`, `toolJournal`, `reconciliation`, `listing`, `retention`, and `history`. It is optional for custom stores and does not change runtime behavior. SQLite `list()` now pages through an index, and PostgreSQL holds a shared lock on the lease row during fenced writes. See [run store capabilities](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/AGENTS.md#run-store-capabilities).
