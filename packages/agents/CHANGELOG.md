# @zhivex-ai/agents

## 1.16.0

### Minor Changes

- 0f350c1: Infer the type of `result.output` in `generateText()` and `streamText()`, and in the gateway's `generate()` and `streamText()`, from the `output` option. Accept Standard Schema validators, including asynchronous ones, in `Output.object()`, `generateObject()`, `streamObject()`, `tool()`, `dynamicTool()`, agent `outputSchema` and `contextSchema`, and the gateway's object methods. Core wraps each validator in a Zod schema, so existing schema types are unchanged. Validators that do not provide JSON Schema take a `jsonSchema` option (`outputJsonSchema` on agents). Deprecate `toolsContext`, `PrepareStepInfo.stepNumber`, and `inputSchema` on `tool()` in favor of `toolContext: { context }`, `step`, and `schema`; the aliases keep working in 1.x.
- 5cde66f: Share tool execution, journaling, and checkpoints between `runAgent()` and `streamLiveAgent()`. Live agents now enforce per-tool `isEnabled`, `inputGuardrails`, `outputGuardrails`, and `onError`, which they previously ignored. They also journal an `undefined` tool output as `null`, continue with the persisted output after a lost journal acknowledgement, and fail with `IndeterminateToolExecutionError` when an MCP call times out after dispatch. Cancelling a live run while a tool may have taken effect still rejects with the abort error and records `INDETERMINATE_TOOL_EXECUTION` in `state.error`. Live state includes `taskOutcome`, which also lists calls the provider cancelled. `@zhivex-ai/agents` re-exports `IndeterminateToolExecutionError`, `AgentRunStoreCapabilities` from `/ops`, and `getAgentApprovalQueueErrorCode` with its `AgentApprovalQueueErrorCode` type from `/control-plane`.

### Patch Changes

- 672ba9a: Add the experimental, opt-in `redaction.reasoning` channel. `"hide"` removes and `"redact"` masks reasoning in returned results and stream events, while the provider and durable agent state keep the original reasoning.
- 26e7257: Run `generateText` and `streamText` on one shared step executor. `finish` events from `streamText` now include `scope` to distinguish the end of a step (`"step"`) from the end of the call (`"operation"`). Set `missingFinishMode: "error"` on `streamText` or `streamObject` to fail when a model stream ends without a `finish` event.
- Updated dependencies [0f350c1]
- Updated dependencies [4540676]
- Updated dependencies [a5b9669]
- Updated dependencies [672ba9a]
- Updated dependencies [5cde66f]
- Updated dependencies [26e7257]
  - @zhivex-ai/core@1.45.0

## 1.15.0

### Minor Changes

- 27475ee: Recognize core errors across duplicate installed copies of `@zhivex-ai/core` with `instanceof`. Add `externalEffects` to `ToolDefinition` so interrupted side-effecting tools stop with an unknown outcome; the OpenAI computer metadata remains an alias. Leave a journaled tool execution indeterminate when saving its result fails after the tool returned, and reject `policy.leaseMode: "required"` when the store does not support leases.

### Patch Changes

- f784cf5: Enable lease-fenced reconciliation on SQLite and PostgreSQL agent stores, split session backends out of the runner facade, share journal replay helpers between text and live agents, declare MiniMax tier-c agent capabilities, route Qwen satellite modules through `core/provider`, and make Gateway the sole retry owner for routed model calls.
- 64d7ccb: Stop `generateText` between steps when `abortSignal` is aborted, even if the model ignores the signal. When output redaction leaves a step's text unchanged, `streamText` now keeps the collected part order and text `providerMetadata`. Collected stream output also masks matches that only appear inside a single text part.
- Updated dependencies [f784cf5]
- Updated dependencies [789e54b]
- Updated dependencies [27475ee]
- Updated dependencies [64d7ccb]
- Updated dependencies [4146b75]
- Updated dependencies [fb72c67]
- Updated dependencies [def3a0d]
- Updated dependencies [ad1962a]
- Updated dependencies [bd3ae93]
- Updated dependencies [dc8e9dc]
  - @zhivex-ai/core@1.44.0

## 1.14.0

### Minor Changes

