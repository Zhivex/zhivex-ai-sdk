# @zhivex-ai/sdk

## 1.51.0

### Minor Changes

- 0f350c1: Infer the type of `result.output` in `generateText()` and `streamText()`, and in the gateway's `generate()` and `streamText()`, from the `output` option. Accept Standard Schema validators, including asynchronous ones, in `Output.object()`, `generateObject()`, `streamObject()`, `tool()`, `dynamicTool()`, agent `outputSchema` and `contextSchema`, and the gateway's object methods. Core wraps each validator in a Zod schema, so existing schema types are unchanged. Validators that do not provide JSON Schema take a `jsonSchema` option (`outputJsonSchema` on agents). Deprecate `toolsContext`, `PrepareStepInfo.stepNumber`, and `inputSchema` on `tool()` in favor of `toolContext: { context }`, `step`, and `schema`; the aliases keep working in 1.x.
- 4540676: Add the optional `history: "incremental"` setting to `createPostgresAgentRunStore()`. Each checkpoint and its changed history entries are written atomically in one SQL statement, and the store exposes `loadHistory()` and `checkpointBytes()`. The default snapshot storage is unchanged.
- a5b9669: Add experimental helpers that read reasoning across providers (`getReasoning`, `getReasoningText`, `readReasoning`, `createReasoningReader`) and `redactReasoning`, which hides or masks reasoning in results and streams.
- 672ba9a: Add the experimental, opt-in `redaction.reasoning` channel. `"hide"` removes and `"redact"` masks reasoning in returned results and stream events, while the provider and durable agent state keep the original reasoning.
- 5cde66f: Share tool execution, journaling, and checkpoints between `runAgent()` and `streamLiveAgent()`. Live agents now enforce per-tool `isEnabled`, `inputGuardrails`, `outputGuardrails`, and `onError`, which they previously ignored. They also journal an `undefined` tool output as `null`, continue with the persisted output after a lost journal acknowledgement, and fail with `IndeterminateToolExecutionError` when an MCP call times out after dispatch. Cancelling a live run while a tool may have taken effect still rejects with the abort error and records `INDETERMINATE_TOOL_EXECUTION` in `state.error`. Live state includes `taskOutcome`, which also lists calls the provider cancelled. `@zhivex-ai/agents` re-exports `IndeterminateToolExecutionError`, `AgentRunStoreCapabilities` from `/ops`, and `getAgentApprovalQueueErrorCode` with its `AgentApprovalQueueErrorCode` type from `/control-plane`.
- 26e7257: Run `generateText` and `streamText` on one shared step executor. `finish` events from `streamText` now include `scope` to distinguish the end of a step (`"step"`) from the end of the call (`"operation"`). Set `missingFinishMode: "error"` on `streamText` or `streamObject` to fail when a model stream ends without a `finish` event.

### Patch Changes

- Updated dependencies [0f350c1]
- Updated dependencies [4540676]
- Updated dependencies [a5b9669]
- Updated dependencies [672ba9a]
- Updated dependencies [5cde66f]
- Updated dependencies [26e7257]
  - @zhivex-ai/core@1.45.0

## 1.50.0

### Minor Changes

- 789e54b: Add the optional `modelType` field to model catalog entries and classify every entry in the SDK default catalog. Add OpenRouter capability profiles for `openai/gpt-6.1-terra`, `openai/gpt-6.1-sol`, `anthropic/claude-sonnet-5.5`, `anthropic/claude-haiku-5.5`, `x-ai/grok-4.7`, `meta/muse-wonder` and `google/gemini-3.8-flash`, so the adapter accepts the tools, reasoning and vision uses that the catalog recommends.
- 27475ee: Recognize core errors across duplicate installed copies of `@zhivex-ai/core` with `instanceof`. Add `externalEffects` to `ToolDefinition` so interrupted side-effecting tools stop with an unknown outcome; the OpenAI computer metadata remains an alias. Leave a journaled tool execution indeterminate when saving its result fails after the tool returned, and reject `policy.leaseMode: "required"` when the store does not support leases.
- 4146b75: Add `IndeterminateToolExecutionError` for tool executions whose outcome is unknown. `createMcpToolSet()` now raises it by default when an MCP call fails with `INDETERMINATE` or is interrupted after dispatch, so agent runs stop for reconciliation. `createMcpToolSet()`, `createHttpTool()`, and `createRemoteA2aAgentTool()` accept `externalEffects`, and the MCP server reports unknown outcomes with code `INDETERMINATE`. The agent journal stores `null` when a tool returns `undefined` and returns the persisted output when only the acknowledgement of a journal write was lost.
- 871f9e2: Add the focused `@zhivex-ai/sdk/agents`, `@zhivex-ai/sdk/ops`, `@zhivex-ai/sdk/control-plane`, `@zhivex-ai/sdk/realtime`, and `@zhivex-ai/sdk/generation` entrypoints, which re-export the Core subpaths of the same name. `@zhivex-ai/sdk/runtime` remains available as a compatible alias.
- bd3ae93: Add opt-in server-side chat APIs: `parseChatRequest()` and `validateChatRequest()` accept only user content and approval decisions, `createChatHandler()` serves chat over Runner sessions, and `projection: "public"` reduces approvals, removes provider data, and hides internal errors in UI output. `parseUIMessageRequest()` accepts `allowedRoles`, and calling it without that option is deprecated for untrusted input. Approval queue errors carry stable codes readable with `getAgentApprovalQueueErrorCode()`, and `createMcpDestinationPolicy()` blocks private MCP HTTP destinations. `core/a2a` no longer loads filesystem session backends.
- dc8e9dc: Add an optional `capabilities` descriptor to `AgentRunStore` and declare it on every built-in store. SQLite `list()` and `deleteExpired()` now use an index instead of reading the whole table, with unchanged results and cursors. PostgreSQL fenced writes hold a `FOR SHARE` lock on the lease row until they commit. `migrateAgentRunState()` and `normalizeAgentRunState()` run an internal chain of forward-only schema migrations.

### Patch Changes

- f784cf5: Enable lease-fenced reconciliation on SQLite and PostgreSQL agent stores, split session backends out of the runner facade, share journal replay helpers between text and live agents, declare MiniMax tier-c agent capabilities, route Qwen satellite modules through `core/provider`, and make Gateway the sole retry owner for routed model calls.
- 64d7ccb: Stop `generateText` between steps when `abortSignal` is aborted, even if the model ignores the signal. When output redaction leaves a step's text unchanged, `streamText` now keeps the collected part order and text `providerMetadata`. Collected stream output also masks matches that only appear inside a single text part.
- 50a6b80: Support `grok-5-beta` for teams with enterprise beta access. The xAI adapter uses global Responses by default and accepts reasoning efforts through `max`. The SDK catalog records the combined 576,000-token context window and promotional pricing, including the higher rates at 256,000 prompt tokens.
- fb72c67: Fix MCP OAuth PKCE on Node.js 18 and open WebSocket connections without custom headers, such as Gemini Live, through `ws` on Node.js 18 and 20. Multipart uploads for OpenAI, Azure OpenAI, and xAI transcription and for DeepSeek and Qwen files no longer require the global `File` constructor.
- def3a0d: Fix ID generation on Node.js 18, where global Web Crypto is unavailable. This restores Qwen Responses streaming and search metering, Qwen Cloud speech and transcription task IDs, Qwen Audio 4 Live event IDs, Gemini streaming and search metering, default MCP HTTP server session IDs, and A2A IDs.
- ad1962a: Preserve `Retry-After` as `ProviderHTTPError.retryAfterMs` in the shared Chat Completions transport and in the DeepSeek, Meta, Vertex and xAI adapters. Adapter retries and Gateway backoff now honor the server-requested delay, and existing error messages stay the same.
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

