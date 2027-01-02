# @zhivex-ai/core

## 1.45.0

### Minor Changes

- 0f350c1: Infer the type of `result.output` in `generateText()` and `streamText()`, and in the gateway's `generate()` and `streamText()`, from the `output` option. Accept Standard Schema validators, including asynchronous ones, in `Output.object()`, `generateObject()`, `streamObject()`, `tool()`, `dynamicTool()`, agent `outputSchema` and `contextSchema`, and the gateway's object methods. Core wraps each validator in a Zod schema, so existing schema types are unchanged. Validators that do not provide JSON Schema take a `jsonSchema` option (`outputJsonSchema` on agents). Deprecate `toolsContext`, `PrepareStepInfo.stepNumber`, and `inputSchema` on `tool()` in favor of `toolContext: { context }`, `step`, and `schema`; the aliases keep working in 1.x.
- 4540676: Add the optional `history: "incremental"` setting to `createPostgresAgentRunStore()`. Each checkpoint and its changed history entries are written atomically in one SQL statement, and the store exposes `loadHistory()` and `checkpointBytes()`. The default snapshot storage is unchanged.
- a5b9669: Add experimental helpers that read reasoning across providers (`getReasoning`, `getReasoningText`, `readReasoning`, `createReasoningReader`) and `redactReasoning`, which hides or masks reasoning in results and streams.
- 672ba9a: Add the experimental, opt-in `redaction.reasoning` channel. `"hide"` removes and `"redact"` masks reasoning in returned results and stream events, while the provider and durable agent state keep the original reasoning.
- 5cde66f: Share tool execution, journaling, and checkpoints between `runAgent()` and `streamLiveAgent()`. Live agents now enforce per-tool `isEnabled`, `inputGuardrails`, `outputGuardrails`, and `onError`, which they previously ignored. They also journal an `undefined` tool output as `null`, continue with the persisted output after a lost journal acknowledgement, and fail with `IndeterminateToolExecutionError` when an MCP call times out after dispatch. Cancelling a live run while a tool may have taken effect still rejects with the abort error and records `INDETERMINATE_TOOL_EXECUTION` in `state.error`. Live state includes `taskOutcome`, which also lists calls the provider cancelled. `@zhivex-ai/agents` re-exports `IndeterminateToolExecutionError`, `AgentRunStoreCapabilities` from `/ops`, and `getAgentApprovalQueueErrorCode` with its `AgentApprovalQueueErrorCode` type from `/control-plane`.
- 26e7257: Run `generateText` and `streamText` on one shared step executor. `finish` events from `streamText` now include `scope` to distinguish the end of a step (`"step"`) from the end of the call (`"operation"`). Set `missingFinishMode: "error"` on `streamText` or `streamObject` to fail when a model stream ends without a `finish` event.

## 1.44.0

### Minor Changes

- 789e54b: Add the optional `modelType` field to model catalog entries and classify every entry in the SDK default catalog. Add OpenRouter capability profiles for `openai/gpt-6.1-terra`, `openai/gpt-6.1-sol`, `anthropic/claude-sonnet-5.5`, `anthropic/claude-haiku-5.5`, `x-ai/grok-4.7`, `meta/muse-wonder` and `google/gemini-3.8-flash`, so the adapter accepts the tools, reasoning and vision uses that the catalog recommends.
- 27475ee: Recognize core errors across duplicate installed copies of `@zhivex-ai/core` with `instanceof`. Add `externalEffects` to `ToolDefinition` so interrupted side-effecting tools stop with an unknown outcome; the OpenAI computer metadata remains an alias. Leave a journaled tool execution indeterminate when saving its result fails after the tool returned, and reject `policy.leaseMode: "required"` when the store does not support leases.
- 4146b75: Add `IndeterminateToolExecutionError` for tool executions whose outcome is unknown. `createMcpToolSet()` now raises it by default when an MCP call fails with `INDETERMINATE` or is interrupted after dispatch, so agent runs stop for reconciliation. `createMcpToolSet()`, `createHttpTool()`, and `createRemoteA2aAgentTool()` accept `externalEffects`, and the MCP server reports unknown outcomes with code `INDETERMINATE`. The agent journal stores `null` when a tool returns `undefined` and returns the persisted output when only the acknowledgement of a journal write was lost.
- bd3ae93: Add opt-in server-side chat APIs: `parseChatRequest()` and `validateChatRequest()` accept only user content and approval decisions, `createChatHandler()` serves chat over Runner sessions, and `projection: "public"` reduces approvals, removes provider data, and hides internal errors in UI output. `parseUIMessageRequest()` accepts `allowedRoles`, and calling it without that option is deprecated for untrusted input. Approval queue errors carry stable codes readable with `getAgentApprovalQueueErrorCode()`, and `createMcpDestinationPolicy()` blocks private MCP HTTP destinations. `core/a2a` no longer loads filesystem session backends.
- dc8e9dc: Add an optional `capabilities` descriptor to `AgentRunStore` and declare it on every built-in store. SQLite `list()` and `deleteExpired()` now use an index instead of reading the whole table, with unchanged results and cursors. PostgreSQL fenced writes hold a `FOR SHARE` lock on the lease row until they commit. `migrateAgentRunState()` and `normalizeAgentRunState()` run an internal chain of forward-only schema migrations.

### Patch Changes

- f784cf5: Enable lease-fenced reconciliation on SQLite and PostgreSQL agent stores, split session backends out of the runner facade, share journal replay helpers between text and live agents, declare MiniMax tier-c agent capabilities, route Qwen satellite modules through `core/provider`, and make Gateway the sole retry owner for routed model calls.
- 64d7ccb: Stop `generateText` between steps when `abortSignal` is aborted, even if the model ignores the signal. When output redaction leaves a step's text unchanged, `streamText` now keeps the collected part order and text `providerMetadata`. Collected stream output also masks matches that only appear inside a single text part.
- fb72c67: Fix MCP OAuth PKCE on Node.js 18 and open WebSocket connections without custom headers, such as Gemini Live, through `ws` on Node.js 18 and 20. Multipart uploads for OpenAI, Azure OpenAI, and xAI transcription and for DeepSeek and Qwen files no longer require the global `File` constructor.
- def3a0d: Fix ID generation on Node.js 18, where global Web Crypto is unavailable. This restores Qwen Responses streaming and search metering, Qwen Cloud speech and transcription task IDs, Qwen Audio 4 Live event IDs, Gemini streaming and search metering, default MCP HTTP server session IDs, and A2A IDs.
- ad1962a: Preserve `Retry-After` as `ProviderHTTPError.retryAfterMs` in the shared Chat Completions transport and in the DeepSeek, Meta, Vertex and xAI adapters. Adapter retries and Gateway backoff now honor the server-requested delay, and existing error messages stay the same.