- 19efb76: Add scoped control-plane and run-tree reads. Share the execution lifecycle across run and stream, validate terminal responses before publishing success, and recover pending validation without another provider request.

  Preserve winning checkpoints, partial approvals, step receipts and budgets on resume. Journal dynamically prepared tools, isolate duplicate realtime requests, release worker leases on cleanup failures and reduce repeated subagent tree lookups.

### Patch Changes

- Updated dependencies [19efb76]
  - @zhivex-ai/core@1.43.0

## 1.13.2

### Patch Changes

- 87d599e: Validate the effective model and messages after step preparation, including audio, reasoning and structured output. Preserve the last responding model in durable agent state. Bedrock Converse rejects conflicting model IDs and unsupported media and advertises reasoning only for mapped families.

  Gateway resolves capabilities per destination, keeps model selection and attempt reporting aligned, excludes tools from exact caching and accepts equivalent route bindings with reordered keys.
- Updated dependencies [87d599e]
  - @zhivex-ai/core@1.41.3

## 1.13.1

### Patch Changes

- ec101e9: Improve npm discoverability: add governance and agent keywords to the SDK, core, and agents packages, and point `@zhivex-ai/core` readers to `@zhivex-ai/sdk` as the recommended entry point.
- Updated dependencies [ec101e9]
  - @zhivex-ai/core@1.41.1

## 1.13.0

### Minor Changes

- e97ac3f: Expose capability-derived agent support tiers and the optional durableAgent flag. Add live-certification display metadata independently of the derived tier, and correct tool-less Qwen and Gemini realtime surfaces to Tier C. Qwen Omni 3.8 realtime remains Tier B pending live certification.

### Patch Changes

- Updated dependencies [938d483]
- Updated dependencies [e97ac3f]
  - @zhivex-ai/core@1.38.0

## 1.12.0

### Minor Changes

- 0e7c9f6: Add an experimental fail-closed egress allowlist, beta Latin American redaction detectors, and configurable generateText and streamText redaction for tool inputs and tool results. Agent definitions can carry the same options, and a gateway denies a target before cache or network access.

### Patch Changes

- Updated dependencies [d3f6e4c]
- Updated dependencies [d3f6e4c]
- Updated dependencies [0e7c9f6]
  - @zhivex-ai/core@1.34.0

## 1.11.0

### Minor Changes

- d0a4d08: Allow explicit JSON-safe `maxSteps: "unlimited"` in generation and agent runs, including streaming, resume, state and run-view events. Numeric defaults and independent finite operation/budget limits are preserved. Consumers of maxSteps in state and events must narrow the number/string union before arithmetic; older SDK readers must be upgraded before enabling unlimited persisted runs. Clarify existing optional run-policy timeout semantics without adding or relaxing request/tool timeouts.

### Patch Changes

- Updated dependencies [d0a4d08]
- Updated dependencies [21ac5a2]
  - @zhivex-ai/core@1.31.0

## 1.10.3

### Patch Changes

- 6ec00f8: Retry cancellation revision conflicts with bounded reloads, persist tree cancellation intent before discovery, and preserve terminal descendants. Check durable ancestry around execution admission and before model/tool dispatch so late child claims observe cancellation. Preserve cancellation plus confirmed response evidence when checkpoint writes race it. Tree cancellation remains cooperative; the generic store contract does not provide an atomic cross-run admission fence.
  
  Honor cancellation when pending memory initialization completes or fails, before input guardrails or model dispatch, while preserving persisted memory opt-out and initialization claims.
  
  Retry response checkpoint conflicts only when an immutable, store-bound successful checkpoint proves one cancellation-only revision transition. Recheck every retry and reject intervening checkpoints, overlapping responses, unknown baselines and changed durable metadata or memory opt-out, preserving the authoritative state.
- fbbd7a1: Bound OpenAI PTC continuations by cumulative output tokens and actual provider request limits. Disable automatic PTC request retries and preserve confirmed versus uncertain consumption in sanitized errors and durable agent accounting. Count internal requests against Gateway limits, fail closed before extra requests under per-step token/admission/spend reservations, and clean up failed PTC streams before returning an iterator. Unsafe durable PTC failures cannot automatically resume.
  
  Preserve dispatched-request receipts when failure races durable cancellation and when cancellation is finalized, settling complete shared-budget receipts and retaining uncertain allocations. Use the worker's confirmed checkpoint for cancellation-only CAS retries; competing checkpoints remain authoritative and the unsaved receipt is returned as an explicit provider error, including to stream event consumers.
  
  Retain validated confirmedUsage, usageComplete and providerRequestCount in Gateway attempt callbacks when a stream fails after opening. Keep complete terminal usage precedence and uncertain lower-bound receipts without retrying or falling back after output.