## 1.49.0

### Minor Changes

- a061733: Support Qwen Audio 4 speech synthesis, recorded and streaming transcription, and full-duplex Live conversations on QwenCloud. Include all four model IDs in the SDK catalog.

### Patch Changes

- Updated dependencies [a8c28c2]
  - @zhivex-ai/core@1.43.1

## 1.48.0

### Minor Changes

- 4a83a54: Add Qwen Image 3.5 to the SDK catalog snapshot `2026-12-30` and Qwen adapter. Generate and edit images with up to ten references, preserve details across edits, request transparent PNGs or inline image bytes, and submit asynchronous URL jobs.

## 1.47.0

### Minor Changes

- 19efb76: Add scoped control-plane and run-tree reads. Share the execution lifecycle across run and stream, validate terminal responses before publishing success, and recover pending validation without another provider request.

  Preserve winning checkpoints, partial approvals, step receipts and budgets on resume. Journal dynamically prepared tools, isolate duplicate realtime requests, release worker leases on cleanup failures and reduce repeated subagent tree lookups.

### Patch Changes

- Updated dependencies [19efb76]
  - @zhivex-ai/core@1.43.0

## 1.46.0

### Minor Changes

- 916cf85: Add eight Claude Opus 5.6 and Sonnet 5.6 routes across Anthropic, Vertex, Bedrock and OpenRouter. The catalog includes standard token and cache pricing for Anthropic and OpenRouter. Existing model defaults stay unchanged.

### Patch Changes

- Updated dependencies [916cf85]
  - @zhivex-ai/core@1.42.0

## 1.45.0

### Minor Changes

- 38eb54f: Add Gemini Helium (`gemini-helium`) to Gemini and Vertex with five reasoning levels, automatic continuation for long responses, and catalog pricing and limits. Vertex supports Helium in `global` and `us`.

## 1.44.0

### Minor Changes

- 766380e: Support `gpt-live-1.2` in the SDK catalog, Live WebSocket sessions and experimental WebRTC helpers. Configure reply timing with `providerOptions.speech_eagerness` and opt into browser video negotiation with `negotiateVideo`. Existing audio-only defaults are unchanged.

## 1.43.0

### Minor Changes

- 1d4a84f: Add 30 model routes across nine hosts to the SDK catalog, including MiniMax M4, Gemini Live and Duplex, Muse Ember, Qwen4 and OpenRouter media. Mark both retired Meta Contributor IDs as historical and update pricing and retirement metadata. The catalog now covers 352 entries across 15 providers.

### Patch Changes

- Updated dependencies [1d4a84f]
  - @zhivex-ai/core@1.41.4

## 1.42.0

### Minor Changes

- c331ca4: Support GPT-6.3 Astra through OpenAI Responses and explicit Chat Completions. Map Responses audio input and hosted video references, validate persistent reasoning settings, and reject Pro and Ultrafast. Include the model's context limits, Standard text prices and long-context pricing in the SDK catalog.

### Patch Changes

- 87d599e: Validate the effective model and messages after step preparation, including audio, reasoning and structured output. Preserve the last responding model in durable agent state. Bedrock Converse rejects conflicting model IDs and unsupported media and advertises reasoning only for mapped families.

  Gateway resolves capabilities per destination, keeps model selection and attempt reporting aligned, excludes tools from exact caching and accepts equivalent route bindings with reordered keys.
- Updated dependencies [87d599e]
  - @zhivex-ai/core@1.41.3

## 1.41.2

### Patch Changes

- c070a79: Reduce repeated full-state copies in agent tool loops. Validate the serialized checkpoint before retaining it in the in-memory run store. Compare ordinary history data without serializing equal messages on supported runtimes, and preserve JSON serialization behavior for getters, raw JSON, and proxies.
- d54195c: Add GPT-Live-1.1 and Gemini 4 Live model IDs. Support Gemini 4 Live background thinking and the separate audio-only Live Translate session contract.
- 615ea14: Add GLM-5.4, Step 5, GPT-6.2 Sol, and Amazon Ergo route metadata and provider-specific capability profiles.
- d0b630e: Update standard pricing for GPT-5.6 Sol and Gemini 4 Carbon and Argon, including Vertex global Argon pricing. Record the Gemini API Argon retirement and redirect to Carbon.
- Updated dependencies [c070a79]
  - @zhivex-ai/core@1.41.2

## 1.41.1

### Patch Changes

- ec101e9: Improve npm discoverability: add governance and agent keywords to the SDK, core, and agents packages, and point `@zhivex-ai/core` readers to `@zhivex-ai/sdk` as the recommended entry point.
- Updated dependencies [ec101e9]
  - @zhivex-ai/core@1.41.1

## 1.41.0

### Minor Changes

- 8367b5d: Support Gemini 4 Neon on Gemini and Vertex with four thinking levels, model-specific validation, and catalog pricing and limits. Follow long-decode continuations across GenerateContent and foreground Interactions, and expose Interaction checkpoints for explicit resumption.

### Patch Changes

- Updated dependencies [8367b5d]
  - @zhivex-ai/core@1.41.0

## 1.40.0

### Minor Changes

- 6d2bcb6: Add first-class support for OpenAI GPT-6.2 Astra and Sol. Both use Responses by default and support explicit Chat Completions for requests without tools. The SDK catalog includes their context limits, Standard token rates, and long-context pricing.

## 1.39.1

### Patch Changes

- bc50ed0: Add Qwen4-Max and Qwen4-Max-Preview to the SDK catalog with independently sourced output limits and preview lifecycle metadata, without inferred pricing.

## 1.39.0

### Minor Changes

- Reduce repeated scanning in structured-output and SSE streams. Add optional
  `snapshotIntervalChars` for grouped object snapshots and optional LRU entry/byte
  limits and TTL to the in-memory generate cache. Existing event shapes, default
  snapshot frequency, unlimited no-argument cache retention, and final schema
  validation remain compatible.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.40.0

## 1.38.1

### Patch Changes

- Add Gemini 4 Hydrogen with low, medium, high, and xhigh reasoning on Gemini and Vertex, model-specific request validation, implicit-only caching, and Vertex global/us/eu location checks. Add catalog context/output limits and current Standard pricing with host-specific evidence and non-global Vertex pricing notes.
- Updated dependencies [8f98ad7]
  - @zhivex-ai/core@1.39.1

## 1.38.0

### Minor Changes

- Add native Gemini Decisions through `createGemini().decisionModel()`, defaulting to `gemini-decision-1`. Support predicates, choices and rubric scores over text, image, audio, video and PDF evidence, inline base64 or HTTPS/Files API URIs, media resolution, predicate criteria, confidence and per-modality token usage.
  
  Extend portable decision contracts and capability-gated validation for multimodal inputs. Preserve the existing input limits and accepted formats of other providers. Let the gateway snapshot large requests within the tightest selected destination budget before any network attempt. Add the model to the SDK catalog, tests and usage documentation.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.39.0

## 1.37.1

### Patch Changes

- Add Claude Fable/Mythos 5.2, Gemini 4 Carbon, and Omni 1.2 Flash to the catalog.
  Validate Claude 5.2 forced tools, computer tools, and advisors; support bound
  thinking and fast mode. Apply Carbon reasoning and implicit-cache rules and
  Omni 1.2 Interactions duration validation. Record host-specific model IDs and
  current direct-provider prices without assigning them to partner hosts.
