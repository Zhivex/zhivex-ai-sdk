# Stability

Zhivex AI SDK for TypeScript uses three stability levels so downstream consumers can understand which surfaces are intended to remain predictable over time.

Supported public imports should come from published package entrypoints such as:

- `@zhivex-ai/sdk`
- `@zhivex-ai/core`
- `@zhivex-ai/agents`
- `@zhivex-ai/react`
- `@zhivex-ai/openai`
- `@zhivex-ai/xai`
- `@zhivex-ai/meta`
- `@zhivex-ai/azure-openai`
- `@zhivex-ai/anthropic`
- `@zhivex-ai/gemini`
- `@zhivex-ai/vertex`
- `@zhivex-ai/bedrock`
- `@zhivex-ai/ollama`
- `@zhivex-ai/openrouter`
- `@zhivex-ai/qwen`
- `@zhivex-ai/kimi`
- `@zhivex-ai/deepseek`
- `@zhivex-ai/minimax`
- `@zhivex-ai/zai`
- `@zhivex-ai/gateway`
- `@zhivex-ai/sandbox-docker`
- `@zhivex-ai/trace-viewer`
- `@zhivex-ai/ag-ui`

Focused published entrypoints are also supported: `@zhivex-ai/core/contracts`,
`@zhivex-ai/core/runtime`, `@zhivex-ai/core/workflows`, `@zhivex-ai/core/ui`,
`@zhivex-ai/core/node`, `@zhivex-ai/core/testing`,
`@zhivex-ai/core/agents`, `@zhivex-ai/core/generation`, `@zhivex-ai/core/provider`, `@zhivex-ai/core/catalog`,
`@zhivex-ai/core/evals`, `@zhivex-ai/core/realtime`, `@zhivex-ai/core/control-plane`,
`@zhivex-ai/core/ops`, `@zhivex-ai/core/beta`, `@zhivex-ai/core/experimental`,
`@zhivex-ai/core/provider-google`, `@zhivex-ai/core/mcp-http`,
`@zhivex-ai/core/mcp-stdio`, `@zhivex-ai/core/mcp-server`,
`@zhivex-ai/core/mcp-server-stdio`, `@zhivex-ai/core/a2a`, `@zhivex-ai/sdk/mcp-http`,
`@zhivex-ai/sdk/mcp-stdio`, `@zhivex-ai/sdk/mcp-server`,
`@zhivex-ai/sdk/mcp-server-stdio`, `@zhivex-ai/sdk/a2a`,
`@zhivex-ai/sdk/runtime`, `@zhivex-ai/sdk/generation`, `@zhivex-ai/sdk/agents`,
`@zhivex-ai/sdk/ops`, `@zhivex-ai/sdk/control-plane`, `@zhivex-ai/sdk/realtime`,
`@zhivex-ai/sdk/workflows`, `@zhivex-ai/sdk/ui`,
`@zhivex-ai/sdk/evals`, `@zhivex-ai/sdk/catalog`, `@zhivex-ai/sdk/beta`, and
`@zhivex-ai/sdk/experimental`. The package roots remain backward compatible.

Deep imports from internal files are not part of the stable contract unless this document names an explicit exception.

Related documents:

- [README.md](./README.md)
- [SUPPORT.md](./SUPPORT.md)
- [VERSIONING.md](./VERSIONING.md)

## Stable Release Boundary

The verifiable runtime boundary for `@zhivex-ai/core` is `API_STABILITY_MANIFEST`, exported from both `@zhivex-ai/core` and `@zhivex-ai/sdk`.

Use these helpers when checking a public symbol:

```ts
import { getApiStability, listApiStability } from "@zhivex-ai/sdk";

getApiStability("generateText")?.stability; // "stable"
listApiStability("beta");
```