- b1645cf: Add per-invocation memory opt-out for agent runs, streams, resumes, and declared subagents with a persisted disabled policy that survives resumes, while preserving defaults for independent runs and legacy unmarked states.
  
  Claim execution ownership before initializing idempotent memory, including custom stores without leases and runs with leases disabled, so concurrent retries cannot duplicate memory reads.
- Updated dependencies [6ec00f8]
- Updated dependencies [0ea5598]
- Updated dependencies [6f95dac]
- Updated dependencies [fbbd7a1]
- Updated dependencies [b1645cf]
  - @zhivex-ai/core@1.30.0

## 1.10.2

### Patch Changes

- Expose focused evaluation, realtime, control-plane, operations, beta, and experimental core entrypoints. Route SDK and agent subpaths and gateway runtime imports through focused surfaces while preserving existing implementation identities and public APIs. Add focused generation cache/prompt and catalog pricing exports.
- Updated dependencies
- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.27.0

## 1.10.1

### Patch Changes

- Add opt-in incremental SQLite run history, deduplicated large text artifacts and paginated history reads. Measure the active durable checkpoint separately from archived history while preserving hydrated state contracts. Persist a bounded terminal update on state-size failures so interrupted runs do not remain running.
- Updated dependencies
  - @zhivex-ai/core@1.26.0

## 1.10.0

### Minor Changes

- 29ae47c: Add explicit paid-compaction route binding, durable reservations and attempt receipts. Preserve confirmed auxiliary consumption even when summary validation or persistence fails, block retries with unknown consumption, and recompute model output ceilings after compaction.
  
  Add a Beta CAS-backed shared token budget coordinator with primary-call reservations, child allotments and auxiliary-call admission, retaining unknown allocations and isolating budget ledgers from ordinary run retention.

### Patch Changes

- be12ce8: Allow shared budget reservations to represent independent remaining input, output, and total ceilings when resuming approval-paused subagents. Preserve all dimension limits, strict confirmed-usage validation, and unknown-usage reservations when provider totals exceed the input/output sum.
- 9e5715a: Reserve only a child's remaining token allowance when resuming approvals, preserving its shared budget identity and lifetime limits. Forward only pending approval decisions across repeated resumes. Release an auxiliary allocation as confirmed zero consumption when its initial checkpoint fails before dispatch, while retaining the operation ID to block unsafe retries.
- Updated dependencies [be12ce8]
- Updated dependencies [29ae47c]
- Updated dependencies [29ae47c]
- Updated dependencies [9e5715a]
- Updated dependencies [29ae47c]
  - @zhivex-ai/core@1.24.0

## 1.10.0-next.1

### Patch Changes

- 2fa183b: Reserve only a child's remaining token allowance when resuming approvals, preserving its shared budget identity and lifetime limits. Forward only pending approval decisions across repeated resumes. Release an auxiliary allocation as confirmed zero consumption when its initial checkpoint fails before dispatch, while retaining the operation ID to block unsafe retries.
- Updated dependencies [2fa183b]
  - @zhivex-ai/core@1.24.0-next.1

## 1.10.0-next.0

### Minor Changes

- Add explicit paid-compaction route binding, durable reservations and attempt receipts. Preserve confirmed auxiliary consumption even when summary validation or persistence fails, block retries with unknown consumption, and recompute model output ceilings after compaction.
  
  Add a Beta CAS-backed shared token budget coordinator with primary-call reservations, child allotments and auxiliary-call admission, retaining unknown allocations and isolating budget ledgers from ordinary run retention.

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.24.0-next.0

## 1.9.0

### Minor Changes

- e705a21: Add configurable streaming replay retention and queue limits, including opt-in bounded tail replay for long text, object, and agent streams. Preserve full replay and text-only error behavior by default and document collect-based completion checks. Separate raw agent context input from parsed schema output in class and functional APIs. Expose operational error constructors through the agents facade and reject invalid maxSteps before generation.

### Patch Changes

