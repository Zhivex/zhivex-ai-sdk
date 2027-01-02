# @zhivex-ai/gateway

## 1.11.0

### Minor Changes

- 0f350c1: Infer the type of `result.output` in `generateText()` and `streamText()`, and in the gateway's `generate()` and `streamText()`, from the `output` option. Accept Standard Schema validators, including asynchronous ones, in `Output.object()`, `generateObject()`, `streamObject()`, `tool()`, `dynamicTool()`, agent `outputSchema` and `contextSchema`, and the gateway's object methods. Core wraps each validator in a Zod schema, so existing schema types are unchanged. Validators that do not provide JSON Schema take a `jsonSchema` option (`outputJsonSchema` on agents). Deprecate `toolsContext`, `PrepareStepInfo.stepNumber`, and `inputSchema` on `tool()` in favor of `toolContext: { context }`, `step`, and `schema`; the aliases keep working in 1.x.

### Patch Changes

- Updated dependencies [0f350c1]
- Updated dependencies [4540676]
- Updated dependencies [a5b9669]
- Updated dependencies [672ba9a]
- Updated dependencies [5cde66f]
- Updated dependencies [26e7257]
  - @zhivex-ai/core@1.45.0

## 1.10.0

### Minor Changes

- 434198e: Accept `streamBuffer`, `redaction`, `toolApprovalPolicy`, `stopWhen`, `prepareStep`, `topP` and `output` on gateway requests, and `streamBuffer` as a gateway default. Responses expose `output` and `approvalRequests`. Requests with hooks or redaction bypass the cache, and `prepareStep` cannot replace the routed model. Opt in to custom provider IDs with a type argument such as `createGateway<GatewayProviderId | "acme">(config)`; the default remains the built-in union.

### Patch Changes

- f784cf5: Enable lease-fenced reconciliation on SQLite and PostgreSQL agent stores, split session backends out of the runner facade, share journal replay helpers between text and live agents, declare MiniMax tier-c agent capabilities, route Qwen satellite modules through `core/provider`, and make Gateway the sole retry owner for routed model calls.
- 27475ee: Recognize core errors raised by a different installed copy of `@zhivex-ai/core`, preserving tool-call replay restrictions, confirmed usage, non-retryable classification, and `retryAfterMs`.
- e19043d: Use the shared Core converter for tool inputs and native structured output. Providers that only convert schemas no longer declare their own Zod dependency. Gateway derives its schema type from the Core structured output contract. Applications that import Zod directly should declare it in their own dependencies.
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

## 1.9.0

### Minor Changes

- 1d4a84f: Accept MiniMax in gateway provider selection and model routing.

### Patch Changes

- Updated dependencies [1d4a84f]
  - @zhivex-ai/core@1.41.4

## 1.8.4

### Patch Changes

- 87d599e: Validate the effective model and messages after step preparation, including audio, reasoning and structured output. Preserve the last responding model in durable agent state. Bedrock Converse rejects conflicting model IDs and unsupported media and advertises reasoning only for mapped families.

  Gateway resolves capabilities per destination, keeps model selection and attempt reporting aligned, excludes tools from exact caching and accepts equivalent route bindings with reordered keys.
- Updated dependencies [87d599e]
  - @zhivex-ai/core@1.41.3

## 1.8.3

### Patch Changes

- Add native Gemini Decisions through `createGemini().decisionModel()`, defaulting to `gemini-decision-1`. Support predicates, choices and rubric scores over text, image, audio, video and PDF evidence, inline base64 or HTTPS/Files API URIs, media resolution, predicate criteria, confidence and per-modality token usage.
  
  Extend portable decision contracts and capability-gated validation for multimodal inputs. Preserve the existing input limits and accepted formats of other providers. Let the gateway snapshot large requests within the tightest selected destination budget before any network attempt. Add the model to the SDK catalog, tests and usage documentation.
- Updated dependencies
  - @zhivex-ai/core@1.39.0

## 1.8.2

### Patch Changes

- e3f4af2: Forward optional Decisions `promptCacheKey`, `promptCacheOptions`, and `safetyIdentifier` when a caller sets them. Routing defaults are unchanged.
- Updated dependencies [e3f4af2]
  - @zhivex-ai/core@1.37.0

## 1.8.1

### Patch Changes

- Raise the declared `@zhivex-ai/core` floor to 1.36.0. Gateway loads helpers from this Core release, and the declared minimum must match the workspace Core version.
- Updated dependencies [8e377e4]
- Updated dependencies [7a8b754]
- Updated dependencies [f1ed0ce]
  - @zhivex-ai/core@1.36.0

## 1.8.0

### Minor Changes

- 3b781df: Reduce gateway streaming, message-estimate, agent-startup, and retry overhead without changing request or response shapes. Idle streams reuse one timer and create the timeout error only when it fires. Each request serializes its messages once and reuses that size. The agent runtime loads on the first agent call, with `@zhivex-ai/gateway/agents` as the split entry. Retries use capped exponential backoff with full jitter and still honor Retry-After.

### Patch Changes