The manifest classifies runtime exports as `stable`, `beta`, or `experimental`. Contract tests fail if `packages/core/src/index.ts` adds a runtime export that is not classified. Type-only exports are guarded separately by declaration snapshots for `@zhivex-ai/core`, `@zhivex-ai/sdk`, `@zhivex-ai/agents`, `@zhivex-ai/react`, `@zhivex-ai/gateway`, `@zhivex-ai/vertex`, and `@zhivex-ai/bedrock`; intentional public type changes should update those snapshots and the relevant docs together.

The stable boundary includes shared generation, media, agent runtime, realtime sessions and live agents, safety, evaluation, replay, trace, Runner/session APIs, declarative workflows, every built-in workflow state service, workflow evaluation gates, the Artifact Service, Model Catalog, OpenTelemetry adapters, the `zhivex-ai` CLI, and the dedicated Agent Control Plane contract listed by the manifest. Provider-native resource helpers remain Beta. Advanced tool registry helpers remain Experimental.

The current stable npm package is published under the `latest` dist-tag. Install it with `@zhivex-ai/sdk`. The `next` dist-tag is only for an intentional prerelease and can lag `latest`. It is not a way to install the newest stable release.

## Stable

These APIs are the supported public contract for application code and production integrations:

- Text generation: `generateText`, `streamText`
- Structured output: `generateObject`, `streamObject`
- Grounded text: `generateGroundedText`
- Embeddings: `embed`, `embedMany`
- Audio: `transcribeAudio`, `generateSpeech`, `streamSpeech`
- Generative media: `generateImage`, `generateVideo`, `generateMusic`
- Agent runtime: `createAgent`, `runAgent`, `resumeAgent`, `streamAgent`
- Realtime/live runtime: `CallbackRealtimeSession`, `streamLiveAgent`, `runRealtimeDelegations`, browser-safe frame encoders, and the default WebSocket transport helpers. GPT-Live uses the delegation bridge instead of the turn-based `streamLiveAgent` lifecycle; see [supported scope and certification boundaries](docs/OPENAI_LIVE.md).
- Runner/session APIs: `createRunner`, in-memory/file/SQLite/Postgres `SessionService` implementations, `AgentSession`, `SessionEvent`, session schema v1 normalization/migration helpers, and file-backed session pruning helpers
- Declarative workflows: `createWorkflow`, `runWorkflow`, `replayWorkflowRun`, sequential/parallel/loop step contracts, approval resume, schema-versioned `WorkflowRunState`, and its normalization/migration helpers
- Workflow state: the `WorkflowStateService` contract, `loadWorkflowState`, `saveWorkflowState`, schema-versioned records and migration helpers, plus the in-memory, file-backed, SQLite, and Postgres implementations
- Workflow evaluation: datasets, fixtures, reports, deterministic/model judges, report diffs, versioned deterministic baselines, and fail-closed regression gates
- Artifact Service: schema-versioned JSON and binary records, in-memory/file/SQLite/Postgres services, bounded payload policies, integrity verification, external references, local inspection/cleanup/pruning, and explicit workflow artifact helpers
- Model Catalog: immutable provider-scoped snapshots, aliases, recommendations, versioned pricing metadata, and explicit pinned/rolling data policy
- OpenTelemetry adapters: the versioned GenAI mapping, `createOtelObserver`, `createOtelAgentObserver`, `createOtelTelemetryMiddleware`, `createOtelWorkflowObserver`, trace-context hierarchy, recommended runtime metrics, streaming timing, and documented privacy defaults
- CLI / Dev UX: the installed `zhivex-ai` command grammar, schema-backed JSON output, fail-closed argument validation, local workflow execution and inspection commands, and dry-run-by-default pruning
- Agent Control Plane: capsules, approval queues, ledgers, capability routing, tool policy, control-plane run/resume/stream operations, schema normalization/migration, and durable single-consumer approval resume exported from `@zhivex-ai/agents/control-plane`
- Agent persistence contracts: `AgentRunStore`, `AgentMemoryStore`
- Durable agent helpers: `cancelAgentRun`, schema-versioned `AgentRunState`, and `idempotencyKey` support on built-in run stores
- Native subagent helpers: `AgentDefinition.subagents`, `createSubAgentTool`, `prepareSubagentsForAgent`, `runAgentGroup`, `AgentRunInput.parentRunId`, `AgentRunState.childRuns`, `AgentRunStore.findByParentRunId`, shared child-run budget accounting, and `cancelAgentRunTree`
- Agent replay and evaluation helpers: `createAgentRunSnapshot`, `replayAgentRun`, `createMockLanguageModel`, `createMockTool`, `runAgentEvaluation`, `createAgentEvaluationFixture`, `runAgentEvaluationFixture`, `createAgentEvaluationReport`, multi-agent child-run expectations, and `judgeAgentEvaluation`
- Agent trace and cost helpers: `createAgentTraceArtifact`, `createAgentRunTreeSnapshot`, `createHierarchicalAgentTrace`, `createAgentTraceCollector`, `summarizeAgentTrace`, `estimateTokenCost`, and `estimateAgentRunCost`
- Safety/policy helpers: `createSafetyPolicy`, `createApprovalPolicy`, `createRedactionPolicy`, `createBudgetGuard`, and `applySafetyPolicyToAgent`
- Typed failures: `ProviderToolCallError` and its sanitized durable `AgentRunError` projection
- Provider parity helpers: `inspectProviderAgentSupport`, `createProviderSupportMatrix`, `renderProviderSupportMatrix`, and `createProviderSupportDriftReport`
- Default agent stores: in-memory, file-backed, SQLite, and Postgres run and memory stores
- MCP integration: `createMcpToolSet`, plus the opt-in HTTP/OAuth entrypoints described in [MCP HTTP](docs/MCP_HTTP.md). `MCP_HTTP_API_STABILITY_MANIFEST` classifies every runtime export of those entrypoints; their exported types are Stable and covered by declaration snapshots.
- Gateway: `createGateway` and its documented request/response surface
- Middleware helpers for caching, circuit breaking, telemetry, and model wrapping
- UI and SSE helpers exported from `@zhivex-ai/sdk` and `@zhivex-ai/core`, including `parseChatRequest`, `validateChatRequest`, `ChatRequestError`, `createChatHandler`, and the public UI projection. Calling `parseUIMessageRequest` without `allowedRoles` is deprecated for untrusted input and keeps working in 1.x; see [server-side chat](docs/SERVER_CHAT.md).
- React chat state, transport, and component APIs exported from `@zhivex-ai/react`
- Core shared types that are exported from package entrypoints

