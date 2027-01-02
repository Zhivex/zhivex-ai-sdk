# @zhivex-ai/qwen

## 0.24.0

### Minor Changes

- 38bd4af: Add the opt-in `unknownModelCapabilities: "conservative"` policy, per-model `modelCapabilities` declarations and the `warnOnUnknownModel` warning for language models. Azure OpenAI also accepts `capabilities` in each `deployments` entry, and Ollama maps shared reasoning for models declared with `reasoning: true`. The default behavior is unchanged.

### Patch Changes

- 6c409f6: Emit `finish` on Chat Completions streams only after the provider sends a finish reason. A stream cut short after an early `usage` chunk no longer produces an empty `finish` event, so `missingFinishMode: "error"` detects it.
- Updated dependencies [0f350c1]
- Updated dependencies [4540676]
- Updated dependencies [a5b9669]
- Updated dependencies [672ba9a]
- Updated dependencies [5cde66f]
- Updated dependencies [26e7257]
  - @zhivex-ai/core@1.45.0

## 0.23.1

### Patch Changes

- f784cf5: Enable lease-fenced reconciliation on SQLite and PostgreSQL agent stores, split session backends out of the runner facade, share journal replay helpers between text and live agents, declare MiniMax tier-c agent capabilities, route Qwen satellite modules through `core/provider`, and make Gateway the sole retry owner for routed model calls.
- fb72c67: Fix MCP OAuth PKCE on Node.js 18 and open WebSocket connections without custom headers, such as Gemini Live, through `ws` on Node.js 18 and 20. Multipart uploads for OpenAI, Azure OpenAI, and xAI transcription and for DeepSeek and Qwen files no longer require the global `File` constructor.
- def3a0d: Fix ID generation on Node.js 18, where global Web Crypto is unavailable. This restores Qwen Responses streaming and search metering, Qwen Cloud speech and transcription task IDs, Qwen Audio 4 Live event IDs, Gemini streaming and search metering, default MCP HTTP server session IDs, and A2A IDs.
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

## 0.23.0

### Minor Changes

- a061733: Support Qwen Audio 4 speech synthesis, recorded and streaming transcription, and full-duplex Live conversations on QwenCloud. Include all four model IDs in the SDK catalog. Finalize the WAV length fields when collecting Audio 4 speech.

### Patch Changes

- Updated dependencies [a8c28c2]
  - @zhivex-ai/core@1.43.1

## 0.22.0

### Minor Changes

- 4a83a54: Add Qwen Image 3.5 to the SDK catalog snapshot `2026-12-30` and Qwen adapter. Generate and edit images with up to ten references, preserve details across edits, request transparent PNGs or inline image bytes, and submit asynchronous URL jobs.

## 0.21.0

### Minor Changes

- 1d4a84f: Support Qwen4 35B via Chat and Responses, and Qwen Audio 3.1 Understanding with synchronous and incremental output on the international endpoint or a supported workspace.

### Patch Changes

- Updated dependencies [1d4a84f]
  - @zhivex-ai/core@1.41.4

## 0.20.1

### Patch Changes

- 7353226: Restrict native structured output to Chat Completions. Qwen Responses documents only text output and can return invalid JSON despite a strict json_schema request; reject native schemas with Responses-only features before fetching. Use prompted mode for locally validated structured output with hosted tools.

## 0.20.0

### Minor Changes

- bc50ed0: Support Qwen4-Max and its separate Token Plan preview contract: hybrid reasoning, multimodal Chat/Responses, native JSON Schema, parallel tools, and output limits. Preserve encrypted reasoning across generation, streaming, and stateless tool/multi-turn histories, and expose thinking summaries and explicit prompt caching with content breakpoints and cache usage.

### Patch Changes

- f5bec91: Fix Qwen4 automatic routing for native structured output combined with hosted tools or a Responses output limit. Select Responses for the complete request while retaining Chat preference for standalone schemas and rejecting incompatible Chat-only options.

## 0.19.0

### Minor Changes