## 1.43.1

### Patch Changes

- a8c28c2: Require ws 8.23.4 or later in the 8.x line to address GHSA-8862-65x6-997w and GHSA-25qv-j4h4-x525 in Node WebSocket sessions.

## 1.43.0

### Minor Changes

- 19efb76: Add scoped control-plane and run-tree reads. Share the execution lifecycle across run and stream, validate terminal responses before publishing success, and recover pending validation without another provider request.

  Preserve winning checkpoints, partial approvals, step receipts and budgets on resume. Journal dynamically prepared tools, isolate duplicate realtime requests, release worker leases on cleanup failures and reduce repeated subagent tree lookups.

## 1.42.0

### Minor Changes

- 916cf85: Add the optional `preserveStreamPartOrder` capability for replaying signed histories. Object helpers reject a provider error finish even when the returned text is valid JSON.

## 1.41.4

### Patch Changes

- 1d4a84f: Decode binary WebSocket frames returned by Bun, including pooled Buffer views. Enforce the incoming frame limit on the visible byte range before JSON parsing.

## 1.41.3

### Patch Changes

- 87d599e: Validate the effective model and messages after step preparation, including audio, reasoning and structured output. Preserve the last responding model in durable agent state. Bedrock Converse rejects conflicting model IDs and unsupported media and advertises reasoning only for mapped families.

  Gateway resolves capabilities per destination, keeps model selection and attempt reporting aligned, excludes tools from exact caching and accepts equivalent route bindings with reordered keys.

## 1.41.2

### Patch Changes

- c070a79: Reduce repeated full-state copies in agent tool loops. Validate the serialized checkpoint before retaining it in the in-memory run store. Compare ordinary history data without serializing equal messages on supported runtimes, and preserve JSON serialization behavior for getters, raw JSON, and proxies.

## 1.41.1

### Patch Changes

- ec101e9: Improve npm discoverability: add governance and agent keywords to the SDK, core, and agents packages, and point `@zhivex-ai/core` readers to `@zhivex-ai/sdk` as the recommended entry point.

## 1.41.0

### Minor Changes

- 8367b5d: Support Gemini 4 Neon on Gemini and Vertex with four thinking levels, model-specific validation, and catalog pricing and limits. Follow long-decode continuations across GenerateContent and foreground Interactions, and expose Interaction checkpoints for explicit resumption.

## 1.40.1

### Patch Changes

- Update production dependencies for WebSocket connections and the Anthropic, Bedrock, and Vertex adapters, including the ws fix for excessive buffering of automatic Pong responses.

## 1.40.0

### Minor Changes

- Reduce repeated scanning in structured-output and SSE streams. Add optional
  `snapshotIntervalChars` for grouped object snapshots and optional LRU entry/byte
  limits and TTL to the in-memory generate cache. Existing event shapes, default
  snapshot frequency, unlimited no-argument cache retention, and final schema
  validation remain compatible.

## 1.39.1

### Patch Changes

- 8f98ad7: Validate legacy inline decision image data URLs without a stack-growing base64 regular expression. Large Gemini decision images now reach the native request mapper while preserving MIME, alphabet, padding, and provider input-size restrictions.

## 1.39.0

### Minor Changes

- Add native Gemini Decisions through `createGemini().decisionModel()`, defaulting to `gemini-decision-1`. Support predicates, choices and rubric scores over text, image, audio, video and PDF evidence, inline base64 or HTTPS/Files API URIs, media resolution, predicate criteria, confidence and per-modality token usage.
  
  Extend portable decision contracts and capability-gated validation for multimodal inputs. Preserve the existing input limits and accepted formats of other providers. Let the gateway snapshot large requests within the tightest selected destination budget before any network attempt. Add the model to the SDK catalog, tests and usage documentation.

## 1.38.0

### Minor Changes

- 938d483: Align provider contracts and the November catalog: FlashX vision/reasoning,
  explicit Gemini GenerateContent logging opt-out, typed DeepSeek Search/Fetch,
  opt-in Anthropic message threads, Meta native computer protocol, Qwen TTS 3.1
  and AudioGen routing, and verified current token/cache prices with promotion
  terms. No implicit training consent, automatic thread replay, or future rate
  activation is introduced.
- e97ac3f: Expose capability-derived agent support tiers and the optional durableAgent flag. Add live-certification display metadata independently of the derived tier, and correct tool-less Qwen and Gemini realtime surfaces to Tier C. Qwen Omni 3.8 realtime remains Tier B pending live certification.

## 1.37.0

### Minor Changes

- e3f4af2: Widen the portable decision contract with optional prompt-cache, safety-identifier, JSON, image-URL, message-history, and score-description fields. Existing string instructions and choice descriptions still validate. New fields are accepted only when a destination advertises the matching capability. Export the new decision types `DecisionContentPart`, `DecisionImageDetail`, `DecisionImagePart`, `DecisionInputMessage`, `DecisionJsonPart`, `DecisionPromptCacheBreakpoint`, `DecisionPromptCacheOptions`, `DecisionQuestionInstructions`, `DecisionQuestionPart`, `DecisionScoreLevel`, `DecisionTextPart`, and `DecisionToolStatus`.

## 1.36.0

### Minor Changes

- 8e377e4: Accept `provider/model` strings, an OpenAI-compatible provider factory, and optional AI SDK loop controls (`stopWhen`, `prepareStep`, `activeTools`, `Output`, JSON Schema tools, and shared `topP` / `seed` / `stopSequences`) without changing existing call defaults. `stopWhen` without `maxSteps` uses a 20-step safety ceiling instead of one step or an unbounded loop. OpenAI family checks reject shared `topP` on models that already reject `top_p`, and warn-and-omit shared `seed` / `stopSequences` in both API modes. `Output.object` reads the final step. MCP stdio process-exit errors keep their code and message prefix and append a stderr tail that is redacted before it is truncated.

### Patch Changes