- 5abec43: Add GPT-6-Cyber and GPT Image 2.6 Flare and Sunburst, including Responses and Chat routing, Daybreak access validation, and Image API generation and edit contracts.

## 1.37.0

### Minor Changes

- 938d483: Align provider contracts and the November catalog: FlashX vision/reasoning,
  explicit Gemini GenerateContent logging opt-out, typed DeepSeek Search/Fetch,
  opt-in Anthropic message threads, Meta native computer protocol, Qwen TTS 3.1
  and AudioGen routing, and verified current token/cache prices with promotion
  terms. No implicit training consent, automatic thread replay, or future rate
  activation is introduced.
- e97ac3f: Expose capability-derived agent support tiers and the optional durableAgent flag. Add live-certification display metadata independently of the derived tier, and correct tool-less Qwen and Gemini realtime surfaces to Tier C. Qwen Omni 3.8 realtime remains Tier B pending live certification.

### Patch Changes

- b4eac3d: Add Qwen Audio 3.1 Realtime Flash to the catalog and accept its documented realtime session options, including tools together with web search. Published audio realtime models also accept the documented `smart_turn_v2` turn type, and their `voiceprint_audio_list` events stay on the provider-data path. Stricter voiceprint URL and `search_options.enable_source` checks apply only to 3.1 Flash.
- Updated dependencies [938d483]
- Updated dependencies [e97ac3f]
  - @zhivex-ai/core@1.38.0

## 1.36.0

### Minor Changes

- e3f4af2: Add OpenAI `gpt-6.1-terra` to the release-managed catalog with a 1,050,000 combined context window, 922,000 max input tokens, 128,000 max output tokens, and standard rates of $1 input, $0.05 cached input, $1.25 30-minute cache write, and $5 output per million tokens. Prompts above 272K input tokens use 2x input and cache rates and 1.5x output. Azure OpenAI lists the same id without a token price. OpenRouter `openai/gpt-6.1-terra` records the published standard rates and leaves the long-context multiplier unset.
- e3f4af2: Add `kimi-k3.1-pro` and `kimi-k3.1-pro-highspeed` with a 1,048,576-token combined context window and the documented input, cached-input, 5-minute cache-write, and output rates. `kimi-k3` stays the Kimi package default.
- e3f4af2: Add Qwen PixVerse V6 `pixverse/pixverse-v6-t2v`, `pixverse/pixverse-v6-it2v`, `pixverse/pixverse-v6-kf2v`, and `pixverse/pixverse-v6-r2v`. The default Qwen host is unchanged.
- e3f4af2: Re-export the OpenAI Decisions GA types from `@zhivex-ai/core`: `DecisionContentPart`, `DecisionImageDetail`, `DecisionImagePart`, `DecisionInputMessage`, `DecisionJsonPart`, `DecisionPromptCacheBreakpoint`, `DecisionPromptCacheOptions`, `DecisionQuestionInstructions`, `DecisionQuestionPart`, `DecisionScoreLevel`, `DecisionTextPart`, and `DecisionToolStatus`.

### Patch Changes

- Updated dependencies [e3f4af2]
  - @zhivex-ai/core@1.37.0

## 1.35.0

### Minor Changes

- 8e377e4: Accept `provider/model` strings, an OpenAI-compatible provider factory, and optional AI SDK loop controls (`stopWhen`, `prepareStep`, `activeTools`, `Output`, JSON Schema tools, and shared `topP` / `seed` / `stopSequences`) without changing existing call defaults. `stopWhen` without `maxSteps` uses a 20-step safety ceiling instead of one step or an unbounded loop. OpenAI family checks reject shared `topP` on models that already reject `top_p`, and warn-and-omit shared `seed` / `stopSequences` in both API modes. `Output.object` reads the final step. MCP stdio process-exit errors keep their code and message prefix and append a stderr tail that is redacted before it is truncated.

### Patch Changes

- d17c142: Record the Gemini API shutdown of `gemini-3.1-flash-lite` on 2027-05-07 and the Vertex retirement of `multimodalembedding@001` on 2027-04-01. Stop recommending the Gemini API entry. Default model ids are unchanged.
- db843bd: Record source-backed shutdown dates for catalogued Gemini API and Vertex models, stop recommending those retiring entries, and add Vertex `deepseek-ai/deepseek-v4.1-flash-maas`. Azure OpenAI `gpt-4o-mini` now retires on 2027-04-14. Default model ids are unchanged, and the new Vertex model has no invented token price.
- Updated dependencies [8e377e4]
- Updated dependencies [7a8b754]
- Updated dependencies [f1ed0ce]
  - @zhivex-ai/core@1.36.0

## 1.34.0

### Minor Changes

- e41524d: Add experimental Agent2Agent (A2A) 1.0 support at `@zhivex-ai/core/a2a` and `@zhivex-ai/sdk/a2a`. `createA2aAgentServer` exposes a Zhivex agent over JSON-RPC, including streaming, task lookup, cancel, and approval resume stored in the Runner session service. `RemoteA2aAgent` and `createRemoteA2aAgentTool` call a remote agent from a parent agent's tools. Browser bundles keep the client and throw from the server factory. `A2A_API_STABILITY_MANIFEST` classifies every runtime export as experimental.
- 1a35b44: Add an experimental MCP server at `@zhivex-ai/core/mcp-server` and `@zhivex-ai/sdk/mcp-server`. It exposes local tools and agents to MCP clients over Streamable HTTP and newline-delimited stdio, pinned to protocol `2025-11-25`. Tools and agent registrations that require approval are not executed; an in-run approval pause is returned as `APPROVAL_REQUIRED` and is not resumed. Synchronous tool failures, `isEnabled`, guardrails, authentication, and reading the HTTP body stay inside the call deadline. Agent progress is not awaited after that deadline, and a throwing `toRunInput` returns `AGENT_FAILED`. Closing the server aborts in-flight HTTP calls. Numeric and string JSON-RPC ids are tracked separately. Oversized HTTP and stdio responses stay within the configured byte cap, and a fatal stdio read or stdin EOF closes the session. A browser `Origin` is rejected unless `allowedOrigins` lists it. HTTP sessions are capped and expire when idle. `timeoutMs` above the 32-bit timer range is rejected, and an HTTP timeout cannot outlive the server call limit. Closing the server during authentication returns 503. `authenticate` receives an `AbortSignal`. `DELETE` aborts in-flight calls. Each session has a concurrency cap, duplicate in-flight ids are rejected, and stdio holds that slot until the response is written. Authentication, the body read, and the call share one HTTP deadline. Schema refinements that throw, and a throwing `toDefinition`, stay inside a tool error. Tool execution context ids keep the JSON-RPC id type. A custom session id that is not visible ASCII, or that matches a live session, fails `initialize` without storing or replacing a session. An unterminated stdio tail past the message cap closes the session after earlier lines in the same chunk are consumed. Cancelling an SSE response does not surface an unhandled rejection. The Node stdio binder is `@zhivex-ai/sdk/mcp-server-stdio`; browser bundles resolve a stub that throws. `MCP_SERVER_API_STABILITY_MANIFEST` classifies every runtime export as experimental.

### Patch Changes