The stable surface is intentionally narrower than the total number of exported symbols. Stable means Zhivex should avoid unnecessary breaking changes and should document meaningful behavior changes in release notes and changesets.

The generation aliases `toolsContext`, `PrepareStepInfo.stepNumber`, and `inputSchema` on `tool()` are deprecated. They keep working in 1.x; see [deprecated generation aliases](docs/reference/GENERATION.md#deprecated-generation-aliases).

## Beta

The opt-in `recommendAuxiliaryModel` and `createAgentBudgetCoordinator` helpers and `createMcpToolRegistry` are Beta. Catalog context limits and per-datum evidence are additive; a documented compaction candidate is not a quality certification.

These APIs are supported and documented, but they may still change between minor releases as the SDK matures:

- Agent telemetry event details and observer patterns
- File workflow-state pruning
- Hosted-tool classification helpers
- Gateway route metadata and policy selection ergonomics
- Callable-provider construction and explicit merged-abort cleanup
- Discriminated model capability profiles and legacy-capability derivation
- Comparative model evaluation suites, scorers, reports, comparisons, and gates
- `createLatamSensitiveDataPolicy` on `@zhivex-ai/sdk/beta`. It is a technical detector for selected Latin American identifiers and payment cards, not a legal-compliance determination.
- AI SDK UI v7 interoperability exported from `@zhivex-ai/react/compat`, including message adapters, bounded request parsing, stream responses, and the `useChat` transport

New application code can import these runtime values explicitly from
`@zhivex-ai/sdk/beta` so the compatibility risk is visible at the import site.

Beta APIs still require changelog-quality release notes when they change, but they do not yet carry the same compatibility expectations as the stable surface.

`createModelResolver()` and `ModelResolutionError` are Stable. `@zhivex-ai/sdk/beta`
still exports both as deprecated aliases of the same functions. The resolver is
an optional, instance-local `provider/model` lookup over an injected catalog and
explicit adapters or backend. `registerModelProvider()` is a separate explicit
registry for string model ids on `generateText`. Direct provider factories remain
supported.

## Experimental

These areas are available for evaluation, but they should not be treated as long-term compatibility contracts yet:

- Provider-native hosted tools and escape hatches that do not map cleanly to the shared contract
- Advanced tool registry helpers: `createAdvancedToolRegistry`, `AdvancedToolRegistry`, `createHttpTool`, `testToolDefinition`, `testToolRegistry`, `createToolTestFixture`, `recordToolTestFixture`, `runToolTestFixture`, `createToolPermissionPreset`, and `inspectToolRegistry`
- Provider-specific `providerOptions` shapes beyond the documented shared behavior
- Explicit raw provider-option passthrough created with `experimentalRawProviderOptions()`
- `createEgressPolicy` and `EgressDeniedError` (public beta, stability `experimental`). A fail-closed provider, model, region, and endpoint allowlist checked before the provider call.
- Agent/provider features currently described as support-tier dependent
- `@zhivex-ai/sandbox-docker`: reference Docker `executionEnvironment` (`createDockerSandboxEnvironment`, `createDockerSandboxTools`). It is not part of `@zhivex-ai/sdk`, and it is not a hosted sandbox.
- `@zhivex-ai/trace-viewer`: local read-only ledger and OpenTelemetry span viewer. It is not part of `@zhivex-ai/sdk`, it does not change ledger or span formats, and it is not a hosted service.
- `@zhivex-ai/ag-ui`: opt-in AG-UI 1.0 adapter and client approval gate. It is not part of `@zhivex-ai/sdk`. It does not change core resume behavior; client decisions call the existing control-plane `resumeApproval` API.

Experimental areas may change faster than the rest of the SDK. Production adopters should isolate them behind an application-owned service layer.
The same runtime cohort is available from `@zhivex-ai/sdk/experimental`.

Experimental symbols already on the `@zhivex-ai/core` and `@zhivex-ai/sdk` roots stay there for compatibility. CI rejects new Experimental runtime exports on those roots. Publish new ones from `@zhivex-ai/core/experimental` and `@zhivex-ai/sdk/experimental`, classified in `API_STABILITY_MANIFEST`, or from a dedicated opt-in subpath with its own manifest.

The local MCP stdio transport is also Experimental, with its own entrypoints
`@zhivex-ai/sdk/mcp-stdio` and `@zhivex-ai/core/mcp-stdio`. See [MCP stdio](docs/MCP_STDIO.md).
`MCP_STDIO_API_STABILITY_MANIFEST` classifies every runtime export.
`createMcpStdioClient` spawns a child process, so it stays off the root export
and off `@zhivex-ai/sdk/experimental`. Browser bundles resolve a stub that throws.

The MCP server is Experimental on its own entrypoints
`@zhivex-ai/sdk/mcp-server`, `@zhivex-ai/core/mcp-server`,
`@zhivex-ai/sdk/mcp-server-stdio`, and `@zhivex-ai/core/mcp-server-stdio`.
See [MCP server](docs/MCP_SERVER.md). `MCP_SERVER_API_STABILITY_MANIFEST`
classifies every runtime export of the server entry. It stays off the root
export because agent streaming uses `node:crypto`. Browser bundles of the
stdio binder resolve a stub that throws.

Agent2Agent (A2A) protocol 1.0 is Experimental, with its own entrypoints
`@zhivex-ai/sdk/a2a` and `@zhivex-ai/core/a2a`. See [A2A](docs/A2A.md).
`A2A_API_STABILITY_MANIFEST` classifies every runtime export.
`createA2aAgentServer` binds an HTTP socket, so it stays off the root export
and off `@zhivex-ai/sdk/experimental`. Browser bundles keep the client and throw
from the server factory.

## Provider Scope

The SDK aims to keep the application-facing contract stable, but capability parity is not identical across providers.

For production work, prefer:

- Tier A surfaces when you need callable tools, approval-capable remote MCP, and hosted web search, or that same approval contract on a tool-capable realtime session that already declares it
- Tier B surfaces when you need a durable tool loop (`tools` and `durableAgent`)
- Tier C surfaces for basic tool loops and routes that cannot call tools

Provider support tiers are documented in [SUPPORT.md](./SUPPORT.md) and summarized in the repository README.

The shared realtime/live contract is Stable, while individual provider model IDs and upstream preview availability remain provider-scoped. Production releases must rerun the fail-closed Gemini/Qwen/OpenAI live gate and the installed-tarball smoke described in [the maintainer certification guide](./docs/maintainers/AGENT_REALTIME_CERTIFICATION.md).

Provider-native Beta additions for September 16, 2026: `createOpenAI().agents` / `OpenAIAgentsClient`, `createAnthropic().managedAgents` / `AnthropicManagedAgentsClient`, and `AnthropicCompactionConfig`. They retain provider-specific payloads and are separate from the stable local agent/runtime contract.

`createChatCompletionsModel` is a Beta provider-construction helper available from
Core, SDK and `@zhivex-ai/core/provider`. It implements the shared Chat Completions
wire contract; the adapter supplies authentication, the endpoint, and model
capability policy. It does not imply that an arbitrary OpenAI-compatible host
supports OpenAI-specific features.

`streamChatCompletions` is a Beta transport parser exported from Core, SDK,
their Beta entrypoints and `@zhivex-ai/core/provider`. It assembles streamed
tools by index and retains terminal usage; it does not select authentication,
endpoints or model capabilities.

Google hosted-tool helpers may also be imported from `@zhivex-ai/gemini` and
`@zhivex-ai/vertex`. Their existing Experimental classification and host/model
limitations still apply. Core and SDK exports remain compatibility aliases.

`@zhivex-ai/gemini/transport` and `@zhivex-ai/gemini/profiles` are Beta
entrypoints for hosts that serve Gemini models over GenerateContent. They are
not re-exported from package roots or the SDK. The Google hosted-tool helpers
re-exported by `gemini/transport` stay Experimental. `@zhivex-ai/gemini/neon`
and the root `usesGeminiThinkingLevel` and `geminiImageGenerationConfig`
exports are deprecated aliases.

## Experimental portable Decisions

The DecisionModel contract and associated Decision* types, provider
`experimentalDecisionModel()` factories and `gateway.decide()` are experimental.
They are independent of the stable language-model contract. Provider confidence
is not comparable across adapters. Native Qwen `decisionModel()` retains its
existing contract. See [Decisions](docs/DECISIONS.md) for supported capabilities,
explicit destinations, reservations and limitations.

## OpenAI Live browser experimental entrypoints

`@zhivex-ai/openai/experimental/live-browser` and
`@zhivex-ai/openai/experimental/live-server` are Experimental. Their functions use
an `experimental` prefix and are excluded from stable provider and SDK roots.
They reuse the stable Core realtime session/delegation contracts; this does not
promote the new transport or certify live-provider/browser behavior. See the
[Live WebRTC scope and evidence](./docs/OPENAI_LIVE.md#experimental-browser-webrtc).

## Protocol transport entrypoints

`@zhivex-ai/openai/transport` is Beta. `createResponsesModel`,
`encodeResponsesInput`, `createOpenAIChatCompletionsModel` and
`requiresResponsesAPI` let other adapters
reuse the Responses and Chat Completions wire mapping. The host supplies
authentication, the endpoint, retries, capabilities and model policy. These
helpers are excluded from the provider and SDK roots, and their options may
change between minor releases.