- 7a8b754: Keep a cache-write lifetime split only when every write in a React or budget merge is consistent, so merged usage stays on the catalog write rate. `estimateTokenCost` clamps cache tokens that exceed input with or without a lifetime split, and prices the split only when it matches the clamped write count. Chat Completions ignore `prompt_cache_options.ttl` `"12h"` and warn once.
- f1ed0ce: Accept OpenAI prompt-cache TTL `"12h"` on Responses `prompt_cache_options` and explicit breakpoints, map `cache_write_tokens_details` into `usage.cacheWriteTokensDetails`, and price 12-hour writes at 2.5× the uncached input rate when that split is present. 30-minute writes and usage without a split keep the catalog cache-write rate. React chat state, realtime frames, AG-UI usage, trace-viewer steps, and agent span attributes keep the 30-minute and 12-hour counts. Anthropic Messages and Claude on Vertex accept an optional `userProfileId` and send it as the `anthropic-user-profile-id` header. These paths (OpenAI 12-hour prompt-cache TTL and the Anthropic `userProfileId` header) are covered by unit tests only; they were not exercised in the live certification of this release.

## 1.35.0

### Minor Changes

- e41524d: Add experimental Agent2Agent (A2A) 1.0 support at `@zhivex-ai/core/a2a` and `@zhivex-ai/sdk/a2a`. `createA2aAgentServer` exposes a Zhivex agent over JSON-RPC, including streaming, task lookup, cancel, and approval resume stored in the Runner session service. `RemoteA2aAgent` and `createRemoteA2aAgentTool` call a remote agent from a parent agent's tools. Browser bundles keep the client and throw from the server factory. `A2A_API_STABILITY_MANIFEST` classifies every runtime export as experimental.
- 1a35b44: Add an experimental MCP server at `@zhivex-ai/core/mcp-server` and `@zhivex-ai/sdk/mcp-server`. It exposes local tools and agents to MCP clients over Streamable HTTP and newline-delimited stdio, pinned to protocol `2025-11-25`. Tools and agent registrations that require approval are not executed; an in-run approval pause is returned as `APPROVAL_REQUIRED` and is not resumed. Synchronous tool failures, `isEnabled`, guardrails, authentication, and reading the HTTP body stay inside the call deadline. Agent progress is not awaited after that deadline, and a throwing `toRunInput` returns `AGENT_FAILED`. Closing the server aborts in-flight HTTP calls. Numeric and string JSON-RPC ids are tracked separately. Oversized HTTP and stdio responses stay within the configured byte cap, and a fatal stdio read or stdin EOF closes the session. A browser `Origin` is rejected unless `allowedOrigins` lists it. HTTP sessions are capped and expire when idle. `timeoutMs` above the 32-bit timer range is rejected, and an HTTP timeout cannot outlive the server call limit. Closing the server during authentication returns 503. `authenticate` receives an `AbortSignal`. `DELETE` aborts in-flight calls. Each session has a concurrency cap, duplicate in-flight ids are rejected, and stdio holds that slot until the response is written. Authentication, the body read, and the call share one HTTP deadline. Schema refinements that throw, and a throwing `toDefinition`, stay inside a tool error. Tool execution context ids keep the JSON-RPC id type. A custom session id that is not visible ASCII, or that matches a live session, fails `initialize` without storing or replacing a session. An unterminated stdio tail past the message cap closes the session after earlier lines in the same chunk are consumed. Cancelling an SSE response does not surface an unhandled rejection. The Node stdio binder is `@zhivex-ai/sdk/mcp-server-stdio`; browser bundles resolve a stub that throws. `MCP_SERVER_API_STABILITY_MANIFEST` classifies every runtime export as experimental.
- 4b20b24: Reject duplicate tool-call IDs before approval or execution, and keep each approval decision on its own call. UI streams omit terminal agent run state unless `includeAgentRunFinish` is set, and `agent-step-finish` chunks are status summaries. This is a breaking default for `toUIMessageStream`, `toUIMessageStreamResponse`, and `toUIAgentStreamResponse`. React chat activity uses the same step summary.
  
  Workflow state must match the authenticated user, and a supplied session or workflow id must match too. Persisted workflow steps take a 15-minute execution claim that the owner renews every 5 minutes. A lost renewal fails that owner without writing its terminal state. The claim, each renewal, and the terminal state advance the workflow record revision. Runner approval resumes compare-and-swap the loaded session revision, so a losing resume cannot execute the approved tool. Memory, SQLite, file, and PostgreSQL idempotency claims no longer overwrite an existing run id, and a failed key write does not leave the new run behind.
  
  `toUIMessageStreamResponse`, `toUIAgentStreamResponse`, and `toUIRunnerStreamResponse` accept `includeAgentRunFinish` and forward it. The default remains off.

### Patch Changes

- 387e15e: Gateway deployments authorize the registered region and endpoint. Credentialed provider fetches reject redirects and still load against published core 1.34.0. Gemini, DeepSeek, and Qwen file uploads reject bodies over 64 MiB before they are read. Qwen measures base64 uploads by decoded bytes. Meta streams cap tool-call state. The A2A server authenticates a JSON-RPC request before reading its body.

## 1.34.0

### Minor Changes

- 0e7c9f6: Add an experimental fail-closed egress allowlist, beta Latin American redaction detectors, and configurable generateText and streamText redaction for tool inputs and tool results. Agent definitions can carry the same options, and a gateway denies a target before cache or network access.

### Patch Changes

- d3f6e4c: Retry Azure millisecond `retry-after` headers, and fix Bedrock Converse and Azure OpenAI production gaps: typed retries, stream termination, stop reasons, tool-choice history, reasoning round-trip, Entra token providers, deployment base models, Responses URLs, and verified catalog ids. Bedrock Converse reports agent support Tier B. The OpenAI-compatible Bedrock runtime and Azure OpenAI stay Tier A.
- d3f6e4c: Honor Bedrock and Azure reasoning requests that the adapters already map. Older Claude `effort: "none"` no longer enables a default thinking budget. Bedrock advertises adaptive `max` and OpenAI-compatible reasoning mode and context. Azure `providerOptions.baseModel` feeds reasoning validation when core calls `resolveCapabilities`. Core 1.30.1 does not, so those checks still use the deployments map.

## 1.33.0

### Minor Changes

- 56b07bf: Reject Chat Completions for `grok-4.7`, record xAI cached-input prices and context windows, encode the inclusive 200k tier as an exclusive 199,999-token threshold, and add Grok Imagine image, video, and voice adapters. `grok-voice-2.0` is marked deprecated.

### Patch Changes

- b5833e3: Reject private, loopback, link-local, and metadata hosts in `assertTrustedEndpoint`, including IPv6 and IPv4-mapped forms. Replace the Node-only deep-equal helper so Core can bundle for browser and edge. Share the OpenAI-compatible request and SSE loop across DeepSeek, Kimi, Meta, Z.ai, and Ollama, and raise those packages' Core floor to this release. Gateway and OpenRouter move to the same floor because their unit tests load those adapters.

## 1.32.0

### Minor Changes