- f0a6002: Add OpenRouter `meta/muse-spark-open` and the Ollama cloud slug `muse-spark-open` to the release-managed catalog at $1.25 input, $0.15 cached input, and $4.25 output per million tokens. Stop recommending the OpenRouter `openai/gpt-4o-mini` route. Direct Meta Model API ids are unchanged.
- 387e15e: Gateway deployments authorize the registered region and endpoint. Credentialed provider fetches reject redirects and still load against published core 1.34.0. Gemini, DeepSeek, and Qwen file uploads reject bodies over 64 MiB before they are read. Qwen measures base64 uploads by decoded bytes. Meta streams cap tool-call state. The A2A server authenticates a JSON-RPC request before reading its body.
- Updated dependencies [e41524d]
- Updated dependencies [1a35b44]
- Updated dependencies [4b20b24]
- Updated dependencies [387e15e]
  - @zhivex-ai/core@1.35.0

## 1.33.0

### Minor Changes

- 0e7c9f6: Add an experimental fail-closed egress allowlist, beta Latin American redaction detectors, and configurable generateText and streamText redaction for tool inputs and tool results. Agent definitions can carry the same options, and a gateway denies a target before cache or network access.

### Patch Changes

- d3f6e4c: Retry Azure millisecond `retry-after` headers, and fix Bedrock Converse and Azure OpenAI production gaps: typed retries, stream termination, stop reasons, tool-choice history, reasoning round-trip, Entra token providers, deployment base models, Responses URLs, and verified catalog ids. Bedrock Converse reports agent support Tier B. The OpenAI-compatible Bedrock runtime and Azure OpenAI stay Tier A.
- d3f6e4c: Honor Bedrock and Azure reasoning requests that the adapters already map. Older Claude `effort: "none"` no longer enables a default thinking budget. Bedrock advertises adaptive `max` and OpenAI-compatible reasoning mode and context. Azure `providerOptions.baseModel` feeds reasoning validation when core calls `resolveCapabilities`. Core 1.30.1 does not, so those checks still use the deployments map.
- d3f6e4c: Recommend `grok-imagine-image-2.0` for xAI image generation and record the `grok-imagine-image-quality` retirement on 2026-11-02. Mark OpenAI and Azure OpenAI `gpt-4o-mini` catalog entries deprecated through the 2027-01-14 shutdown and stop recommending them.
- Updated dependencies [d3f6e4c]
- Updated dependencies [d3f6e4c]
- Updated dependencies [0e7c9f6]
  - @zhivex-ai/core@1.34.0

## 1.32.2

### Patch Changes

- b5833e3: Add Gemini 4 Argon (`gemini-4-argon`) on the Gemini API and Vertex. Reasoning uses `thinkingLevel` with efforts low, medium, and high, and the catalog records the introductory token price through 2026-11-30.
- 56b07bf: Reject Chat Completions for `grok-4.7`, record xAI cached-input prices and context windows, encode the inclusive 200k tier as an exclusive 199,999-token threshold, and add Grok Imagine image, video, and voice adapters. `grok-voice-2.0` is marked deprecated.
- Updated dependencies [b5833e3]
- Updated dependencies [56b07bf]
  - @zhivex-ai/core@1.33.0

## 1.32.1

### Patch Changes

- 0979b26: Recognize `gpt-6.1-sol` as a vision and tool model that rejects `none` and `minimal` reasoning and requires the Responses API for tools. Treat `grok-4.7` as always-reasoning with `low`, `medium`, `high`, and `xhigh`. Accept Kimi K3 `reasoning_effort` values `low`, `high`, and `max`, and remove retired Kimi ids from the SDK catalog.
- 06fe4f7: Add GPT Image 2.5 Flare and Sunburst qualities `xhigh` and `max`, and map their `16:9` and `9:16` aspect ratios to `1536x864` and `864x1536`. Validate Qwen Image 2.1 Pro and Turbo on the synchronous image path. Refresh the SDK catalog with Muse Wonder 1.0, Gemini Nano Banana 2.1, Gemini 3.8 TTS, the image and Azure GPT-6 entries, OpenRouter frontier routes, Gemini 3.7 and 3.5 deprecations, and the Sonnet 5.5 cache-read price.

## 1.32.0

### Minor Changes

- 51c63c0: Add an experimental MCP stdio client at `@zhivex-ai/core/mcp-stdio` and `@zhivex-ai/sdk/mcp-stdio`. `createMcpStdioClient` spawns a local server and implements the pluggable `McpClient` interface for the MCP 2025-11-25 newline-delimited JSON-RPC subset. Browser bundles resolve a stub that throws. `MCP_STDIO_API_STABILITY_MANIFEST` classifies every runtime export as experimental.

### Patch Changes

- Updated dependencies [51c63c0]
  - @zhivex-ai/core@1.32.0

## 1.31.1

### Patch Changes

- 19dfe07: Support Claude Haiku 5.5 in the Anthropic adapter and model catalogs (direct API, Bedrock, Vertex), including adaptive effort, toolsets, bound thinking, and Haiku-specific refusal/fallback rules.

## 1.31.0

### Minor Changes

- d0a4d08: Allow explicit JSON-safe `maxSteps: "unlimited"` in generation and agent runs, including streaming, resume, state and run-view events. Numeric defaults and independent finite operation/budget limits are preserved. Consumers of maxSteps in state and events must narrow the number/string union before arithmetic; older SDK readers must be upgraded before enabling unlimited persisted runs. Clarify existing optional run-policy timeout semantics without adding or relaxing request/tool timeouts.
- 21ac5a2: Add an experimental portable DecisionModel contract, OpenAI Decisions and Qwen
  System One adapters, and explicit gateway.decide routing with capability preflight,
  refusal preservation, deadlines and request-local cost reservations. Preserve the
  native Qwen decisionModel API and existing language-model routing.

### Patch Changes

- Updated dependencies [d0a4d08]
- Updated dependencies [21ac5a2]
  - @zhivex-ai/core@1.31.0

## 1.30.3

### Patch Changes

- 3978b47: Fail closed on interrupted computer execution, bind immutable approvals and native OpenAI safety acknowledgements to correlated calls, and verify portable text-only completion. Add bounded cancellable callbacks and document application-owned execution and provider limits.
- Updated dependencies [3978b47]
  - @zhivex-ai/core@1.30.2

## 1.30.2

### Patch Changes

- 10bd4ee: Fix streaming backpressure and cancellation, emit structured object completion only after final validation, preserve nested input identity in generate caches, count streamed error events in circuit breakers, and stop parallel workflows promptly when failFast is enabled. Add cooperative cancel hooks to generated text/object stream results and onCancel hooks to SSE/UI response adapters.
- Updated dependencies [70c4fee]
- Updated dependencies [10bd4ee]
- Updated dependencies [10bd4ee]
  - @zhivex-ai/core@1.30.1

## 1.30.1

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
- b1645cf: Add per-invocation memory opt-out for agent runs, streams, resumes, and declared subagents with a persisted disabled policy that survives resumes, while preserving defaults for independent runs and legacy unmarked states.
  
  Claim execution ownership before initializing idempotent memory, including custom stores without leases and runs with leases disabled, so concurrent retries cannot duplicate memory reads.
- Updated dependencies [6ec00f8]
- Updated dependencies [0ea5598]
- Updated dependencies [6f95dac]
- Updated dependencies [fbbd7a1]
- Updated dependencies [b1645cf]
  - @zhivex-ai/core@1.30.0

## 1.30.0

### Minor Changes

- 24bfb1b: Add an application-owned computer use loop for vision models with callable tools, including viewport bounds, visible element actions, no-op feedback, application-verified completion, authorization, screenshots, and step limits. Catalog Muse Spark 1.3 Contributor for portable computer use.

### Patch Changes