- 938d483: Align provider contracts and the November catalog: FlashX vision/reasoning,
  explicit Gemini GenerateContent logging opt-out, typed DeepSeek Search/Fetch,
  opt-in Anthropic message threads, Meta native computer protocol, Qwen TTS 3.1
  and AudioGen routing, and verified current token/cache prices with promotion
  terms. No implicit training consent, automatic thread replay, or future rate
  activation is introduced.

### Patch Changes

- b4eac3d: Add Qwen Audio 3.1 Realtime Flash to the catalog and accept its documented realtime session options, including tools together with web search. Published audio realtime models also accept the documented `smart_turn_v2` turn type, and their `voiceprint_audio_list` events stay on the provider-data path. Stricter voiceprint URL and `search_options.enable_source` checks apply only to 3.1 Flash.
- e97ac3f: Expose capability-derived agent support tiers and the optional durableAgent flag. Add live-certification display metadata independently of the derived tier, and correct tool-less Qwen and Gemini realtime surfaces to Tier C. Qwen Omni 3.8 realtime remains Tier B pending live certification.
- Updated dependencies [938d483]
- Updated dependencies [e97ac3f]
  - @zhivex-ai/core@1.38.0

## 0.18.1

### Patch Changes

- e3f4af2: Accept PixVerse V6 text-to-video, image-to-video, keyframe, and reference-to-video models. Duration, resolution or size, and reference-image count are checked before the request. Known non-Singapore hosts are rejected. The default host is not rewritten.
- Updated dependencies [e3f4af2]
  - @zhivex-ai/core@1.37.0

## 0.18.0

### Minor Changes

- 8e377e4: Accept `provider/model` strings, an OpenAI-compatible provider factory, and optional AI SDK loop controls (`stopWhen`, `prepareStep`, `activeTools`, `Output`, JSON Schema tools, and shared `topP` / `seed` / `stopSequences`) without changing existing call defaults. `stopWhen` without `maxSteps` uses a 20-step safety ceiling instead of one step or an unbounded loop. OpenAI family checks reject shared `topP` on models that already reject `top_p`, and warn-and-omit shared `seed` / `stopSequences` in both API modes. `Output.object` reads the final step. MCP stdio process-exit errors keep their code and message prefix and append a stderr tail that is redacted before it is truncated.

### Patch Changes

- d17c142: Reject non-string voice values before a request. These providers accept string voice names only, and string voices and defaults are unchanged.
- Updated dependencies [8e377e4]
- Updated dependencies [7a8b754]
- Updated dependencies [f1ed0ce]
  - @zhivex-ai/core@1.36.0

## 0.17.2

### Patch Changes

- 387e15e: Gateway deployments authorize the registered region and endpoint. Credentialed provider fetches reject redirects and still load against published core 1.34.0. Gemini, DeepSeek, and Qwen file uploads reject bodies over 64 MiB before they are read. Qwen measures base64 uploads by decoded bytes. Meta streams cap tool-call state. The A2A server authenticates a JSON-RPC request before reading its body.
- Updated dependencies [e41524d]
- Updated dependencies [1a35b44]
- Updated dependencies [4b20b24]
- Updated dependencies [387e15e]
  - @zhivex-ai/core@1.35.0

## 0.17.1

### Patch Changes

- 06fe4f7: Add GPT Image 2.5 Flare and Sunburst qualities `xhigh` and `max`, and map their `16:9` and `9:16` aspect ratios to `1536x864` and `864x1536`. Validate Qwen Image 2.1 Pro and Turbo on the synchronous image path. Refresh the SDK catalog with Muse Wonder 1.0, Gemini Nano Banana 2.1, Gemini 3.8 TTS, the image and Azure GPT-6 entries, OpenRouter frontier routes, Gemini 3.7 and 3.5 deprecations, and the Sonnet 5.5 cache-read price.

## 0.17.0

### Minor Changes

- 21ac5a2: Add an experimental portable DecisionModel contract, OpenAI Decisions and Qwen
  System One adapters, and explicit gateway.decide routing with capability preflight,
  refusal preservation, deadlines and request-local cost reservations. Preserve the
  native Qwen decisionModel API and existing language-model routing.

### Patch Changes

- Updated dependencies [d0a4d08]
- Updated dependencies [21ac5a2]
  - @zhivex-ai/core@1.31.0

## 0.16.4

### Patch Changes