- 51c63c0: Add an experimental MCP stdio client at `@zhivex-ai/core/mcp-stdio` and `@zhivex-ai/sdk/mcp-stdio`. `createMcpStdioClient` spawns a local server and implements the pluggable `McpClient` interface for the MCP 2025-11-25 newline-delimited JSON-RPC subset. Browser bundles resolve a stub that throws. `MCP_STDIO_API_STABILITY_MANIFEST` classifies every runtime export as experimental.

## 1.31.0

### Minor Changes

- d0a4d08: Allow explicit JSON-safe `maxSteps: "unlimited"` in generation and agent runs, including streaming, resume, state and run-view events. Numeric defaults and independent finite operation/budget limits are preserved. Consumers of maxSteps in state and events must narrow the number/string union before arithmetic; older SDK readers must be upgraded before enabling unlimited persisted runs. Clarify existing optional run-policy timeout semantics without adding or relaxing request/tool timeouts.
- 21ac5a2: Add an experimental portable DecisionModel contract, OpenAI Decisions and Qwen
  System One adapters, and explicit gateway.decide routing with capability preflight,
  refusal preservation, deadlines and request-local cost reservations. Preserve the
  native Qwen decisionModel API and existing language-model routing.

## 1.30.2

### Patch Changes

- 3978b47: Fail closed on interrupted computer execution, bind immutable approvals and native OpenAI safety acknowledgements to correlated calls, and verify portable text-only completion. Add bounded cancellable callbacks and document application-owned execution and provider limits.

## 1.30.1

### Patch Changes

- 70c4fee: Apply agent-run scope, filters, cursor ordering and page limits inside PostgreSQL before transferring state. List and retention queries now fetch at most the requested limit plus one matching state, including when canonical and legacy run keys coexist. Preserve exact scope distinctions, UTF-16 run ID ordering, scoped cursor ties and legacy cursor compatibility. Add non-destructive indexes for logical timestamps and scope-filtered pagination, hashing indexed scope fields to support long identifiers while retaining exact comparisons.
- 10bd4ee: Fix streaming backpressure and cancellation, emit structured object completion only after final validation, preserve nested input identity in generate caches, count streamed error events in circuit breakers, and stop parallel workflows promptly when failFast is enabled. Add cooperative cancel hooks to generated text/object stream results and onCancel hooks to SSE/UI response adapters.
- 10bd4ee: Isolate agent run scopes and tool journals with canonical identity keys, preserve verified legacy runs and their leases/history, make rejected in-memory saves atomic, serialize file-store idempotency saves/claims/deletes, and use consistent ordering for cursor pagination.
  
  Existing file/SQLite/PostgreSQL runs remain readable and writable at their original physical keys only when persisted run ID and scope match exactly. New runs use canonical keys. Upgrade all workers sharing a store together: old workers do not understand the new key format. A legacy record occupying another identity's canonical key now raises a conflict instead of being overwritten; migrate that conflicting record and its indices, lease and journal while workers are stopped. Run IDs and scopes in stored JSON must not be rewritten to bypass identity validation. Default persistent agent memory uses canonical identity envelopes; unverifiable legacy memory requires explicit offline migration. See `docs/maintainers/AGENT_STORE_MIGRATION.md`.

## 1.30.0

### Minor Changes

- b1645cf: Add per-invocation memory opt-out for agent runs, streams, resumes, and declared subagents with a persisted disabled policy that survives resumes, while preserving defaults for independent runs and legacy unmarked states.
  
  Claim execution ownership before initializing idempotent memory, including custom stores without leases and runs with leases disabled, so concurrent retries cannot duplicate memory reads.

### Patch Changes

- 6ec00f8: Retry cancellation revision conflicts with bounded reloads, persist tree cancellation intent before discovery, and preserve terminal descendants. Check durable ancestry around execution admission and before model/tool dispatch so late child claims observe cancellation. Preserve cancellation plus confirmed response evidence when checkpoint writes race it. Tree cancellation remains cooperative; the generic store contract does not provide an atomic cross-run admission fence.
  
  Honor cancellation when pending memory initialization completes or fails, before input guardrails or model dispatch, while preserving persisted memory opt-out and initialization claims.
  
  Retry response checkpoint conflicts only when an immutable, store-bound successful checkpoint proves one cancellation-only revision transition. Recheck every retry and reject intervening checkpoints, overlapping responses, unknown baselines and changed durable metadata or memory opt-out, preserving the authoritative state.
- 0ea5598: Allow portable computer use with vision/tool models that do not support explicit
  tool choice. Expose the runner and its supporting types through the Core and SDK
  experimental entrypoints while preserving the root exports.
- 6f95dac: Update the WebSocket and Anthropic, Bedrock, and Vertex client dependencies while preserving the existing SDK API and supported runtimes.
- fbbd7a1: Bound OpenAI PTC continuations by cumulative output tokens and actual provider request limits. Disable automatic PTC request retries and preserve confirmed versus uncertain consumption in sanitized errors and durable agent accounting. Count internal requests against Gateway limits, fail closed before extra requests under per-step token/admission/spend reservations, and clean up failed PTC streams before returning an iterator. Unsafe durable PTC failures cannot automatically resume.
  
  Preserve dispatched-request receipts when failure races durable cancellation and when cancellation is finalized, settling complete shared-budget receipts and retaining uncertain allocations. Use the worker's confirmed checkpoint for cancellation-only CAS retries; competing checkpoints remain authoritative and the unsaved receipt is returned as an explicit provider error, including to stream event consumers.
  
  Retain validated confirmedUsage, usageComplete and providerRequestCount in Gateway attempt callbacks when a stream fails after opening. Keep complete terminal usage precedence and uncertain lower-bound receipts without retrying or falling back after output.

## 1.29.0

### Minor Changes

- 24bfb1b: Add an application-owned computer use loop for vision models with callable tools, including viewport bounds, visible element actions, no-op feedback, application-verified completion, authorization, screenshots, and step limits. Catalog Muse Spark 1.3 Contributor for portable computer use.

## 1.28.0

### Minor Changes

- Promote the opt-in MCP HTTP/OAuth entrypoints to Stable for the documented MCP
  2025-11-25 subset. Export a frozen MCP_HTTP_API_STABILITY_MANIFEST covering the
  entrypoint runtime surface; preserve host-owned credentials, explicit approvals,
  bounded requests, local-only close and no automatic tool replay.
  
  Fix MCP input enum validation accepting undeclared values, including structured
  JSON enum/const values. Add installed Core/SDK certification against the official
  MCP server over HTTPS with OAuth PKCE, refresh, approval/resume and recovery on
  Node and Bun. createMcpToolRegistry remains Beta.