- Updated dependencies [24bfb1b]
  - @zhivex-ai/core@1.29.0

## 1.29.2

### Patch Changes

- Keep generated CLI starter dependencies aligned with the SDK and provider package
  versions produced by Changesets. Centralize maintenance metadata and validate
  provider/catalog/Gateway inventories to detect omitted onboarding wiring.

## 1.29.1

### Patch Changes

- e9b7fc8: Support Claude Sonnet 5.5 with typed between-tools thinking, shared none-effort mapping, progress/binding controls, default server fallback, and local validation of incompatible thinking, forced tools, computer tools, and advisor pairings. Preserve Sonnet 5 behavior and opaque conversation history.
  
  Expose Sonnet 5.5 thinking controls and computer/browser toolsets on Vertex with host-specific beta transport. Add separate Anthropic and Vertex catalog entries, verified direct API token/cache pricing, migration documentation, regression coverage, and an opt-in direct API smoke.

## 1.29.0

### Minor Changes

- Promote the opt-in MCP HTTP/OAuth entrypoints to Stable for the documented MCP
  2025-11-25 subset. Export a frozen MCP_HTTP_API_STABILITY_MANIFEST covering the
  entrypoint runtime surface; preserve host-owned credentials, explicit approvals,
  bounded requests, local-only close and no automatic tool replay.
  
  Fix MCP input enum validation accepting undeclared values, including structured
  JSON enum/const values. Add installed Core/SDK certification against the official
  MCP server over HTTPS with OAuth PKCE, refresh, approval/resume and recovery on
  Node and Bun. createMcpToolRegistry remains Beta.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.28.0

## 1.28.0

### Minor Changes

- Allow bounded Qwen Responses hosted search on documented model families, validate output limits, and report incomplete responses as length-limited. Preserve public URL citations across Responses streaming events and terminal snapshots without duplicate citations or replaying citation metadata as API input.
  
  Preserve Google Search grounding metadata, citation indices, queries and attribution in Gemini GenerateContent streaming through bounded, deduplicated provider-data snapshots. Document the distinct Interactions contract.
  
  Expose typed internal hosted-tool metering snapshots and per-route limit evidence. Preserve Qwen search counters, derive Gemini search units without emitting query text in public grounding snapshots, and reject unverified max_tool_calls limits. No prices or credit accounting are added.
- Expose the shared Chat Completions stream assembler and reuse it in OpenAI and Azure OpenAI. Preserve forced tool calls that complete with a provider `stop` reason, normalizing the SDK finish reason to `tool-calls`. Assemble fragmented parallel tool calls by index, retain trailing usage, reject incomplete or malformed tool streams, and cancel the response body when consumption ends. Consolidate Azure language and embedding implementations and clean up timeout resources when streaming requests fail.

### Patch Changes

- Expose focused evaluation, realtime, control-plane, operations, beta, and experimental core entrypoints. Route SDK and agent subpaths and gateway runtime imports through focused surfaces while preserving existing implementation identities and public APIs. Add focused generation cache/prompt and catalog pricing exports.
- Updated dependencies
- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.27.0

## 1.27.2

### Patch Changes

- Add opt-in incremental SQLite run history, deduplicated large text artifacts and paginated history reads. Measure the active durable checkpoint separately from archived history while preserving hydrated state contracts. Persist a bounded terminal update on state-size failures so interrupted runs do not remain running.
- Updated dependencies
  - @zhivex-ai/core@1.26.0

## 1.27.1

### Patch Changes

- Add typed Qwen Cloud decision, advanced text embedding, audio inference, file transcription, image translation and world session APIs. Extend Qwen model-specific media/realtime handling and the SDK discovery catalog, preserve translation stream deltas, and derive realtime endpoints from the configured host. Core authenticated WebSockets support optional bounded binary frames for speech protocols while preserving JSON consumers.
- Updated dependencies
  - @zhivex-ai/core@1.25.0

## 1.27.0

### Minor Changes

- 29ae47c: Add optional per-field context limits and primary-source evidence, separate curated compaction candidates from evaluation artifacts, and expose deterministic opt-in auxiliary model recommendations with freshness, route, credentials, context and cost explanations. Preserve unknown costs and long-context pricing. Add verified GPT-4o mini limits to the SDK-owned catalog.
- 29ae47c: Add explicit paid-compaction route binding, durable reservations and attempt receipts. Preserve confirmed auxiliary consumption even when summary validation or persistence fails, block retries with unknown consumption, and recompute model output ceilings after compaction.
  
  Add a Beta CAS-backed shared token budget coordinator with primary-call reservations, child allotments and auxiliary-call admission, retaining unknown allocations and isolating budget ledgers from ordinary run retention.
- 29ae47c: Add optional MCP resources, resource templates and prompts contracts, and an opt-in HTTP entry with bounded Streamable HTTP transport, public-client OAuth PKCE discovery, host-owned credentials, typed authentication and indeterminate execution errors. Existing tools-only clients and tool approval defaults remain compatible.

### Patch Changes

- be12ce8: Allow shared budget reservations to represent independent remaining input, output, and total ceilings when resuming approval-paused subagents. Preserve all dimension limits, strict confirmed-usage validation, and unknown-usage reservations when provider totals exceed the input/output sum.
- 9e5715a: Reserve only a child's remaining token allowance when resuming approvals, preserving its shared budget identity and lifetime limits. Forward only pending approval decisions across repeated resumes. Release an auxiliary allocation as confirmed zero consumption when its initial checkpoint fails before dispatch, while retaining the operation ID to block unsafe retries.
- Updated dependencies [be12ce8]
- Updated dependencies [29ae47c]
- Updated dependencies [29ae47c]
- Updated dependencies [9e5715a]
- Updated dependencies [29ae47c]
  - @zhivex-ai/core@1.24.0

## 1.27.0-next.1

### Patch Changes

- 2fa183b: Reserve only a child's remaining token allowance when resuming approvals, preserving its shared budget identity and lifetime limits. Forward only pending approval decisions across repeated resumes. Release an auxiliary allocation as confirmed zero consumption when its initial checkpoint fails before dispatch, while retaining the operation ID to block unsafe retries.
- Updated dependencies [2fa183b]
  - @zhivex-ai/core@1.24.0-next.1

## 1.27.0-next.0

### Minor Changes

- Add optional per-field context limits and primary-source evidence, separate curated compaction candidates from evaluation artifacts, and expose deterministic opt-in auxiliary model recommendations with freshness, route, credentials, context and cost explanations. Preserve unknown costs and long-context pricing. Add verified GPT-4o mini limits to the SDK-owned catalog.
- Add explicit paid-compaction route binding, durable reservations and attempt receipts. Preserve confirmed auxiliary consumption even when summary validation or persistence fails, block retries with unknown consumption, and recompute model output ceilings after compaction.
  
  Add a Beta CAS-backed shared token budget coordinator with primary-call reservations, child allotments and auxiliary-call admission, retaining unknown allocations and isolating budget ledgers from ordinary run retention.
- Add optional MCP resources, resource templates and prompts contracts, and an opt-in HTTP entry with bounded Streamable HTTP transport, public-client OAuth PKCE discovery, host-owned credentials, typed authentication and indeterminate execution errors. Existing tools-only clients and tool approval defaults remain compatible.

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.24.0-next.0

## 1.26.0

### Minor Changes

- e705a21: Add configurable streaming replay retention and queue limits, including opt-in bounded tail replay for long text, object, and agent streams. Preserve full replay and text-only error behavior by default and document collect-based completion checks. Separate raw agent context input from parsed schema output in class and functional APIs. Expose operational error constructors through the agents facade and reject invalid maxSteps before generation.

