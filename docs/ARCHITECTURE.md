# SDK architecture

## Dependency direction

Provider adapters translate external protocols into Core contracts. Core does not import provider packages. SDK and Agents are application facades over Core; Gateway composes its runtime rather than defining a second agent loop.

| Entry | Purpose | Runtime boundary |
| --- | --- | --- |
| `@zhivex-ai/core/contracts` | Shared types | Type-only |
| `@zhivex-ai/core/runtime` | Portable primitives | No transitive Node built-ins |
| `@zhivex-ai/core/provider` | Adapter helpers, HTTP parsing, SSE, message normalization | Server-side; no persistence or agent orchestration |
| `@zhivex-ai/core/agents` | Agent runtime and safety | Server-side; no storage backends or default catalog |
| `@zhivex-ai/core/generation` | Generation and model wrapping | Server-side; no persistence, agent orchestration, or default catalog |
| `@zhivex-ai/core/catalog` | Catalog contracts and factory | No default inventory |
| `@zhivex-ai/core/workflows` | Portable workflow orchestration and evaluation contracts | None |
| `@zhivex-ai/core/ui` | UI messages, request parsing, and response streams | None |
| `@zhivex-ai/core/testing` | Evaluation harnesses and deterministic test doubles | Server/test runtimes |
| `@zhivex-ai/core/mcp-http` | Opt-in MCP HTTP transport | None |
| `@zhivex-ai/core/mcp-stdio` | Opt-in MCP stdio transport | `node:child_process` on Node and Bun |
| `@zhivex-ai/core/mcp-server` | Opt-in MCP server | Server-only |
| `@zhivex-ai/core/mcp-server-stdio` | Opt-in MCP stdio binder | `node:stream` on Node and Bun |
| `@zhivex-ai/core/a2a` | Opt-in Agent2Agent JSON-RPC server and client | `node:http` on Node and Bun; no filesystem backends |
| `@zhivex-ai/core/evals` | Evaluation helpers | No persistence backends or default inventory |
| `@zhivex-ai/core/realtime` | Live agent runtime | No persistence backends or default inventory |
| `@zhivex-ai/core/control-plane` | Agent governance | Explicit control-plane surface |
| `@zhivex-ai/core/ops` | Agent stores, traces, evaluation, and operational helpers | Server-side; includes backends intentionally |
| `@zhivex-ai/core/beta` / `experimental` | Existing maturity cohorts | Compatibility surfaces without root aggregation |
| `@zhivex-ai/core/provider-google` | Legacy Google hosted-tool bridge | Shared by Gemini and Vertex; no new native policy |
| `@zhivex-ai/sdk/catalog` | Release-managed catalog | SDK-owned provider fragments |
| `@zhivex-ai/core` / `node` | Compatibility aggregation | Complete server surface |

`@zhivex-ai/sdk/generation`, `@zhivex-ai/sdk/agents`, `@zhivex-ai/sdk/ops`, `@zhivex-ai/sdk/control-plane`, and `@zhivex-ai/sdk/realtime` re-export the Core subpath of the same name. `@zhivex-ai/sdk/runtime` remains a compatible alias that delegates to Core generation. New adapters should import runtime helpers from `core/provider` and types from `core/contracts`. Existing roots remain supported. All provider packages, including Qwen, use the focused helper or contract imports. The Agents root facade remains server-side and re-exports from `core/agents`; operational subpaths continue to expose their separate server surfaces.

`bun run provider:check` rejects runtime imports of `@zhivex-ai/core` and `@zhivex-ai/core/node` from other workspace packages. Type-only imports are erased at build time and remain allowed. The reviewed exceptions in `scripts/ci/check-core-imports.ts` are the SDK root facade, the SDK CLI, and `@zhivex-ai/sandbox-docker`, which is server-only and needs `isPrivateNetworkHostname` from the root.

## Internal persistence modules