## 1.27.0

### Minor Changes

- Expose focused evaluation, realtime, control-plane, operations, beta, and experimental core entrypoints. Route SDK and agent subpaths and gateway runtime imports through focused surfaces while preserving existing implementation identities and public APIs. Add focused generation cache/prompt and catalog pricing exports.
- Expose existing Google hosted-tool helpers from Gemini and Vertex through a focused Core compatibility bridge. Existing Core and SDK imports preserve their function identities and wire formats.
- Allow bounded Qwen Responses hosted search on documented model families, validate output limits, and report incomplete responses as length-limited. Preserve public URL citations across Responses streaming events and terminal snapshots without duplicate citations or replaying citation metadata as API input.
  
  Preserve Google Search grounding metadata, citation indices, queries and attribution in Gemini GenerateContent streaming through bounded, deduplicated provider-data snapshots. Document the distinct Interactions contract.
  
  Expose typed internal hosted-tool metering snapshots and per-route limit evidence. Preserve Qwen search counters, derive Gemini search units without emitting query text in public grounding snapshots, and reject unverified max_tool_calls limits. No prices or credit accounting are added.
- Expose the shared Chat Completions stream assembler and reuse it in OpenAI and Azure OpenAI. Preserve forced tool calls that complete with a provider `stop` reason, normalizing the SDK finish reason to `tool-calls`. Assemble fragmented parallel tool calls by index, retain trailing usage, reject incomplete or malformed tool streams, and cancel the response body when consumption ends. Consolidate Azure language and embedding implementations and clean up timeout resources when streaming requests fail.

## 1.26.0

### Minor Changes

- Add opt-in incremental SQLite run history, deduplicated large text artifacts and paginated history reads. Measure the active durable checkpoint separately from archived history while preserving hydrated state contracts. Persist a bounded terminal update on state-size failures so interrupted runs do not remain running.

## 1.25.0

### Minor Changes

- Add typed Qwen Cloud decision, advanced text embedding, audio inference, file transcription, image translation and world session APIs. Extend Qwen model-specific media/realtime handling and the SDK discovery catalog, preserve translation stream deltas, and derive realtime endpoints from the configured host. Core authenticated WebSockets support optional bounded binary frames for speech protocols while preserving JSON consumers.

## 1.24.0

### Minor Changes

- 29ae47c: Add optional per-field context limits and primary-source evidence, separate curated compaction candidates from evaluation artifacts, and expose deterministic opt-in auxiliary model recommendations with freshness, route, credentials, context and cost explanations. Preserve unknown costs and long-context pricing. Add verified GPT-4o mini limits to the SDK-owned catalog.
- 29ae47c: Add explicit paid-compaction route binding, durable reservations and attempt receipts. Preserve confirmed auxiliary consumption even when summary validation or persistence fails, block retries with unknown consumption, and recompute model output ceilings after compaction.
  
  Add a Beta CAS-backed shared token budget coordinator with primary-call reservations, child allotments and auxiliary-call admission, retaining unknown allocations and isolating budget ledgers from ordinary run retention.
- 29ae47c: Add optional MCP resources, resource templates and prompts contracts, and an opt-in HTTP entry with bounded Streamable HTTP transport, public-client OAuth PKCE discovery, host-owned credentials, typed authentication and indeterminate execution errors. Existing tools-only clients and tool approval defaults remain compatible.

### Patch Changes

- be12ce8: Allow shared budget reservations to represent independent remaining input, output, and total ceilings when resuming approval-paused subagents. Preserve all dimension limits, strict confirmed-usage validation, and unknown-usage reservations when provider totals exceed the input/output sum.
- 9e5715a: Reserve only a child's remaining token allowance when resuming approvals, preserving its shared budget identity and lifetime limits. Forward only pending approval decisions across repeated resumes. Release an auxiliary allocation as confirmed zero consumption when its initial checkpoint fails before dispatch, while retaining the operation ID to block unsafe retries.

## 1.24.0-next.1

### Patch Changes

- 2fa183b: Reserve only a child's remaining token allowance when resuming approvals, preserving its shared budget identity and lifetime limits. Forward only pending approval decisions across repeated resumes. Release an auxiliary allocation as confirmed zero consumption when its initial checkpoint fails before dispatch, while retaining the operation ID to block unsafe retries.

## 1.24.0-next.0

### Minor Changes

- Add optional per-field context limits and primary-source evidence, separate curated compaction candidates from evaluation artifacts, and expose deterministic opt-in auxiliary model recommendations with freshness, route, credentials, context and cost explanations. Preserve unknown costs and long-context pricing. Add verified GPT-4o mini limits to the SDK-owned catalog.
- Add explicit paid-compaction route binding, durable reservations and attempt receipts. Preserve confirmed auxiliary consumption even when summary validation or persistence fails, block retries with unknown consumption, and recompute model output ceilings after compaction.
  
  Add a Beta CAS-backed shared token budget coordinator with primary-call reservations, child allotments and auxiliary-call admission, retaining unknown allocations and isolating budget ledgers from ordinary run retention.
- Add optional MCP resources, resource templates and prompts contracts, and an opt-in HTTP entry with bounded Streamable HTTP transport, public-client OAuth PKCE discovery, host-owned credentials, typed authentication and indeterminate execution errors. Existing tools-only clients and tool approval defaults remain compatible.

## 1.23.0

### Minor Changes

- e705a21: Add configurable streaming replay retention and queue limits, including opt-in bounded tail replay for long text, object, and agent streams. Preserve full replay and text-only error behavior by default and document collect-based completion checks. Separate raw agent context input from parsed schema output in class and functional APIs. Expose operational error constructors through the agents facade and reject invalid maxSteps before generation.

### Patch Changes

- f35fafe: Persist terminal agent output redaction across successful runs and later guardrail rejection. Sanitize final state, message/step text, tool result payloads, structured output and metadata while preserving durable execution controls. Document the boundary for live streams, intermediate checkpoints and historical records.
- 4f51d78: Preserve failed subagent links and confirmed usage across terminal errors and durable recovery. Aggregate nested descendants once by run ID, expose unknown usage run IDs in budget diagnostics, and prevent replay of failed idempotent delegations. Preserve the primary execution error when saving its failure or notifying subagent completion also fails.

## 1.23.0-next.2

### Patch Changes

- Persist terminal agent output redaction across successful runs and later guardrail rejection. Sanitize final state, message/step text, tool result payloads, structured output and metadata while preserving durable execution controls. Document the boundary for live streams, intermediate checkpoints and historical records.