- 387e15e: Gateway deployments authorize the registered region and endpoint. Credentialed provider fetches reject redirects and still load against published core 1.34.0. Gemini, DeepSeek, and Qwen file uploads reject bodies over 64 MiB before they are read. Qwen measures base64 uploads by decoded bytes. Meta streams cap tool-call state. The A2A server authenticates a JSON-RPC request before reading its body.
- Updated dependencies [e41524d]
- Updated dependencies [1a35b44]
- Updated dependencies [4b20b24]
- Updated dependencies [387e15e]
  - @zhivex-ai/core@1.35.0

## 1.7.0

### Minor Changes

- 0e7c9f6: Add an experimental fail-closed egress allowlist, beta Latin American redaction detectors, and configurable generateText and streamText redaction for tool inputs and tool results. Agent definitions can carry the same options, and a gateway denies a target before cache or network access.

### Patch Changes

- Updated dependencies [d3f6e4c]
- Updated dependencies [d3f6e4c]
- Updated dependencies [0e7c9f6]
  - @zhivex-ai/core@1.34.0

## 1.6.1

### Patch Changes

- b5833e3: Reject private, loopback, link-local, and metadata hosts in `assertTrustedEndpoint`, including IPv6 and IPv4-mapped forms. Replace the Node-only deep-equal helper so Core can bundle for browser and edge. Share the OpenAI-compatible request and SSE loop across DeepSeek, Kimi, Meta, Z.ai, and Ollama, and raise those packages' Core floor to this release. Gateway and OpenRouter move to the same floor because their unit tests load those adapters.
- Updated dependencies [b5833e3]
- Updated dependencies [56b07bf]
  - @zhivex-ai/core@1.33.0

## 1.6.0

### Minor Changes

- 21ac5a2: Add an experimental portable DecisionModel contract, OpenAI Decisions and Qwen
  System One adapters, and explicit gateway.decide routing with capability preflight,
  refusal preservation, deadlines and request-local cost reservations. Preserve the
  native Qwen decisionModel API and existing language-model routing.

### Patch Changes

- Updated dependencies [d0a4d08]
- Updated dependencies [21ac5a2]
  - @zhivex-ai/core@1.31.0

## 1.5.1

### Patch Changes

- cd1919d: Preserve typed provider tool-call failures and their reported usage. Forbid retry and fallback unless the provider explicitly marks the failure retryable with no possible effects, including streaming failures before the first event.
  
  Retain the last typed provider error when safe retries and fallbacks are exhausted. Record validated tool-error usage after stream output, giving terminal counters precedence over earlier finish counters while keeping unreported costs unknown.
- fbbd7a1: Bound OpenAI PTC continuations by cumulative output tokens and actual provider request limits. Disable automatic PTC request retries and preserve confirmed versus uncertain consumption in sanitized errors and durable agent accounting. Count internal requests against Gateway limits, fail closed before extra requests under per-step token/admission/spend reservations, and clean up failed PTC streams before returning an iterator. Unsafe durable PTC failures cannot automatically resume.
  
  Preserve dispatched-request receipts when failure races durable cancellation and when cancellation is finalized, settling complete shared-budget receipts and retaining uncertain allocations. Use the worker's confirmed checkpoint for cancellation-only CAS retries; competing checkpoints remain authoritative and the unsaved receipt is returned as an explicit provider error, including to stream event consumers.
  
  Retain validated confirmedUsage, usageComplete and providerRequestCount in Gateway attempt callbacks when a stream fails after opening. Keep complete terminal usage precedence and uncertain lower-bound receipts without retrying or falling back after output.
- Updated dependencies [6ec00f8]
- Updated dependencies [0ea5598]
- Updated dependencies [6f95dac]
- Updated dependencies [fbbd7a1]
- Updated dependencies [b1645cf]
  - @zhivex-ai/core@1.30.0

## 1.5.0

### Minor Changes

- Exclude catalog-retired models before model construction across text, object, stream and agent routing, with lifecycle diagnostics and explicit private-deployment overrides. Add evidence-based default ordering with task quality profiles, directional catalog cost scoring and a configurable unknown-cost penalty while retaining legacy model-name boosts and scalar rate budgets by default. Add an opt-in conservative directional rate policy for basic token budgets.

## 1.4.3

### Patch Changes

- Expose focused evaluation, realtime, control-plane, operations, beta, and experimental core entrypoints. Route SDK and agent subpaths and gateway runtime imports through focused surfaces while preserving existing implementation identities and public APIs. Add focused generation cache/prompt and catalog pricing exports.
- Updated dependencies
- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.27.0

## 1.4.2

### Patch Changes

- Updated dependencies [be12ce8]
- Updated dependencies [29ae47c]
- Updated dependencies [29ae47c]
- Updated dependencies [9e5715a]
- Updated dependencies [29ae47c]
  - @zhivex-ai/core@1.24.0

## 1.4.2-next.0

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.24.0-next.0

## 1.4.1

### Patch Changes

- Updated dependencies [f35fafe]
- Updated dependencies [4f51d78]
- Updated dependencies [e705a21]
  - @zhivex-ai/core@1.23.0

## 1.4.1-next.0

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.23.0-next.0