### Patch Changes

- f35fafe: Persist terminal agent output redaction across successful runs and later guardrail rejection. Sanitize final state, message/step text, tool result payloads, structured output and metadata while preserving durable execution controls. Document the boundary for live streams, intermediate checkpoints and historical records.
- 4f51d78: Preserve failed subagent links and confirmed usage across terminal errors and durable recovery. Aggregate nested descendants once by run ID, expose unknown usage run IDs in budget diagnostics, and prevent replay of failed idempotent delegations. Preserve the primary execution error when saving its failure or notifying subagent completion also fails.
- Updated dependencies [f35fafe]
- Updated dependencies [4f51d78]
- Updated dependencies [e705a21]
  - @zhivex-ai/core@1.23.0

## 1.26.0-next.2

### Patch Changes

- Persist terminal agent output redaction across successful runs and later guardrail rejection. Sanitize final state, message/step text, tool result payloads, structured output and metadata while preserving durable execution controls. Document the boundary for live streams, intermediate checkpoints and historical records.
- Updated dependencies
  - @zhivex-ai/core@1.23.0-next.2

## 1.26.0-next.1

### Patch Changes

- 15cd12e: Preserve failed subagent links and confirmed usage across terminal errors and durable recovery. Aggregate nested descendants once by run ID, expose unknown usage run IDs in budget diagnostics, and prevent replay of failed idempotent delegations. Preserve the primary execution error when saving its failure or notifying subagent completion also fails.
- Updated dependencies [15cd12e]
  - @zhivex-ai/core@1.23.0-next.1

## 1.26.0-next.0

### Minor Changes

- Add configurable streaming replay retention and queue limits, including opt-in bounded tail replay for long text, object, and agent streams. Preserve full replay and text-only error behavior by default and document collect-based completion checks. Separate raw agent context input from parsed schema output in class and functional APIs. Expose operational error constructors through the agents facade and reject invalid maxSteps before generation.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.23.0-next.0

## 1.25.2

### Patch Changes

- Support GPT-6 Sol and Luna with automatic Responses routing, current capabilities, and Chat Completions/sampling validation. Support Claude Opus 5.5 always-on thinking, automatic tool selection, thinking display and binding controls, and the computer toolset migration. Add all three models and their direct-provider pricing to the SDK catalog.

## 1.25.1

### Patch Changes

- Add a model-specific Qwen 3.8 LiveTranslate realtime contract with automatic translation, language and audio validation, glossary and explicit cloning-option forwarding, source transcript deltas, preserved provider events, acknowledged setup and graceful close. Add the model to the SDK-owned catalog. Cloning availability and voice enrollment remain subject to the documented upstream limitations.
  
  Expose native Qwen voice enrollment, listing and deletion with explicit target selection, bounded responses and no automatic mutation retries. Add a reproducible audio comparison and optional create/use/delete audit; the exact LiveTranslate 3.8 enrollment target and create/use/delete lifecycle are verified live in Singapore.

## 1.25.0

### Minor Changes

- 62539ac: Preserve validated terminal usage on rejected Responses tool calls without emitting unsafe calls.

### Patch Changes

- Updated dependencies [62539ac]
  - @zhivex-ai/core@1.22.0

## 1.24.0

### Minor Changes

- Expose updateContextCache and UpdateContextCacheOptions through the unified SDK. Providers without expiration updates fail with UnsupportedFeatureError.
- Add the optional context-cache expiration update contract and implement Vertex cache PATCH with explicit field masks, expiry validation, retries and deadlines.
- Expose source-backed model lifecycle metadata and expand the SDK Vertex catalog to partner chat and specialized models. Enable supported Claude native tools on Vertex, prompt-cache TTL validation and session affinity, while rejecting unsupported image/document sources and beta features locally.

  Enable Vertex-supported automatic Claude compaction and context editing with body beta flags and strategy validation; keep direct-only on-demand compaction rejected.

  Add a dedicated claude.countTokens client with native Claude message blocks, tools and system inputs, OAuth/location guards, bounded responses and normalized input-token counts.
- Add Vertex to agent scaffolding and doctor. Generate project/location configuration for ADC, preserve publisher-qualified model IDs, and distinguish configuration from verified Google authentication and model access.
- Expose realtime tool-call cancellation events with correlated IDs. Vertex maps native cancellation messages; callback sessions suppress cancelled call replays and reject late results locally while retaining the connection. Live agents propagate per-call cancellation to approval waits and tool execution through an optional session signal, retaining indeterminate durable claims when effects may still be running. This does not undo local tool side effects.
- Add a host-neutral Chat Completions transport with tool history, schema output, streaming, reasoning metadata, bounded tool arguments, cancellation and HTTP retries. Expose it as a Beta provider-construction helper.

  Route Vertex publisher/model selectors through Google-authenticated Chat Completions or publisher raw prediction, preserving Vertex provider identity and host-specific reasoning controls. Add explicit chatModel selection for self-deployed endpoints with deployment capability overrides.

  Reject partner selectors on Google-specific factories and include current GLM 5.2, Gemma 4, Llama 4 and gpt-oss 120B MaaS entries in the SDK catalog without inheriting other models' retirement dates or pricing.

  Default GPT OSS and Qwen tool requests to explicit auto choice. Reject GPT OSS required/named choices unsupported by Vertex; this fixes the live host template error when a GPT OSS tool request omits tool_choice.

  Normalize omitted GPT OSS tool descriptions to an empty string, as required by the Vertex Harmony serializer.

  Map required tool choice to the native Mistral publisher value any without changing other publishers.

  Keep self-deployed reasoning capabilities independent of hosted model names. Enforce Chat Completions capability restrictions for native tool-choice, parallel-call and response-format options and streaming. Record Jamba 1.5 retirement metadata in the Vertex catalog.

  Select hosted chat capabilities and thinking controls from exact model profiles instead of publisher/name prefixes. Unknown IDs retain text transport without advertising unverified advanced capabilities.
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
- Support Gemini 3.5 Transcribe with native language hints, vocabulary, timestamps, diarization and formatting configuration. Preserve complete transcript text and typed native word/speaker details. Add the synchronous model to the Vertex catalog and reject incompatible configuration and Live-model use in the synchronous factory.

  Support the dedicated Live Transcribe model with text-only setup, recognition options, replaceable interim hypotheses, final user transcripts and audio-stream-end/mute handling. Add its catalog entry and reject unsupported conversation controls.
- Support multimodalembedding@001 text and image embeddings through the unified embedding factory. Add a native multimodalEmbeddings client for combined text/image/video requests, preserving video segment timestamps and individual vectors. Include the model in the Vertex catalog.
- Pass the previous session configuration to realtime update callbacks. Vertex Live now updates instructions through system client content instead of resending setup, and rejects immutable configuration changes before sending them.
- Share the authenticated Node/Bun WebSocket transport through core. Vertex Live now connects with OAuth headers without a custom factory; Qwen reuses the same implementation. Keep browser transport selection separate, disable redirects, and handle handshake cancellation/timeout errors without unhandled socket events.
- Allow Gemini to answer after a forced Vertex tool call completes, while preserving explicit tool disabling. Correct the Kimi Thinking publisher identifier and DeepSeek OCR capability flags. Keep the earlier Kimi publisher spelling as a normalized alias.

  Enable documented DeepSeek R1-0528 function calling and disable the reasoning flag for Grok non-reasoning variants. Add the Vertex-hosted Grok catalog entries with explicit Grok 4.1 retirement metadata.