## 1.23.0-next.1

### Patch Changes

- 15cd12e: Preserve failed subagent links and confirmed usage across terminal errors and durable recovery. Aggregate nested descendants once by run ID, expose unknown usage run IDs in budget diagnostics, and prevent replay of failed idempotent delegations. Preserve the primary execution error when saving its failure or notifying subagent completion also fails.

## 1.23.0-next.0

### Minor Changes

- Add configurable streaming replay retention and queue limits, including opt-in bounded tail replay for long text, object, and agent streams. Preserve full replay and text-only error behavior by default and document collect-based completion checks. Separate raw agent context input from parsed schema output in class and functional APIs. Expose operational error constructors through the agents facade and reject invalid maxSteps before generation.

## 1.22.0

### Minor Changes

- 62539ac: Preserve validated terminal usage on rejected Responses tool calls without emitting unsafe calls.

## 1.21.0

### Minor Changes

- Expose updateContextCache and UpdateContextCacheOptions through the unified SDK. Providers without expiration updates fail with UnsupportedFeatureError.
- Add the optional context-cache expiration update contract and implement Vertex cache PATCH with explicit field masks, expiry validation, retries and deadlines.
- Expose source-backed model lifecycle metadata and expand the SDK Vertex catalog to partner chat and specialized models. Enable supported Claude native tools on Vertex, prompt-cache TTL validation and session affinity, while rejecting unsupported image/document sources and beta features locally.

  Enable Vertex-supported automatic Claude compaction and context editing with body beta flags and strategy validation; keep direct-only on-demand compaction rejected.

  Add a dedicated claude.countTokens client with native Claude message blocks, tools and system inputs, OAuth/location guards, bounded responses and normalized input-token counts.
- Expose realtime tool-call cancellation events with correlated IDs. Vertex maps native cancellation messages; callback sessions suppress cancelled call replays and reject late results locally while retaining the connection. Live agents propagate per-call cancellation to approval waits and tool execution through an optional session signal, retaining indeterminate durable claims when effects may still be running. This does not undo local tool side effects.
- Add a host-neutral Chat Completions transport with tool history, schema output, streaming, reasoning metadata, bounded tool arguments, cancellation and HTTP retries. Expose it as a Beta provider-construction helper.

  Route Vertex publisher/model selectors through Google-authenticated Chat Completions or publisher raw prediction, preserving Vertex provider identity and host-specific reasoning controls. Add explicit chatModel selection for self-deployed endpoints with deployment capability overrides.

  Reject partner selectors on Google-specific factories and include current GLM 5.2, Gemma 4, Llama 4 and gpt-oss 120B MaaS entries in the SDK catalog without inheriting other models' retirement dates or pricing.

  Default GPT OSS and Qwen tool requests to explicit auto choice. Reject GPT OSS required/named choices unsupported by Vertex; this fixes the live host template error when a GPT OSS tool request omits tool_choice.

  Normalize omitted GPT OSS tool descriptions to an empty string, as required by the Vertex Harmony serializer.

  Map required tool choice to the native Mistral publisher value any without changing other publishers.

  Keep self-deployed reasoning capabilities independent of hosted model names. Enforce Chat Completions capability restrictions for native tool-choice, parallel-call and response-format options and streaming. Record Jamba 1.5 retirement metadata in the Vertex catalog.

  Select hosted chat capabilities and thinking controls from exact model profiles instead of publisher/name prefixes. Unknown IDs retain text transport without advertising unverified advanced capabilities.
- Share the authenticated Node/Bun WebSocket transport through core. Vertex Live now connects with OAuth headers without a custom factory; Qwen reuses the same implementation. Keep browser transport selection separate, disable redirects, and handle handshake cancellation/timeout errors without unhandled socket events.
- Forward provider-specific embedding controls through the shared embedding API. Add Vertex embedding model validation and batching, Mistral OCR and Codestral FIM clients, and project-scoped Interactions with resumable streaming, metadata listing and Lyria 3 music generation. Export shared document extraction and text completion input types.

  Route E5 publisher embeddings through the bearer-authenticated OpenMaaS embeddings endpoint, validating vector indices and preserving input order.

  Add prompt-based DeepSeek image extraction to Vertex OCR, reject incomplete extractions and conflicting native options, and validate specialized sampling inputs and OCR page identities.

  Reject duplicate Interactions tool identifiers and indices, validate completed tool arguments, and stop/cancel the response after a terminal streaming event.

  Expose the always-present Vertex embeddingModel factory as required in the returned TypeScript type.

  Preserve all Interactions model-output steps so Lyria lyrics and captions are not discarded when the final step contains audio.

  Decode the documented Interactions arguments_delta events and normalize hosted Maps and Vertex Search tools to google_maps and retrieval. Reject unsupported hosted tool types, including Developer API File Search.

  Route Gemini Omni video models through Interactions with text/image input, inline or GCS output, model-specific resolution validation and catalog entries. Preserve Veo prediction-operation routing.

  Advertise image, document and audio input capabilities on Gemini Embedding 2, while preserving text-only capabilities on legacy and E5 embedding models.

### Patch Changes

- Preserve abnormal server WebSocket close codes and reasons in the authenticated realtime transport instead of reporting every server closure as a normal end of stream.
- Pass the previous session configuration to realtime update callbacks. Vertex Live now updates instructions through system client content instead of resending setup, and rejects immutable configuration changes before sending them.

## 1.20.0

### Minor Changes

- Normalize inline base64 image inputs with their MIME type for Qwen, OpenAI, xAI, Azure OpenAI, Meta, and OpenRouter across Chat/Responses generation and streaming. Preserve HTTP(S) and existing base64 image data URLs without mutating history. Use native base64 source blocks for Anthropic. Share the adapter serializer through Core's provider entrypoint, with explicit validation and a required MIME type for bare base64.

  Observe streamText's internal final-result rejection for consumers that only iterate eventStream or textStream, while preserving the error event and collect() rejection. Add isolated Node regressions for HTTP, network, mid-stream, cancellation, and provider error events.

## 1.19.1

### Patch Changes

- 69afb5a: Avoid polynomial regex backtracking when generating subagent tool names from identifiers containing long runs of underscores, while preserving the existing naming behavior.

## 1.19.0

### Minor Changes

- Add focused Core agent, generation, provider-helper, and catalog entrypoints. Migrate the Agents root, SDK runtime/catalog, and provider helper imports away from the complete Core aggregation while preserving existing public exports. Qwen also uses the focused provider helpers while retaining its multimodal and realtime behavior.

  Separate agent, workflow, and artifact persistence backends and the file generation cache into internal modules without changing schemas, key formats, leases, approvals, or backend behavior. Keep the legacy Core catalog frozen and compatible.

  Modularize agent execution helpers and shared type domains behind compatible facades, preserving public signatures and run-view streaming.