## 1.4.0

### Minor Changes

- Add optional operation deadlines, bounded destination admission, budget reservations,
  deployment identity, exact caching with cancellable shared misses, routing affinity,
  and bounded background attempt observers with explicit flushing. Extend adaptive
  routing with conservative missing-data penalties, workload presets, minimum health
  samples, quality floors, cold-destination exploration and TTFT/throughput signals.
  Preserve legacy adapters/scoring and document process-local versus shared-backend
  contracts and the distinction between spend reservations and provider billing.

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
- Updated dependencies
- Updated dependencies
- Updated dependencies
- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.21.0

## 1.3.0

### Minor Changes

- a909491: Add catalog-backed model cost valuation with cache breakdown, long-context pricing, explicit reasoning semantics, provenance and unknown-cost handling. Gateway costAccounting adds opt-in request quotes and per-attempt reported valuations without changing the legacy rate budget or retrying successful calls on accounting errors.
- a909491: Add bounded opt-in local destination metrics with in-flight counts, rolling latency and TTFT, error/cancellation separation, and an injectable clock/store. Metrics-enabled stream iterator cancellation aborts the routed operation and releases its slot without waiting for an uncooperative provider.
- a909491: Add opt-in local circuit breaking and explainable adaptive gateway routing, portable agent history import, and configured agent composition with durable route binding.
  
  Allow explicitly independent ordinary tools to overlap with subagents configured while keeping serial barriers and journal completion ordering. Reuse validated checkpoint serialization without removing persistence boundaries, and measure the normalized next revision for state limits.

### Patch Changes

- 66162f8: Isolate idempotent agent group members by stable identity, reject key collisions, and report pending and cancelled group states instead of premature completion. Existing callers must handle the expanded group status union and reconcile legacy shared group keys before replay.
  
  Preserve complete reported TokenUsage in gateway text/object generation and streaming collection, estimating only missing base counters.
- Updated dependencies [a909491]
- Updated dependencies [66162f8]
- Updated dependencies [631b733]
- Updated dependencies [a909491]
  - @zhivex-ai/core@1.17.0

## 1.2.2

### Patch Changes

- Update provider dependencies and Zod to current stable releases. MCP output schemas now enforce uniqueItems, property-count and contains constraints through Zod 4.6.3. Bedrock requires Node.js 20 or newer; Vertex requires Node.js 22 or newer to match their upstream SDKs. Other packages retain their runtime requirements.
- Updated dependencies
  - @zhivex-ai/core@1.16.1

## 1.2.1

### Patch Changes

- Expose the shared structured output prompt helper through Core and SDK. Resolve Gateway auto object mode per destination without restarting tool loops, including fallback between native and prompted output.

  Prevent uncooperative stream cleanup from blocking timeout or cancellation. Record terminal stream attempts, reject provider error events consistently, sanitize all attempt diagnostics, and honor bounded Retry-After delays.

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.13.0

## 1.2.0

### Minor Changes

- 744dec7: Accept canonical core ModelMessage history alongside legacy gateway messages. Validate tool call/result associations and JSON payloads before routing, preserve native Anthropic tool and error blocks, and explicitly skip incompatible destinations. Continue generation, object output and streams without reexecuting resolved historical tools, and sanitize history failure/cancellation diagnostics without restarting after partial output. Agent operations retain legacy-only input.
- 744dec7: Add an optional model tool-history capability and an opt-in discriminated JSON tool-result format. OpenAI and Qwen Chat/Responses, and DeepSeek Chat, preserve all tool results and can explicitly serialize success/error envelopes for gateway continuation. Existing direct SDK calls retain raw result serialization. Gateway routing honors adapter-declared support, enables cross-provider fallback without replaying resolved tools, and rejects explicit private-thinking replay for the portable DeepSeek/Qwen subset. Their default portable replay runs without thinking.

### Patch Changes

- Updated dependencies [744dec7]
  - @zhivex-ai/core@1.12.0

## 1.1.0

### Minor Changes

- Add native Z.ai support for GLM-5.3 and GLM-5.2 with model-aware thinking controls, streamed and non-streamed reasoning preservation, function-tool loops, JSON-object structured output, Retry-After-aware backoff, catalog and Gateway registration, CLI scaffolding, and opt-in live smoke coverage.

### Patch Changes

- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.3.0

## 1.0.3

### Patch Changes

- Harden durable subagent recovery, file-store revision CAS, supervised approvals, ledger redaction, artifact integrity, authenticated redirects, provider diagnostics, remote-media policies, Formula tool names, local CLI exports, and release artifact trust boundaries.
- Updated dependencies [888bf99]
- Updated dependencies
  - @zhivex-ai/core@1.1.2

## 1.0.2

### Patch Changes

- 748944f: Harden credentialed endpoints, uploads, response and stream bounds, cancellation, provider resource identifiers, agent persistence and approvals, gateway routing, React chat rendering, local CLI output, and release provenance verification.
- Updated dependencies [748944f]
  - @zhivex-ai/core@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [63f9930]
- Updated dependencies [1150a70]
  - @zhivex-ai/core@1.0.0