- f35fafe: Persist terminal agent output redaction across successful runs and later guardrail rejection. Sanitize final state, message/step text, tool result payloads, structured output and metadata while preserving durable execution controls. Document the boundary for live streams, intermediate checkpoints and historical records.
- 4f51d78: Preserve failed subagent links and confirmed usage across terminal errors and durable recovery. Aggregate nested descendants once by run ID, expose unknown usage run IDs in budget diagnostics, and prevent replay of failed idempotent delegations. Preserve the primary execution error when saving its failure or notifying subagent completion also fails.
- Updated dependencies [f35fafe]
- Updated dependencies [4f51d78]
- Updated dependencies [e705a21]
  - @zhivex-ai/core@1.23.0

## 1.9.0-next.2

### Patch Changes

- Persist terminal agent output redaction across successful runs and later guardrail rejection. Sanitize final state, message/step text, tool result payloads, structured output and metadata while preserving durable execution controls. Document the boundary for live streams, intermediate checkpoints and historical records.
- Updated dependencies
  - @zhivex-ai/core@1.23.0-next.2

## 1.9.0-next.1

### Patch Changes

- 15cd12e: Preserve failed subagent links and confirmed usage across terminal errors and durable recovery. Aggregate nested descendants once by run ID, expose unknown usage run IDs in budget diagnostics, and prevent replay of failed idempotent delegations. Preserve the primary execution error when saving its failure or notifying subagent completion also fails.
- Updated dependencies [15cd12e]
  - @zhivex-ai/core@1.23.0-next.1

## 1.9.0-next.0

### Minor Changes

- Add configurable streaming replay retention and queue limits, including opt-in bounded tail replay for long text, object, and agent streams. Preserve full replay and text-only error behavior by default and document collect-based completion checks. Separate raw agent context input from parsed schema output in class and functional APIs. Expose operational error constructors through the agents facade and reject invalid maxSteps before generation.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.23.0-next.0

## 1.8.0

### Minor Changes

- Add model-aware React media inputs and video rendering, bounded agent execution summaries and hierarchy, and an optional browser realtime voice hook with PCM audio and a server-owned WebSocket relay. Expose optional realtime interruption and implement Qwen response cancellation. Keep provider credentials and tool execution on the server.
  
  Fix resumed tool approvals so the original tool card completes and the final response remains an assistant message. Include a runnable Qwen Omni/voice example and browser regression coverage for uploads, approvals, replay, microphone capture and interruption.
  
  Refresh chat spacing, composer focus, responsive prompt cards and agent status badges while preserving theme tokens. Modernize the example's voice controls with explicit microphone state, surfaced action errors and a keyboard alternative. Request PCM output in the voice example and avoid idle provider cancellation when only local playback needs clearing.

### Patch Changes

- Add focused Core agent, generation, provider-helper, and catalog entrypoints. Migrate the Agents root, SDK runtime/catalog, and provider helper imports away from the complete Core aggregation while preserving existing public exports. Qwen also uses the focused provider helpers while retaining its multimodal and realtime behavior.
  
  Separate agent, workflow, and artifact persistence backends and the file generation cache into internal modules without changing schemas, key formats, leases, approvals, or backend behavior. Keep the legacy Core catalog frozen and compatible.
  
  Modularize agent execution helpers and shared type domains behind compatible facades, preserving public signatures and run-view streaming.
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.19.0

## 1.7.0

### Minor Changes

- Add persisted task outcomes that distinguish technical completion from indeterminate effects, and a Beta API for verified external-effect reconciliation with audit history, lease fencing, replay protection, and restart recovery. Serialize file-store journal CAS and lease mutations. Agent evaluations exclude pending reconciliation from passing cases.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.18.0

## 1.6.0

### Minor Changes

- 66162f8: Isolate idempotent agent group members by stable identity, reject key collisions, and report pending and cancelled group states instead of premature completion. Existing callers must handle the expanded group status union and reconcile legacy shared group keys before replay.
  
  Preserve complete reported TokenUsage in gateway text/object generation and streaming collection, estimating only missing base counters.
- 631b733: Add optional FIFO maxConcurrency to agent groups, preserving output order and default parallelism. Cancel queued members before model execution or store claims and drain pending entries after fail-fast cancellation.
- a909491: Add opt-in local circuit breaking and explainable adaptive gateway routing, portable agent history import, and configured agent composition with durable route binding.
  
  Allow explicitly independent ordinary tools to overlap with subagents configured while keeping serial barriers and journal completion ordering. Reuse validated checkpoint serialization without removing persistence boundaries, and measure the normalized next revision for state limits.