- Preserve hosted search sources supplied only in terminal Responses streaming
  snapshots. Deduplicate identical provider item snapshots while emitting final
  updates that add sources.
- Updated dependencies [24bfb1b]
  - @zhivex-ai/core@1.29.0

## 0.16.3

### Patch Changes

- Allow bounded Qwen Responses hosted search on documented model families, validate output limits, and report incomplete responses as length-limited. Preserve public URL citations across Responses streaming events and terminal snapshots without duplicate citations or replaying citation metadata as API input.
  
  Preserve Google Search grounding metadata, citation indices, queries and attribution in Gemini GenerateContent streaming through bounded, deduplicated provider-data snapshots. Document the distinct Interactions contract.
  
  Expose typed internal hosted-tool metering snapshots and per-route limit evidence. Preserve Qwen search counters, derive Gemini search units without emitting query text in public grounding snapshots, and reject unverified max_tool_calls limits. No prices or credit accounting are added.
- Updated dependencies
- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.27.0

## 0.16.2

### Patch Changes

- 4bc1b31: Reject invalid Qwen Responses function arguments with sanitized ProviderToolCallError diagnostics. Validate the complete streamed call batch and metadata before exposing executable calls, correlate parallel terminal items by output position, preserve validated terminal usage and cancellation, and classify malformed Responses/Chat SSE separately without retaining sensitive parser causes.

## 0.16.1

### Patch Changes

- cab08fd: Keep browser RTC connectors independent of server-only imports by isolating SDP exchange, and normalize Decision and ASR endpoint suffixes in linear time.

## 0.16.0

### Minor Changes

- Add typed Qwen Cloud decision, advanced text embedding, audio inference, file transcription, image translation and world session APIs. Extend Qwen model-specific media/realtime handling and the SDK discovery catalog, preserve translation stream deltas, and derive realtime endpoints from the configured host. Core authenticated WebSockets support optional bounded binary frames for speech protocols while preserving JSON consumers.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.25.0

## 0.15.3

### Patch Changes

- Updated dependencies [be12ce8]
- Updated dependencies [29ae47c]
- Updated dependencies [29ae47c]
- Updated dependencies [9e5715a]
- Updated dependencies [29ae47c]
  - @zhivex-ai/core@1.24.0

## 0.15.3-next.0

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.24.0-next.0

## 0.15.2

### Patch Changes

- Update the Token Plan endpoint to the current QwenCloud domain while retaining explicit legacy Singapore endpoint compatibility. Allow qwen3.8-max and qwen3.8-flash on Token Plan in generation and streaming, preserve preview endpoint validation, and update examples to recommend the final Max model instead of the retired preview. Plan availability remains provider-controlled and separate from offline contract coverage.

## 0.15.1

### Patch Changes

- Updated dependencies [f35fafe]
- Updated dependencies [4f51d78]
- Updated dependencies [e705a21]
  - @zhivex-ai/core@1.23.0

## 0.15.1-next.0

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.23.0-next.0

## 0.15.0

### Minor Changes

- Add a model-specific Qwen 3.8 LiveTranslate realtime contract with automatic translation, language and audio validation, glossary and explicit cloning-option forwarding, source transcript deltas, preserved provider events, acknowledged setup and graceful close. Add the model to the SDK-owned catalog. Cloning availability and voice enrollment remain subject to the documented upstream limitations.
  
  Expose native Qwen voice enrollment, listing and deletion with explicit target selection, bounded responses and no automatic mutation retries. Add a reproducible audio comparison and optional create/use/delete audit; the exact LiveTranslate 3.8 enrollment target and create/use/delete lifecycle are verified live in Singapore.

## 0.14.4

### Patch Changes

- 35e2bb4: Preserve complete Chat tool calls when named tool selection ends with `stop`. Validate the entire buffered batch before emission, reject incomplete or invalid calls and late explicit provider errors, and retain reported usage on typed failures. Require Core 1.22.0 for failure usage accounting.

## 0.14.3

### Patch Changes

- Share the authenticated Node/Bun WebSocket transport through core. Vertex Live now connects with OAuth headers without a custom factory; Qwen reuses the same implementation. Keep browser transport selection separate, disable redirects, and handle handshake cancellation/timeout errors without unhandled socket events.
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