- Add a native `virtualTryOn.generate()` client with named person/product images,
  inline and GCS input, masks and native options, normalized image output and
  filtering reasons. Include Virtual Try-On in the Vertex catalog and reject
  routing this specialized model through Gemini generation factories.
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

## 1.23.0

### Minor Changes

- Normalize inline base64 image inputs with their MIME type for Qwen, OpenAI, xAI, Azure OpenAI, Meta, and OpenRouter across Chat/Responses generation and streaming. Preserve HTTP(S) and existing base64 image data URLs without mutating history. Use native base64 source blocks for Anthropic. Share the adapter serializer through Core's provider entrypoint, with explicit validation and a required MIME type for bare base64.

  Observe streamText's internal final-result rejection for consumers that only iterate eventStream or textStream, while preserving the error event and collect() rejection. Add isolated Node regressions for HTTP, network, mid-stream, cancellation, and provider error events.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.20.0

## 1.22.1

### Patch Changes

- Add explicit QwenCloud profiles for DeepSeek V4/V4.1, GLM 5.2/5.3, Kimi K3,
  and MiniMax M2.5, with model-specific reasoning, protocol routing, vision,
  JSON output, hosted-tool validation, and preserved reasoning in tool loops.
  Expand the SDK catalog with the exact hosted model IDs without assuming
  upstream vendor pricing or region availability.

## 1.22.0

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

## 1.21.1

### Patch Changes

- Support Qwen3.8-Omni-Flash HTTP with multimodal Chat and Responses inputs, hybrid reasoning, text-only output guardrails, and model-specific hosted-tool validation. Add the model and published pricing to the SDK catalog.

## 1.21.0

### Minor Changes

- Add persisted task outcomes that distinguish technical completion from indeterminate effects, and a Beta API for verified external-effect reconciliation with audit history, lease fencing, replay protection, and restart recovery. Serialize file-store journal CAS and lease mutations. Agent evaluations exclude pending reconciliation from passing cases.
- Align September provider releases: enable DeepSeek V4.1 Flash vision and legacy aliases, remove stale fixed DeepSeek prices, add Gemini 3.8 Live catalog entries and background-thinking protocol handling, preserve signed Anthropic compaction and billed iterations, and expose native Beta managed-agent resources for OpenAI and Anthropic. Keep managed provider state separate from the local agent runtime and document certification boundaries. Accept empty HTTP 202 acknowledgements for native OpenAI agent events and allow Anthropic compaction of completed assistant turns.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.18.0

## 1.20.0

### Minor Changes

- a909491: Add catalog-backed model cost valuation with cache breakdown, long-context pricing, explicit reasoning semantics, provenance and unknown-cost handling. Gateway costAccounting adds opt-in request quotes and per-attempt reported valuations without changing the legacy rate budget or retrying successful calls on accounting errors.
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

## 1.19.0

### Minor Changes

- 0679e5c: Add GPT-Live-1 server WebSocket sessions with continuous audio, timestamped transcripts, client delegation, context appends, input muting and acknowledged close with final usage. Add the provider-neutral runRealtimeDelegations bridge for application-owned agents, with bounded context, serialized backend tasks, duplicate detection and cancellation. Keep full-duplex sessions separate from the turn-based streamLiveAgent lifecycle. Add the model to the SDK catalog without inventing token pricing for duration-billed voice. Responses-managed delegation, browser WebRTC and SIP are not implemented by this adapter.

### Patch Changes

- Updated dependencies [0679e5c]
  - @zhivex-ai/core@1.16.0

## 1.18.0

### Minor Changes

- Preserve response usage, finish reason and paired diagnostics when strict tool-name validation rejects a batch. Add ToolNotRegisteredError and explicit unknownToolMode recovery bounded by model steps and agent budgets, without executing or approving unknown calls.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.15.0

## 1.17.0

### Minor Changes

- ca4cc73: Add opt-in toolExecution.validationErrorMode="tool-result" to return sanitized schema validation errors to the model without executing or approving invalid calls. Preserve strict validation by default, correlate results across mixed batches and approval resumes, and account for current tool errors in agent budget preflight.

### Patch Changes

- Updated dependencies [ca4cc73]
  - @zhivex-ai/core@1.14.0

## 1.16.0

### Minor Changes

- Expose the shared structured output prompt helper through Core and SDK. Resolve Gateway auto object mode per destination without restarting tool loops, including fallback between native and prompted output.

  Prevent uncooperative stream cleanup from blocking timeout or cancellation. Record terminal stream attempts, reject provider error events consistently, sanitize all attempt diagnostics, and honor bounded Retry-After delays.

- Preserve approval policies, tool choice and lifecycle hooks in object generation. Treat provider stream error events as terminal failures before executing buffered tools.

  Expose withResponseRetry in Core and SDK and use it for OpenAI, Anthropic, Gemini and Qwen language generation/stream startup. Honor Retry-After and share timeout signals with retry waits. Cancel DeepSeek backoff on timeout. Preserve exact Uint8Array and Buffer view boundaries when uploading files through Meta and xAI.

### Patch Changes

- Fix persisted agent compaction counting model usage twice and use current response usage for per-step budget preflight, with or without a run store. Preserve correlated tool-call, approval, and result groups across compaction boundaries, including parallel calls. Serialize synthetic assistant text as output_text in OpenAI Responses while retaining its role and native output metadata.
- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.13.0

## 1.15.0

### Minor Changes

- 744dec7: Add an optional model tool-history capability and an opt-in discriminated JSON tool-result format. OpenAI and Qwen Chat/Responses, and DeepSeek Chat, preserve all tool results and can explicitly serialize success/error envelopes for gateway continuation. Existing direct SDK calls retain raw result serialization. Gateway routing honors adapter-declared support, enables cross-provider fallback without replaying resolved tools, and rejects explicit private-thinking replay for the portable DeepSeek/Qwen subset. Their default portable replay runs without thinking.

### Patch Changes

- 744dec7: Default newly scaffolded OpenAI agents to GPT-6 Astra using the adapter's automatic Responses routing. Explicit --model selections remain unchanged.
- 744dec7: Support Claude on Vertex with Google bearer authentication, Anthropic publisher routing, text, client tools, streaming, reasoning, and native structured output on supported models. Reuse Anthropic message mapping through an explicit host transport factory and reject direct-API-only features.

  Keep the Vertex package, factory, and provider identity. Add validated explicit publisher resources to raw prediction, limit raw prediction capabilities to their actual contract, and correct Model Garden coverage documentation. Add separate Vertex Claude catalog entries without inheriting direct Anthropic pricing or recommendations.

- Updated dependencies [744dec7]
  - @zhivex-ai/core@1.12.0

## 1.14.0

### Minor Changes

- Refresh the release-managed model catalog for September 2026, including Astra, Claude 5.1, Gemini 3.8, Muse Spark 1.3, Lyria 3.5, and Qwen. Preserve the frozen core compatibility snapshot and historical retired Kimi entries while removing retired-model recommendations.

  Route OpenAI/Azure Astra through Responses by default and validate its request controls. Add explicit Azure Responses mode for opaque deployment names and normalize Responses reasoning and named tool choice. Validate Gemini 3.8 sampling/prefill/reasoning, recognize Qwen Max/Flash snapshots and Ollama Qwen 3.8, and reject forced tool choices for Claude 5.1. Add typed Claude progress-display and thinking-binding controls with automatic beta headers.

  Catalog additions and offline regression coverage do not imply authenticated model availability or complete parity with every new upstream protocol.