### Patch Changes

- Updated dependencies [a909491]
- Updated dependencies [66162f8]
- Updated dependencies [631b733]
- Updated dependencies [a909491]
  - @zhivex-ai/core@1.17.0

## 1.5.0

### Minor Changes

- 0679e5c: Add GPT-Live-1 server WebSocket sessions with continuous audio, timestamped transcripts, client delegation, context appends, input muting and acknowledged close with final usage. Add the provider-neutral runRealtimeDelegations bridge for application-owned agents, with bounded context, serialized backend tasks, duplicate detection and cancellation. Keep full-duplex sessions separate from the turn-based streamLiveAgent lifecycle. Add the model to the SDK catalog without inventing token pricing for duration-billed voice. Responses-managed delegation, browser WebRTC and SIP are not implemented by this adapter.

### Patch Changes

- Updated dependencies [0679e5c]
  - @zhivex-ai/core@1.16.0

## 1.4.1

### Patch Changes

- Preserve response usage, finish reason and paired diagnostics when strict tool-name validation rejects a batch. Add ToolNotRegisteredError and explicit unknownToolMode recovery bounded by model steps and agent budgets, without executing or approving unknown calls.
- Updated dependencies
  - @zhivex-ai/core@1.15.0

## 1.4.0

### Minor Changes

- ca4cc73: Add opt-in toolExecution.validationErrorMode="tool-result" to return sanitized schema validation errors to the model without executing or approving invalid calls. Preserve strict validation by default, correlate results across mixed batches and approval resumes, and account for current tool errors in agent budget preflight.

### Patch Changes

- Updated dependencies [ca4cc73]
  - @zhivex-ai/core@1.14.0

## 1.3.1

### Patch Changes

- Fix persisted agent compaction counting model usage twice and use current response usage for per-step budget preflight, with or without a run store. Preserve correlated tool-call, approval, and result groups across compaction boundaries, including parallel calls. Serialize synthetic assistant text as output_text in OpenAI Responses while retaining its role and native output metadata.
- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.13.0

## 1.3.0

### Minor Changes

- 8faf5c9: Add sanitized provider tool-call diagnostics, durable Agent error metadata, and fail-closed OpenAI Responses tool-call assembly that waits for terminal completion before local policy or execution.

### Patch Changes

- Updated dependencies [8faf5c9]
  - @zhivex-ai/core@1.10.0

## 1.2.0

### Minor Changes

- Promote SQLite/Postgres workflow state, workflow evaluation baselines and regression gates, and the focused Agent Control Plane contract to Stable. Add fail-closed real-database CI and installed-package certification, versioned workflow evaluation baseline/gate APIs with CLI support, and schema-validated durable single-consumer approval resume through `@zhivex-ai/agents/control-plane`.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.5.0

## 1.1.0

### Minor Changes

- fc64a26: Promote the shared realtime and live-agent contract to Stable. Harden session
  lifecycle, browser transport and frame encoding, tool-call deduplication,
  post-tool continuation, cancellation, durable idempotency, memory context, and
  fail-closed approvals. Correct provider capability claims and Google/Qwen Live
  protocol handling, and add deterministic installed-package plus live
  Gemini/Qwen/OpenAI certification gates.

### Patch Changes

- Updated dependencies [fc64a26]
  - @zhivex-ai/core@1.4.0

## 1.0.2

### Patch Changes

- Harden durable subagent recovery, file-store revision CAS, supervised approvals, ledger redaction, artifact integrity, authenticated redirects, provider diagnostics, remote-media policies, Formula tool names, local CLI exports, and release artifact trust boundaries.
- Updated dependencies [888bf99]
- Updated dependencies
  - @zhivex-ai/core@1.1.2

## 1.0.1

### Patch Changes

- 748944f: Harden credentialed endpoints, uploads, response and stream bounds, cancellation, provider resource identifiers, agent persistence and approvals, gateway routing, React chat rendering, local CLI output, and release provenance verification.
- Updated dependencies [748944f]
  - @zhivex-ai/core@1.0.2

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

### Patch Changes

- Updated dependencies [63f9930]
- Updated dependencies [1150a70]
  - @zhivex-ai/core@1.0.0