- Add model-aware React media inputs and video rendering, bounded agent execution summaries and hierarchy, and an optional browser realtime voice hook with PCM audio and a server-owned WebSocket relay. Expose optional realtime interruption and implement Qwen response cancellation. Keep provider credentials and tool execution on the server.

  Fix resumed tool approvals so the original tool card completes and the final response remains an assistant message. Include a runnable Qwen Omni/voice example and browser regression coverage for uploads, approvals, replay, microphone capture and interruption.

  Refresh chat spacing, composer focus, responsive prompt cards and agent status badges while preserving theme tokens. Modernize the example's voice controls with explicit microphone state, surfaced action errors and a keyboard alternative. Request PCM output in the voice example and avoid idle provider cancellation when only local playback needs clearing.

## 1.18.0

### Minor Changes

- Add persisted task outcomes that distinguish technical completion from indeterminate effects, and a Beta API for verified external-effect reconciliation with audit history, lease fencing, replay protection, and restart recovery. Serialize file-store journal CAS and lease mutations. Agent evaluations exclude pending reconciliation from passing cases.

## 1.17.0

### Minor Changes

- a909491: Add catalog-backed model cost valuation with cache breakdown, long-context pricing, explicit reasoning semantics, provenance and unknown-cost handling. Gateway costAccounting adds opt-in request quotes and per-attempt reported valuations without changing the legacy rate budget or retrying successful calls on accounting errors.
- 66162f8: Isolate idempotent agent group members by stable identity, reject key collisions, and report pending and cancelled group states instead of premature completion. Existing callers must handle the expanded group status union and reconcile legacy shared group keys before replay.

  Preserve complete reported TokenUsage in gateway text/object generation and streaming collection, estimating only missing base counters.
- 631b733: Add optional FIFO maxConcurrency to agent groups, preserving output order and default parallelism. Cancel queued members before model execution or store claims and drain pending entries after fail-fast cancellation.
- a909491: Add opt-in local circuit breaking and explainable adaptive gateway routing, portable agent history import, and configured agent composition with durable route binding.

  Allow explicitly independent ordinary tools to overlap with subagents configured while keeping serial barriers and journal completion ordering. Reuse validated checkpoint serialization without removing persistence boundaries, and measure the normalized next revision for state limits.

## 1.16.1

### Patch Changes

- Update provider dependencies and Zod to current stable releases. MCP output schemas now enforce uniqueItems, property-count and contains constraints through Zod 4.6.3. Bedrock requires Node.js 20 or newer; Vertex requires Node.js 22 or newer to match their upstream SDKs. Other packages retain their runtime requirements.

## 1.16.0

### Minor Changes

- 0679e5c: Add GPT-Live-1 server WebSocket sessions with continuous audio, timestamped transcripts, client delegation, context appends, input muting and acknowledged close with final usage. Add the provider-neutral runRealtimeDelegations bridge for application-owned agents, with bounded context, serialized backend tasks, duplicate detection and cancellation. Keep full-duplex sessions separate from the turn-based streamLiveAgent lifecycle. Add the model to the SDK catalog without inventing token pricing for duration-billed voice. Responses-managed delegation, browser WebRTC and SIP are not implemented by this adapter.

## 1.15.0

### Minor Changes

- Preserve response usage, finish reason and paired diagnostics when strict tool-name validation rejects a batch. Add ToolNotRegisteredError and explicit unknownToolMode recovery bounded by model steps and agent budgets, without executing or approving unknown calls.

## 1.14.0

### Minor Changes

- ca4cc73: Add opt-in toolExecution.validationErrorMode="tool-result" to return sanitized schema validation errors to the model without executing or approving invalid calls. Preserve strict validation by default, correlate results across mixed batches and approval resumes, and account for current tool errors in agent budget preflight.

## 1.13.0

### Minor Changes

- Expose the shared structured output prompt helper through Core and SDK. Resolve Gateway auto object mode per destination without restarting tool loops, including fallback between native and prompted output.

  Prevent uncooperative stream cleanup from blocking timeout or cancellation. Record terminal stream attempts, reject provider error events consistently, sanitize all attempt diagnostics, and honor bounded Retry-After delays.

- Preserve approval policies, tool choice and lifecycle hooks in object generation. Treat provider stream error events as terminal failures before executing buffered tools.

  Expose withResponseRetry in Core and SDK and use it for OpenAI, Anthropic, Gemini and Qwen language generation/stream startup. Honor Retry-After and share timeout signals with retry waits. Cancel DeepSeek backoff on timeout. Preserve exact Uint8Array and Buffer view boundaries when uploading files through Meta and xAI.

### Patch Changes

- Fix persisted agent compaction counting model usage twice and use current response usage for per-step budget preflight, with or without a run store. Preserve correlated tool-call, approval, and result groups across compaction boundaries, including parallel calls. Serialize synthetic assistant text as output_text in OpenAI Responses while retaining its role and native output metadata.

## 1.12.0

### Minor Changes

- 744dec7: Add an optional model tool-history capability and an opt-in discriminated JSON tool-result format. OpenAI and Qwen Chat/Responses, and DeepSeek Chat, preserve all tool results and can explicitly serialize success/error envelopes for gateway continuation. Existing direct SDK calls retain raw result serialization. Gateway routing honors adapter-declared support, enables cross-provider fallback without replaying resolved tools, and rejects explicit private-thinking replay for the portable DeepSeek/Qwen subset. Their default portable replay runs without thinking.

## 1.11.0

### Minor Changes

- ed84fd9: Add a Beta, schema-versioned provider conformance contract with strict evidence states, TTL expiry, redaction, baseline comparison, fail-closed gates, JSON/Markdown reporting, installed-package evidence, and CI provenance support.

## 1.10.0

### Minor Changes

- 8faf5c9: Add sanitized provider tool-call diagnostics, durable Agent error metadata, and fail-closed OpenAI Responses tool-call assembly that waits for terminal completion before local policy or execution.

## 1.9.1

### Patch Changes

- 0ed1991: Keep delayed worker heartbeats fail-closed after lease expiry, and use bounded release coordination with late cleanup so stalled monitors cannot hang or recreate worker ownership.

## 1.9.0

### Minor Changes

- 4b3a4ec: Add a Beta, instance-local model resolver for explicit `provider/model` identifiers, application aliases, typed preflight failures, and immutable trace/budget metadata while preserving direct provider factories as the canonical path.