## 0.14.2

### Patch Changes

- Reject failed Qwen Responses payloads and SSE error/response.failed events with the bounded QWEN_RESPONSE_FAILED diagnostic instead of resolving collect() with an empty error finish. Preserve error events and collect() rejection without exposing provider payloads. Verified with a real invalid-image response delivered over HTTP 200.

## 0.14.1

### Patch Changes

- Normalize inline base64 image inputs with their MIME type for Qwen, OpenAI, xAI, Azure OpenAI, Meta, and OpenRouter across Chat/Responses generation and streaming. Preserve HTTP(S) and existing base64 image data URLs without mutating history. Use native base64 source blocks for Anthropic. Share the adapter serializer through Core's provider entrypoint, with explicit validation and a required MIME type for bare base64.
  
  Observe streamText's internal final-result rejection for consumers that only iterate eventStream or textStream, while preserving the error event and collect() rejection. Add isolated Node regressions for HTTP, network, mid-stream, cancellation, and provider error events.
- Updated dependencies
  - @zhivex-ai/core@1.20.0

## 0.14.0

### Minor Changes

- Add explicit QwenCloud profiles for DeepSeek V4/V4.1, GLM 5.2/5.3, Kimi K3,
  and MiniMax M2.5, with model-specific reasoning, protocol routing, vision,
  JSON output, hosted-tool validation, and preserved reasoning in tool loops.
  Expand the SDK catalog with the exact hosted model IDs without assuming
  upstream vendor pricing or region availability.

## 0.13.0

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

## 0.12.0

### Minor Changes

- Support Qwen3.8-Omni-Flash HTTP with multimodal Chat and Responses inputs, hybrid reasoning, text-only output guardrails, and model-specific hosted-tool validation. Add the model and published pricing to the SDK catalog.

## 0.11.5

### Patch Changes

- Update provider dependencies and Zod to current stable releases. MCP output schemas now enforce uniqueItems, property-count and contains constraints through Zod 4.6.3. Bedrock requires Node.js 20 or newer; Vertex requires Node.js 22 or newer to match their upstream SDKs. Other packages retain their runtime requirements.
- Updated dependencies
  - @zhivex-ai/core@1.16.1

## 0.11.4

### Patch Changes

- Preserve approval policies, tool choice and lifecycle hooks in object generation. Treat provider stream error events as terminal failures before executing buffered tools.

  Expose withResponseRetry in Core and SDK and use it for OpenAI, Anthropic, Gemini and Qwen language generation/stream startup. Honor Retry-After and share timeout signals with retry waits. Cancel DeepSeek backoff on timeout. Preserve exact Uint8Array and Buffer view boundaries when uploading files through Meta and xAI.

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.13.0

## 0.11.3

### Patch Changes

- 744dec7: Add an optional model tool-history capability and an opt-in discriminated JSON tool-result format. OpenAI and Qwen Chat/Responses, and DeepSeek Chat, preserve all tool results and can explicitly serialize success/error envelopes for gateway continuation. Existing direct SDK calls retain raw result serialization. Gateway routing honors adapter-declared support, enables cross-provider fallback without replaying resolved tools, and rejects explicit private-thinking replay for the portable DeepSeek/Qwen subset. Their default portable replay runs without thinking.
- 744dec7: Preserve Chat Completions token usage delivered in a terminal usage-only SSE chunk, including Qwen 3.8 Max and Flash. Emit the final finish event after consuming usage instead of dropping it after finish_reason.
- Updated dependencies [744dec7]
  - @zhivex-ai/core@1.12.0

## 0.11.2

### Patch Changes

- Refresh the release-managed model catalog for September 2026, including Astra, Claude 5.1, Gemini 3.8, Muse Spark 1.3, Lyria 3.5, and Qwen. Preserve the frozen core compatibility snapshot and historical retired Kimi entries while removing retired-model recommendations.

  Route OpenAI/Azure Astra through Responses by default and validate its request controls. Add explicit Azure Responses mode for opaque deployment names and normalize Responses reasoning and named tool choice. Validate Gemini 3.8 sampling/prefill/reasoning, recognize Qwen Max/Flash snapshots and Ollama Qwen 3.8, and reject forced tool choices for Claude 5.1. Add typed Claude progress-display and thinking-binding controls with automatic beta headers.

  Catalog additions and offline regression coverage do not imply authenticated model availability or complete parity with every new upstream protocol.