## 1.13.0

### Minor Changes

- 2efba2f: Add first-class support and catalog coverage for Gemini 3.7 Flash, Gemini 3.5 Transcribe and Transcribe Live, Gemini Omni 1.1 Flash, Grok 4.6, and DeepSeek V4 Flash Vision Exp with Files API. Enforce current model-specific reasoning and realtime contracts, and restore the configured Qwen realtime frame-size limit on Bun 1.4.

### Patch Changes

- 2efba2f: Add current Anthropic authentication support for Bearer tokens, personal and service-account API keys with workspace selection, rotating API-key providers, named profiles, and Workload Identity Federation with cached token refresh and one forced refresh after a 401. Teach the SDK doctor command to recognize API keys, auth tokens, configured WIF environments, and active profiles.

## 1.12.0

### Minor Changes

- ed84fd9: Add a Beta, schema-versioned provider conformance contract with strict evidence states, TTL expiry, redaction, baseline comparison, fail-closed gates, JSON/Markdown reporting, installed-package evidence, and CI provenance support.

### Patch Changes

- Updated dependencies [ed84fd9]
  - @zhivex-ai/core@1.11.0

## 1.11.0

### Minor Changes

- Add first-class GLM-5.3 Flash support with required-thinking validation, `low`/`high`/`max` reasoning efforts, ordered multi-image input, general API and Coding Plan documentation, provider smoke coverage, and current catalog metadata with list pricing.
- Add first-class Qwen 3.8 Flash support with hybrid reasoning, multimodal image and video input, native JSON Schema output, production endpoint validation, catalog pricing, and model-aware authenticated tool-loop certification.

## 1.10.0

### Minor Changes

- 8faf5c9: Add sanitized provider tool-call diagnostics, durable Agent error metadata, and fail-closed OpenAI Responses tool-call assembly that waits for terminal completion before local policy or execution.

### Patch Changes

- Updated dependencies [8faf5c9]
  - @zhivex-ai/core@1.10.0

## 1.9.1

### Patch Changes

- Updated dependencies [0ed1991]
  - @zhivex-ai/core@1.9.1

## 1.9.0

### Minor Changes

- 4b3a4ec: Add a Beta, instance-local model resolver for explicit `provider/model` identifiers, application aliases, typed preflight failures, and immutable trace/budget metadata while preserving direct provider factories as the canonical path.

### Patch Changes

- Updated dependencies [4b3a4ec]
  - @zhivex-ai/core@1.9.0

## 1.8.0

### Minor Changes

- Add Beta comparative model evaluation suites, built-in scorers, reports, cost and latency summaries, regression thresholds, report comparison, and local CLI commands.

  Add provider-scoped default catalog provenance, focused SDK runtime/workflow/UI/evaluation entrypoints, and an explicit Experimental helper for validated raw provider-option passthrough. Align the stability manifest helpers with their documented Stable contract.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.8.0

## 1.7.0

### Minor Changes

- Harden the shared runtime and make its architectural boundaries explicit. File-backed generation caches now use private atomic hashed storage with bounded reads, safe cache-key canonicalization, and explicit authentication scopes; abort composition preserves reasons and supports cleanup; and circuit breakers cover streamed failures with per-model half-open probes.

  Add focused Core entrypoints, discriminated Beta capability profiles, provider-neutral resource dispatch, and generic callable adapters that retain every provider's modeled options. The SDK now owns the release-managed default model catalog, exposes explicit Beta and Experimental entrypoints, and machine-checks its curated relationship to Core exports.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.7.0

## 1.6.0

### Minor Changes

- Promote Artifact Service, Model Catalog, OpenTelemetry adapters, and the `zhivex-ai` CLI to Stable contracts. Add bounded artifact policies, immutable versioned catalog snapshots, a commit-pinned privacy-first GenAI telemetry contract with model/agent/tool/workflow spans and metrics, official OpenTelemetry SDK lifecycle coverage, strict CLI argument validation, and installed-package CLI/Postgres smoke evidence.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.6.0

## 1.5.0

### Minor Changes

- Promote SQLite/Postgres workflow state, workflow evaluation baselines and regression gates, and the focused Agent Control Plane contract to Stable. Add fail-closed real-database CI and installed-package certification, versioned workflow evaluation baseline/gate APIs with CLI support, and schema-validated durable single-consumer approval resume through `@zhivex-ai/agents/control-plane`.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.5.0

## 1.4.0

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

## 1.3.0

### Minor Changes

- Add native Z.ai support for GLM-5.3 and GLM-5.2 with model-aware thinking controls, streamed and non-streamed reasoning preservation, function-tool loops, JSON-object structured output, Retry-After-aware backoff, catalog and Gateway registration, CLI scaffolding, and opt-in live smoke coverage.

### Patch Changes

- Add first-class Muse Spark 1.2 support, align tool choice with the authenticated Meta contract, repair retry and Responses streaming behavior in the direct Meta Model API adapter, and add current Muse Glimmer 30B routes for Ollama and OpenRouter with catalog, documentation, and regression coverage.
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.3.0

## 1.2.0

### Minor Changes

- Bring the Ollama adapter up to date with the native REST contract: use object-shaped tool arguments and correlated tool results, surface mid-stream NDJSON errors, preserve thinking through streamed and non-streamed tool loops, expose shared reasoning controls, and add first-class authenticated Ollama Cloud access. Refresh the default Ollama catalog with current Gemma 4, Qwen 3.5, Qwen 3, GPT-OSS, and EmbeddingGemma entries.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.2.0

## 1.1.2

### Patch Changes

- Harden durable subagent recovery, file-store revision CAS, supervised approvals, ledger redaction, artifact integrity, authenticated redirects, provider diagnostics, remote-media policies, Formula tool names, local CLI exports, and release artifact trust boundaries.
- Updated dependencies [888bf99]
- Updated dependencies
  - @zhivex-ai/core@1.1.2

## 1.1.1

### Patch Changes

- 0b8ecd5: Add first-class support for the production `qwen3.8-max` contract, including standard Model Studio endpoints, hybrid reasoning, multimodal input, tools, structured output, catalog metadata, documentation, examples, and regression coverage while preserving the separate Token Plan preview behavior.
- Updated dependencies [0b8ecd5]
  - @zhivex-ai/core@1.1.1

## 1.1.0

### Minor Changes

- 4188b59: Graduate the declarative workflow runtime, replay and schema contracts, and the in-memory and file-backed workflow state services from Beta to Stable. SQL workflow state services, workflow evaluations, artifact helpers, and CLI workflows remain Beta.

### Patch Changes

- Updated dependencies [4188b59]
- Updated dependencies [4188b59]
  - @zhivex-ai/core@1.1.0

## 1.0.2

### Patch Changes

- 748944f: Harden credentialed endpoints, uploads, response and stream bounds, cancellation, provider resource identifiers, agent persistence and approvals, gateway routing, React chat rendering, local CLI output, and release provenance verification.
- Updated dependencies [748944f]
  - @zhivex-ai/core@1.0.2

## 1.0.1

### Patch Changes

- Add production-ready support for Gemini 3.6 Flash, Gemini 3.5 Flash-Lite, and the Token Plan-only Qwen 3.8 Max Preview, including model-specific request validation, catalog metadata, documentation, examples, and regression coverage.
- Updated dependencies
  - @zhivex-ai/core@1.0.1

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

### Patch Changes

- Updated dependencies [63f9930]
- Updated dependencies [1150a70]
  - @zhivex-ai/core@1.0.0