Agent stores, session services, workflow state services, and artifact services each have separate `memory`, `file`, `sqlite`, and `postgres` modules. Their `shared` modules own normalization and common validation. The original modules remain compatibility facades; internal backend modules are not supported deep imports.

The Runner implementation lives in an internal module apart from the session backends, so `core/a2a` and the control plane do not load filesystem session storage. Database and memory implementations do not load filesystem modules or sibling backends. Store-key hashing is separate from private file operations. File generation caching is also separate from runtime middleware. This is a dependency refactor: schemas, keys, CAS, leases, retention, and file permissions retain their existing behavior.

## Compatibility and validation

Public re-exports preserve function identity. Entrypoint tests validate runtime classification and dependency boundaries; installed-package checks validate emitted exports. Backend behavior remains covered by the existing agent, workflow, artifact, concurrency, and security suites. Public type snapshots must be reviewed separately from implementation paths.

Declaration snapshots cover `@zhivex-ai/core`, `@zhivex-ai/sdk`, `@zhivex-ai/agents`, `@zhivex-ai/react`, `@zhivex-ai/gateway`, `@zhivex-ai/vertex`, and `@zhivex-ai/bedrock`. Refresh them with `bun run snapshots:update:api` after an intentional change. CI also rejects new Experimental runtime exports on the Core and SDK roots; see [stability](../STABILITY.md#experimental).

The legacy Core default catalog stays frozen until the documented major-version removal boundary. It must not be updated alongside SDK inventory.

## Agent runtime and shared contracts

`agent.ts` is a compatibility facade over the internal `agent/` modules. Execution and streaming share context resolution, approval handling, state persistence, telemetry, guardrails, tool journaling, compaction, and lease/cancellation helpers. Live agents keep a separate realtime loop. Both runtimes share tool execution and journaling in `agent/journal.ts`, revisioned checkpoints and the task outcome projection in `agent/checkpoint.ts`, and guardrail, telemetry, and validation helpers in `agent/shared.ts`. These three modules avoid Node built-ins and `generate-text.ts` so the realtime entry point stays portable. Per-tool availability, guardrails, and error recovery live in `tool-hooks.ts`, shared with the generation loop. Recursive subagent calls stay with the execution loop to avoid circular runtime imports. The extraction preserves the run-view streaming and realtime work already present in the runtime.

`types.ts` is a type-only compatibility facade over `types/`. Domains separate common values, messages, stream events, media, provider resources, generation, persisted agent state, persistence contracts, agent definitions, middleware, and UI. Mutually recursive model/tool/realtime contracts stay together in `model-tools.ts`; this keeps domain dependencies acyclic without weakening types or changing public signatures. These internal paths are not supported consumer deep imports.

Dependency and facade-identity tests guard these boundaries. All public root and focused imports retain their existing names and schemas.

## Provider implementation boundaries

Core, OpenAI and Azure share `streamChatCompletions` for stream parsing and tool assembly. Authentication, endpoints, model capabilities and request mapping remain adapter-owned. See the [stream contract](../packages/openai/README.md#chat-completions-stream-contract) for terminal usage and tool validation. Internal implementation modules are not public deep imports.

`@zhivex-ai/openai/transport` is the Beta home of the Responses engine and of OpenAI's Chat Completions mapping. The engine encodes input and continuation, decodes responses and streams, validates tool calls and enforces the capabilities it is given. Each host keeps authentication, endpoints, retries, HTTP error classification, model profiles and the choice of protocol, and passes a `send` function that returns the final response. Bounded `policy` options cover host differences. `createOpenAI` translates `model-profiles.ts` into those options. xAI uses both protocols. Vertex Grok Responses and Azure OpenAI Responses use the Responses engine, and Azure keeps its own Chat Completions path. The entrypoint loads no provider root, realtime code or model profiles, keeps no state shared between instances and defines no error classes.

The existing Google hosted-tool helpers are available from Gemini and Vertex. Core keeps their original implementation and exports as a compatibility bridge so function identity and both hosts remain supported without a reverse dependency. The helpers retain their Experimental classification and host/model limitations; exports alone do not establish model support. New native helpers and configurations belong to provider packages. Removing the legacy bridge requires a separately planned compatibility boundary.

Gemini and Vertex share the GenerateContent protocol through the Beta `@zhivex-ai/gemini/transport` entrypoint. It owns message, schema, tool, reasoning, usage and response mapping and the long decode loop. Each adapter keeps authentication, endpoints, retries, capabilities, `generationConfig` and per-model validation, and selects a response policy: Gemini emits tool calls immediately, while Vertex validates the complete response first. The entrypoint re-exports the Google hosted-tool helpers with the same identity. `@zhivex-ai/gemini/profiles` holds model facts shared by both hosts. Neither entrypoint is re-exported from package roots or the SDK, and `@zhivex-ai/gemini/neon` remains a deprecated alias.

Dependency tests traverse static and literal dynamic imports, check external dependency edges explicitly, and validate focused consumer facades. A dynamically loaded storage driver remains an allowed operational dependency, not proof of browser portability.

## Model policy and maintenance

Model inventory and serving policy have separate owners. SDK catalog fragments own aliases, pricing, lifecycle, limits and provenance. Provider-local model profiles own capabilities, reasoning controls, protocol selection and request restrictions for the actual API host. Adapters never import the SDK inventory. OpenAI keeps family policy in `model-profiles.ts`; Gemini's current text profiles drive both advertised reasoning efforts and generation/interaction validation. Gemini also separates message/schema mapping, usage normalization and media encoding from its root implementation. Internal profile and mapping modules are not public deep imports.

Unrecognized OpenAI and OpenRouter language model IDs use conservative capabilities. Explicit provider configuration can declare verified private-model capabilities or opt into historical assumptions during migration. Recognition is not live certification, and catalog presence does not establish support for every operation. SDK consumer tests check that unverified tool routes fail before network requests and that explicitly declared models work without catalog registration.

Gateway applies catalog lifecycle before constructing candidate models across generation, streaming and agent operations. Deployment-scoped retirement overrides are explicit trusted configuration. Evidence routing uses task quality profiles instead of name heuristics; the legacy routing mode remains available, and adaptive routing continues to use measured signals. Detailed cost accounting and scalar rate budgets remain distinct contracts.

The maintenance-only registry in `scripts/ci/provider-registry.ts` generates CLI package/default metadata and catalog fragment composition. `bun run provider:check` verifies generated files and package inventories against Gateway IDs, factory exports and TypeScript references. Published packages do not load the registry. Versioning regenerates CLI versions from package manifests. See [model onboarding](./maintainers/MODEL_ONBOARDING.md) for the update workflow.

## Routing and model identity

Core validates the shape of reasoning options at entry. The shared step planner checks the effective model and final messages after message preparation and `prepareStep`. It resolves per-call capabilities without modifying the provider instance. With a step override, automatic object output follows the selected model. A prompted instruction stays local to its step. Agent checkpoints capture the responding provider and model after dispatch, and a resume that performs no new model work retains the stored identity.

Gateway keeps one Core execution and uses these internal modules.

- `route.ts` defines the request, candidate and context used across modules.
- `routing.ts` snapshots targets, selects candidates and records attempts, costs and affinity.
- `routed-model.ts` runs a shared attempt loop for generation and stream startup. `attempt-policy.ts` owns deadlines, retry classification and backoff. After the first provider event the stream owns completion.
- `execution.ts` controls admission, authorization, budget reservations and settlement. `cache.ts` handles exact keys, shared misses and bounded writes for eligible requests.
- `agent-routing.ts` composes agent definitions and checks versioned route bindings. The runtime still loads lazily through `gateway/agents`.

The route target supplies the model ID for catalog checks, accounting and attempt metadata. Provider options cannot select a different ID. A base model declaration such as Azure's describes capabilities while the deployment remains the selected target. Custom adapters must dispatch the target supplied to their factory.

## Documentation ownership

The root README is the adoption entry point. The [provider compatibility matrix](./reference/PROVIDERS.md#provider-compatibility) is the source of truth for cross-provider behavior. Application guides own adoption and operational guidance; `docs/reference/` contains extended API recipes. Historical reports record dated evidence, not current certification. [Release procedures](./maintainers/RELEASE.md) have one canonical home; [versioning policy](../VERSIONING.md) defines bump decisions.

## OpenAI Live WebRTC boundary

The experimental `openai/experimental/live-browser` entrypoint imports the shared
Live session mapper and browser-safe Core runtime, with no provider HTTP client or
Node audio codec. `openai/experimental/live-server` owns authenticated session
creation and sideband attachment. Both reuse `CallbackRealtimeSession`; delegated
work uses the existing Core runner. Frontend permissions exclude backend context
and delegation commands. See the [protocol and lifecycle guide](./OPENAI_LIVE.md#experimental-browser-webrtc).

## Public API surface

`generateText` and `streamText` share one internal step executor for planning, approvals, tool execution, and lifecycle hooks. Batch and streaming adapters handle the model call, event delivery, and each mode's cancellation checks. Object generation preserves tool approval policies and lifecycle hooks. Provider stream error events terminate the operation and reject `collect()` before pending tools execute. OpenAI, Anthropic, Gemini and Qwen language-model routes validate HTTP status inside their retry boundary; DeepSeek also cancels retry waits when its timeout expires. DeepSeek, Meta, Vertex and the shared Chat Completions transport record `Retry-After` as `ProviderHTTPError.retryAfterMs`, and xAI and Vertex Responses record it through the same retry helper. Gateway reads it for backoff because it owns retries for routed calls. Adapters that reject redirects on credentialed fetches share Core's `withManualRedirect`.

`ProviderToolCallError.usage` optionally carries validated terminal token counts when a rejected OpenAI Responses tool call still has terminal accounting. Incomplete calls remain rejected and are never emitted for execution. Missing or invalid terminal usage stays absent; applications must not estimate billed usage or assume retry safety from the presence of counters. The numeric record is copied, frozen, and excludes provider payloads.


The recommended package, `@zhivex-ai/sdk`, re-exports the high-level primitives from `core`, including:

- `generateText`, `streamText`
- `generateObject`, `streamObject`
- `transcribeAudio`, `generateSpeech`, `streamSpeech`
- `generateImage`, `generateVideo`, `generateMusic`
- `generateGroundedText`
- `embed`, `embedMany`
- portable agent, runner, session, safety, evaluation, replay, and trace helpers
- Stable declarative workflows, SQL workflow state, workflow evaluation gates, Artifact Service, Model Catalog, OTEL adapters, CLI, and Agent Control Plane helpers plus Beta provider-native resource helpers, classified by `API_STABILITY_MANIFEST`
- message helpers such as `system`, `user`, `assistant`, `tool`, `textPart`
- shared types such as `ReasoningConfig`, `GenerateTextOptions`, and `GenerateObjectOptions`
- stream and HTTP helpers such as `toTextStreamResponse`, `toUIMessageStreamResponse`, `toSSEStream`, and related UI serialization utilities
- middleware and runtime helpers such as telemetry, caching, circuit breakers, and `wrapLanguageModel`

If you are building custom adapters or lower-level integrations, use `@zhivex-ai/core` directly.

If you are building an agent-focused service and do not want the full aggregator surface, use `@zhivex-ai/agents`. It re-exports the current agent contracts from `core`; it does not define a separate runtime.

Use focused imports such as `@zhivex-ai/sdk/generation`, `@zhivex-ai/sdk/evals`, and `@zhivex-ai/agents/realtime` to avoid the complete Core aggregation. Operational stores remain explicit in `@zhivex-ai/agents/ops` and `@zhivex-ai/sdk/ops`.