## 0.11.1

### Patch Changes

- 2efba2f: Add first-class support and catalog coverage for Gemini 3.7 Flash, Gemini 3.5 Transcribe and Transcribe Live, Gemini Omni 1.1 Flash, Grok 4.6, and DeepSeek V4 Flash Vision Exp with Files API. Enforce current model-specific reasoning and realtime contracts, and restore the configured Qwen realtime frame-size limit on Bun 1.4.

## 0.11.0

### Minor Changes

- Add first-class Qwen 3.8 Flash support with hybrid reasoning, multimodal image and video input, native JSON Schema output, production endpoint validation, catalog pricing, and model-aware authenticated tool-loop certification. Normalize missing, whitespace-only, and numeric placeholder tool-call IDs before deduplication across Chat, Responses, streaming, and realtime flows while continuing to reject duplicate stable provider IDs, and preserve the original Responses correlation ID across `previous_response_id` tool-loop continuations.

## 0.10.3

### Patch Changes

- ca6dfe6: Generate non-empty, conversation-durable fallback IDs when Qwen omits tool-call IDs across Chat, Responses, and realtime streams. Preserve later valid IDs, and reject duplicate provider IDs before they enter tool execution or durable agent state.

## 0.10.2

### Patch Changes

- Harden the shared runtime and make its architectural boundaries explicit. File-backed generation caches now use private atomic hashed storage with bounded reads, safe cache-key canonicalization, and explicit authentication scopes; abort composition preserves reasons and supports cleanup; and circuit breakers cover streamed failures with per-model half-open probes.

  Add focused Core entrypoints, discriminated Beta capability profiles, provider-neutral resource dispatch, and generic callable adapters that retain every provider's modeled options. The SDK now owns the release-managed default model catalog, exposes explicit Beta and Experimental entrypoints, and machine-checks its curated relationship to Core exports.

- Updated dependencies
  - @zhivex-ai/core@1.7.0

## 0.10.1

### Patch Changes

- fc64a26: Promote the shared realtime and live-agent contract to Stable. Harden session
  lifecycle, browser transport and frame encoding, tool-call deduplication,
  post-tool continuation, cancellation, durable idempotency, memory context, and
  fail-closed approvals. Correct provider capability claims and Google/Qwen Live
  protocol handling, and add deterministic installed-package plus live
  Gemini/Qwen/OpenAI certification gates.
- Updated dependencies [fc64a26]
  - @zhivex-ai/core@1.4.0

## 0.10.0

### Minor Changes

- 0b8ecd5: Add first-class support for the production `qwen3.8-max` contract, including standard Model Studio endpoints, hybrid reasoning, multimodal input, tools, structured output, catalog metadata, documentation, examples, and regression coverage while preserving the separate Token Plan preview behavior.

### Patch Changes

- Updated dependencies [0b8ecd5]
  - @zhivex-ai/core@1.1.1

## 0.9.2

### Patch Changes

- Fix bodyless HTTP tool responses in Node, honor Qwen realtime frame limits, and refresh GPT-5.6 Terra and Luna pricing.
- Updated dependencies
  - @zhivex-ai/core@1.0.3

## 0.9.1

### Patch Changes

- 748944f: Harden credentialed endpoints, uploads, response and stream bounds, cancellation, provider resource identifiers, agent persistence and approvals, gateway routing, React chat rendering, local CLI output, and release provenance verification.
- Updated dependencies [748944f]
  - @zhivex-ai/core@1.0.2

## 0.9.0

### Minor Changes

- Add production-ready support for Gemini 3.6 Flash, Gemini 3.5 Flash-Lite, and the Token Plan-only Qwen 3.8 Max Preview, including model-specific request validation, catalog metadata, documentation, examples, and regression coverage.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.0.1

## 0.8.3

### Patch Changes

- Updated dependencies [63f9930]
- Updated dependencies [1150a70]
  - @zhivex-ai/core@1.0.0