## 1.8.0

### Minor Changes

- Add Beta comparative model evaluation suites, built-in scorers, reports, cost and latency summaries, regression thresholds, report comparison, and local CLI commands.

  Add provider-scoped default catalog provenance, focused SDK runtime/workflow/UI/evaluation entrypoints, and an explicit Experimental helper for validated raw provider-option passthrough. Align the stability manifest helpers with their documented Stable contract.

## 1.7.0

### Minor Changes

- Harden the shared runtime and make its architectural boundaries explicit. File-backed generation caches now use private atomic hashed storage with bounded reads, safe cache-key canonicalization, and explicit authentication scopes; abort composition preserves reasons and supports cleanup; and circuit breakers cover streamed failures with per-model half-open probes.

  Add focused Core entrypoints, discriminated Beta capability profiles, provider-neutral resource dispatch, and generic callable adapters that retain every provider's modeled options. The SDK now owns the release-managed default model catalog, exposes explicit Beta and Experimental entrypoints, and machine-checks its curated relationship to Core exports.

## 1.6.0

### Minor Changes

- Promote Artifact Service, Model Catalog, OpenTelemetry adapters, and the `zhivex-ai` CLI to Stable contracts. Add bounded artifact policies, immutable versioned catalog snapshots, a commit-pinned privacy-first GenAI telemetry contract with model/agent/tool/workflow spans and metrics, official OpenTelemetry SDK lifecycle coverage, strict CLI argument validation, and installed-package CLI/Postgres smoke evidence.

## 1.5.0

### Minor Changes

- Promote SQLite/Postgres workflow state, workflow evaluation baselines and regression gates, and the focused Agent Control Plane contract to Stable. Add fail-closed real-database CI and installed-package certification, versioned workflow evaluation baseline/gate APIs with CLI support, and schema-validated durable single-consumer approval resume through `@zhivex-ai/agents/control-plane`.

## 1.4.0

### Minor Changes

- fc64a26: Promote the shared realtime and live-agent contract to Stable. Harden session
  lifecycle, browser transport and frame encoding, tool-call deduplication,
  post-tool continuation, cancellation, durable idempotency, memory context, and
  fail-closed approvals. Correct provider capability claims and Google/Qwen Live
  protocol handling, and add deterministic installed-package plus live
  Gemini/Qwen/OpenAI certification gates.

## 1.3.0

### Minor Changes

- Add native Z.ai support for GLM-5.3 and GLM-5.2 with model-aware thinking controls, streamed and non-streamed reasoning preservation, function-tool loops, JSON-object structured output, Retry-After-aware backoff, catalog and Gateway registration, CLI scaffolding, and opt-in live smoke coverage.

### Patch Changes

- Add first-class Muse Spark 1.2 support, align tool choice with the authenticated Meta contract, repair retry and Responses streaming behavior in the direct Meta Model API adapter, and add current Muse Glimmer 30B routes for Ollama and OpenRouter with catalog, documentation, and regression coverage.

## 1.2.0

### Minor Changes

- Bring the Ollama adapter up to date with the native REST contract: use object-shaped tool arguments and correlated tool results, surface mid-stream NDJSON errors, preserve thinking through streamed and non-streamed tool loops, expose shared reasoning controls, and add first-class authenticated Ollama Cloud access. Refresh the default Ollama catalog with current Gemma 4, Qwen 3.5, Qwen 3, GPT-OSS, and EmbeddingGemma entries.

## 1.1.2

### Patch Changes

- 888bf99: Fix Postgres-backed agent state, tool-journal, and memory JSON persistence, retry the catalog conflict raised by concurrent table initialization, and publish file-backed execution claims atomically.
- Harden durable subagent recovery, file-store revision CAS, supervised approvals, ledger redaction, artifact integrity, authenticated redirects, provider diagnostics, remote-media policies, Formula tool names, local CLI exports, and release artifact trust boundaries.

## 1.1.1

### Patch Changes

- 0b8ecd5: Add first-class support for the production `qwen3.8-max` contract, including standard Model Studio endpoints, hybrid reasoning, multimodal input, tools, structured output, catalog metadata, documentation, examples, and regression coverage while preserving the separate Token Plan preview behavior.

## 1.1.0

### Minor Changes

- 4188b59: Graduate the declarative workflow runtime, replay and schema contracts, and the in-memory and file-backed workflow state services from Beta to Stable. SQL workflow state services, workflow evaluations, artifact helpers, and CLI workflows remain Beta.

### Patch Changes

- 4188b59: Write file-backed agent, workflow, artifact, and session state through atomic private-file replacements so concurrent readers cannot observe truncated JSON.

## 1.0.3

### Patch Changes

- Fix bodyless HTTP tool responses in Node, honor Qwen realtime frame limits, and refresh GPT-5.6 Terra and Luna pricing.

## 1.0.2

### Patch Changes

- 748944f: Harden credentialed endpoints, uploads, response and stream bounds, cancellation, provider resource identifiers, agent persistence and approvals, gateway routing, React chat rendering, local CLI output, and release provenance verification.

## 1.0.1

### Patch Changes

- Add production-ready support for Gemini 3.6 Flash, Gemini 3.5 Flash-Lite, and the Token Plan-only Qwen 3.8 Max Preview, including model-specific request validation, catalog metadata, documentation, examples, and regression coverage.

## 1.0.0

### Major Changes

- 1150a70: Harden the stable agent and SDK-managed MCP boundaries.

  - Add resumable local-tool approvals with atomic batch preflight, replay-bound decisions, optional signatures, durable approval history, and provider-data isolation.
  - Add typed ephemeral agent context, tool enablement and input/output guardrails, tool error recovery, and schema-validated final agent output.
  - Bind durable runs to canonical harness and execution-environment fingerprints, add app-owned execution authorization, and reject mismatched resumes before side effects.
  - Add durable context compaction with replay and streaming records, plus parent-promoted subagent approvals that resume the same child run.
  - Treat MCP server annotations as untrusted by default, require explicit trust for read-only auto-execution, bound paginated tool discovery, validate declared structured output, and propagate cancellation, timeouts, and idempotency.
  - Propagate AgentCore MCP pagination and cancellation through the Bedrock transport.

  This is a major change because SDK-managed MCP tools that previously auto-executed from an unauthenticated `readOnlyHint` now require approval unless `trustServerToolAnnotations: true` is configured explicitly.

### Minor Changes

- 63f9930: Add the first Zhivex React chat package with headless state, fetch/SSE transport, accessible customizable components, and Runner-aware UI streaming.
