# @zhivex-ai/openai

## 0.22.0

### Minor Changes

- 0529abf: Run Azure OpenAI Responses on the shared `@zhivex-ai/openai/transport` engine. Streams now continue with `previous_response_id`, `store: false` replays earlier output, and assistant history includes a `responses_output` part. Rebuilt function calls are top-level items. `generate` rejects tool calls from incomplete or failed responses and reports malformed calls as `ProviderToolCallError`. Refusals, `topP`, `reasoning.includeThoughts`, and `providerOptions.text`, `tool_choice` and `headers` are honored. Shell and apply patch calls carry tool metadata and follow the documented wire format. Audio input now fails explicitly. Chat Completions is unchanged.
  
  Add `encodeResponsesInput` and the opt-in `assistantTextFormat`, `normalizeShellOutput` and `stream.endAtTerminalEvent` options to `@zhivex-ai/openai/transport`.
- 82479ce: Add the Beta `@zhivex-ai/openai/transport` entrypoint. `createResponsesModel` and `createOpenAIChatCompletionsModel` let other adapters reuse the Responses and Chat Completions wire mapping with their own authentication, endpoint, retries and capabilities. `createOpenAI` now runs on the same engine with unchanged behavior.

### Patch Changes

- Updated dependencies [0f350c1]
- Updated dependencies [4540676]
- Updated dependencies [a5b9669]
- Updated dependencies [672ba9a]
- Updated dependencies [5cde66f]
- Updated dependencies [26e7257]
  - @zhivex-ai/core@1.45.0

## 0.21.1

### Patch Changes

- fb72c67: Fix MCP OAuth PKCE on Node.js 18 and open WebSocket connections without custom headers, such as Gemini Live, through `ws` on Node.js 18 and 20. Multipart uploads for OpenAI, Azure OpenAI, and xAI transcription and for DeepSeek and Qwen files no longer require the global `File` constructor.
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

## 0.21.0

### Minor Changes

- 766380e: Support `gpt-live-1.2` in the SDK catalog, Live WebSocket sessions and experimental WebRTC helpers. Configure reply timing with `providerOptions.speech_eagerness` and opt into browser video negotiation with `negotiateVideo`. Existing audio-only defaults are unchanged.

## 0.20.0

### Minor Changes

- c331ca4: Support GPT-6.3 Astra through OpenAI Responses and explicit Chat Completions. Map Responses audio input and hosted video references, validate persistent reasoning settings, and reject Pro and Ultrafast. Include the model's context limits, Standard text prices and long-context pricing in the SDK catalog.

### Patch Changes

- Updated dependencies [87d599e]
  - @zhivex-ai/core@1.41.3

## 0.19.1

### Patch Changes

- d54195c: Add GPT-Live-1.1 and Gemini 4 Live model IDs. Support Gemini 4 Live background thinking and the separate audio-only Live Translate session contract.
- Updated dependencies [c070a79]
  - @zhivex-ai/core@1.41.2

## 0.19.0

### Minor Changes

- 6d2bcb6: Add first-class support for OpenAI GPT-6.2 Astra and Sol. Both use Responses by default and support explicit Chat Completions for requests without tools. The SDK catalog includes their context limits, Standard token rates, and long-context pricing.

## 0.18.2

### Patch Changes

- 5abec43: Add GPT-6-Cyber and GPT Image 2.6 Flare and Sunburst, including Responses and Chat routing, Daybreak access validation, and Image API generation and edit contracts.

## 0.18.1

### Patch Changes

- e97ac3f: Expose capability-derived agent support tiers and the optional durableAgent flag. Add live-certification display metadata independently of the derived tier, and correct tool-less Qwen and Gemini realtime surfaces to Tier C. Qwen Omni 3.8 realtime remains Tier B pending live certification.
- Updated dependencies [938d483]
- Updated dependencies [e97ac3f]
  - @zhivex-ai/core@1.38.0

## 0.18.0

### Minor Changes

- e3f4af2: Recognize `gpt-6.1-terra` as a text and image model with reasoning efforts `none`, `low`, `medium` (provider default), `high`, `xhigh`, and `max`. Tool calling requires the Responses API. Sampling controls require effort `none`. Audio input stays unsupported, and `video/*` file parts are rejected before the request.
- e3f4af2: Add `decisionModel` for the GA Decisions API. It accepts JSON, image URLs, question images, message history, prompt-cache options, safety identifiers, and score descriptions, and reads cache usage. `experimentalDecisionModel` remains a deprecated alias of the same factory, and the default model id stays `gpt-6-luna`. Optional GA fields are sent only when the caller sets them.

### Patch Changes

- Updated dependencies [e3f4af2]
  - @zhivex-ai/core@1.37.0

## 0.17.0

### Minor Changes

- 8e377e4: Accept `provider/model` strings, an OpenAI-compatible provider factory, and optional AI SDK loop controls (`stopWhen`, `prepareStep`, `activeTools`, `Output`, JSON Schema tools, and shared `topP` / `seed` / `stopSequences`) without changing existing call defaults. `stopWhen` without `maxSteps` uses a 20-step safety ceiling instead of one step or an unbounded loop. OpenAI family checks reject shared `topP` on models that already reject `top_p`, and warn-and-omit shared `seed` / `stopSequences` in both API modes. `Output.object` reads the final step. MCP stdio process-exit errors keep their code and message prefix and append a stderr tail that is redacted before it is truncated.

### Patch Changes

- 7a8b754: Keep a cache-write lifetime split only when every write in a React or budget merge is consistent, so merged usage stays on the catalog write rate. `estimateTokenCost` clamps cache tokens that exceed input with or without a lifetime split, and prices the split only when it matches the clamped write count. Chat Completions ignore `prompt_cache_options.ttl` `"12h"` and warn once.
- f1ed0ce: Accept OpenAI prompt-cache TTL `"12h"` on Responses `prompt_cache_options` and explicit breakpoints, map `cache_write_tokens_details` into `usage.cacheWriteTokensDetails`, and price 12-hour writes at 2.5× the uncached input rate when that split is present. 30-minute writes and usage without a split keep the catalog cache-write rate. React chat state, realtime frames, AG-UI usage, trace-viewer steps, and agent span attributes keep the 30-minute and 12-hour counts. Anthropic Messages and Claude on Vertex accept an optional `userProfileId` and send it as the `anthropic-user-profile-id` header. These paths (OpenAI 12-hour prompt-cache TTL and the Anthropic `userProfileId` header) are covered by unit tests only; they were not exercised in the live certification of this release.
- d17c142: Accept OpenAI custom voices as `{ id: string }` on speech, Realtime, and GPT-Live. Named voices such as `"alloy"` and `"marin"` stay strings, those defaults are unchanged, and a custom voice object is sent unchanged. Shared `voice` remains a string. When a Realtime or GPT-Live session is opened with a custom voice, the returned session keeps that object on `config.voice`, and `update()` accepts the same object.
- Updated dependencies [8e377e4]
- Updated dependencies [7a8b754]
- Updated dependencies [f1ed0ce]
  - @zhivex-ai/core@1.36.0

## 0.16.3

### Patch Changes

- cb38034: Close sandbox escapes and resource leaks. Workspace reads refuse symlink escapes, snapshot run ids cannot be `.` or `..`, command process groups are killed on return, and the allowlist proxy enforces connection and byte quotas. Sweep deletes only containers with a matching owner and fingerprint. Expired leases drop snapshots, docker-commit images stay referenced until deletion succeeds, and CPU and PID limits are part of the environment fingerprint. OpenAI and Azure apply-patch containment now uses realpath.
- 387e15e: Gateway deployments authorize the registered region and endpoint. Credentialed provider fetches reject redirects and still load against published core 1.34.0. Gemini, DeepSeek, and Qwen file uploads reject bodies over 64 MiB before they are read. Qwen measures base64 uploads by decoded bytes. Meta streams cap tool-call state. The A2A server authenticates a JSON-RPC request before reading its body.
- Updated dependencies [e41524d]
- Updated dependencies [1a35b44]
- Updated dependencies [4b20b24]
- Updated dependencies [387e15e]
  - @zhivex-ai/core@1.35.0

## 0.16.2

### Patch Changes

- d3f6e4c: Type `service_tier` on OpenAI language model options, including `ultrafast`, and keep forwarding it with other provider options.
- Updated dependencies [d3f6e4c]
- Updated dependencies [d3f6e4c]
- Updated dependencies [0e7c9f6]
  - @zhivex-ai/core@1.34.0

## 0.16.1

### Patch Changes

- 0979b26: Recognize `gpt-6.1-sol` as a vision and tool model that rejects `none` and `minimal` reasoning and requires the Responses API for tools. Treat `grok-4.7` as always-reasoning with `low`, `medium`, `high`, and `xhigh`. Accept Kimi K3 `reasoning_effort` values `low`, `high`, and `max`, and remove retired Kimi ids from the SDK catalog.
- 06fe4f7: Add GPT Image 2.5 Flare and Sunburst qualities `xhigh` and `max`, and map their `16:9` and `9:16` aspect ratios to `1536x864` and `864x1536`. Validate Qwen Image 2.1 Pro and Turbo on the synchronous image path. Refresh the SDK catalog with Muse Wonder 1.0, Gemini Nano Banana 2.1, Gemini 3.8 TTS, the image and Azure GPT-6 entries, OpenRouter frontier routes, Gemini 3.7 and 3.5 deprecations, and the Sonnet 5.5 cache-read price.

## 0.16.0

### Minor Changes

- 69bd0d9: Add experimental browser and trusted-server WebRTC entrypoints for GPT-Live-1, including server-side SDP exchange and sideband attachment for application-owned backend delegation. Keep credentials on the server and use caller-provided audio streams without requesting device access.
  
  Support explicit session closure with validated final usage acknowledgements, bounded connection deadlines, and cleanup of SDK-owned audio track clones. Applications remain responsible for authentication, creation quotas, session ownership, and orphan-session watchdogs. These entrypoints remain experimental and are not exported from the stable provider or SDK roots.

## 0.15.0

### Minor Changes

- 21ac5a2: Add an experimental portable DecisionModel contract, OpenAI Decisions and Qwen
  System One adapters, and explicit gateway.decide routing with capability preflight,
  refusal preservation, deadlines and request-local cost reservations. Preserve the
  native Qwen decisionModel API and existing language-model routing.

### Patch Changes

- Updated dependencies [d0a4d08]
- Updated dependencies [21ac5a2]
  - @zhivex-ai/core@1.31.0

## 0.14.2

### Patch Changes

- 3978b47: Fail closed on interrupted computer execution, bind immutable approvals and native OpenAI safety acknowledgements to correlated calls, and verify portable text-only completion. Add bounded cancellable callbacks and document application-owned execution and provider limits.
- Updated dependencies [3978b47]
  - @zhivex-ai/core@1.30.2

## 0.14.1

### Patch Changes

- fbbd7a1: Bound OpenAI PTC continuations by cumulative output tokens and actual provider request limits. Disable automatic PTC request retries and preserve confirmed versus uncertain consumption in sanitized errors and durable agent accounting. Count internal requests against Gateway limits, fail closed before extra requests under per-step token/admission/spend reservations, and clean up failed PTC streams before returning an iterator. Unsafe durable PTC failures cannot automatically resume.
  
  Preserve dispatched-request receipts when failure races durable cancellation and when cancellation is finalized, settling complete shared-budget receipts and retaining uncertain allocations. Use the worker's confirmed checkpoint for cancellation-only CAS retries; competing checkpoints remain authoritative and the unsaved receipt is returned as an explicit provider error, including to stream event consumers.
  
  Retain validated confirmedUsage, usageComplete and providerRequestCount in Gateway attempt callbacks when a stream fails after opening. Keep complete terminal usage precedence and uncertain lower-bound receipts without retrying or falling back after output.
- Updated dependencies [6ec00f8]
- Updated dependencies [0ea5598]
- Updated dependencies [6f95dac]
- Updated dependencies [fbbd7a1]
- Updated dependencies [b1645cf]
  - @zhivex-ai/core@1.30.0

## 0.14.0

### Minor Changes

- Centralize OpenAI family request policy and use conservative capability defaults for unknown language model IDs. Add explicit legacy migration and per-model capability declarations, and reject undeclared advanced requests before sending them to OpenAI or OpenRouter.
  
  Preserve JSON-object versus native JSON-schema controls and declared raw formats. xAI and Vertex supply host-owned capability declarations to their OpenAI transport delegates.

## 0.13.7

### Patch Changes

- Expose the shared Chat Completions stream assembler and reuse it in OpenAI and Azure OpenAI. Preserve forced tool calls that complete with a provider `stop` reason, normalizing the SDK finish reason to `tool-calls`. Assemble fragmented parallel tool calls by index, retain trailing usage, reject incomplete or malformed tool streams, and cancel the response body when consumption ends. Consolidate Azure language and embedding implementations and clean up timeout resources when streaming requests fail.
- Updated dependencies
- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.27.0

## 0.13.6

### Patch Changes

- Updated dependencies [be12ce8]
- Updated dependencies [29ae47c]
- Updated dependencies [29ae47c]
- Updated dependencies [9e5715a]
- Updated dependencies [29ae47c]
  - @zhivex-ai/core@1.24.0

## 0.13.6-next.0

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.24.0-next.0

## 0.13.5

### Patch Changes

- e3f1444: Preserve Responses function results named apply_patch, shell, or computer. Select native output protocols from explicit call/result metadata rather than tool names, reject conflicting metadata, and retain receipt payloads across persisted and stateless continuations.
  
  Remove the obsolete Vertex Responses tool-name workaround so canonical call/result names remain consistent.
- Updated dependencies [f35fafe]
- Updated dependencies [4f51d78]
- Updated dependencies [e705a21]
  - @zhivex-ai/core@1.23.0

## 0.13.5-next.1

### Patch Changes

- Preserve Responses function results named apply_patch, shell, or computer. Select native output protocols from explicit call/result metadata rather than tool names, reject conflicting metadata, and retain receipt payloads across persisted and stateless continuations.
  
  Remove the obsolete Vertex Responses tool-name workaround so canonical call/result names remain consistent.

## 0.13.5-next.0

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.23.0-next.0

## 0.13.4

### Patch Changes

- Support GPT-6 Sol and Luna with automatic Responses routing, current capabilities, and Chat Completions/sampling validation. Support Claude Opus 5.5 always-on thinking, automatic tool selection, thinking display and binding controls, and the computer toolset migration. Add all three models and their direct-provider pricing to the SDK catalog.

## 0.13.3

### Patch Changes

- 62539ac: Preserve validated terminal usage on rejected Responses tool calls without emitting unsafe calls.
- Updated dependencies [62539ac]
  - @zhivex-ai/core@1.22.0

## 0.13.2

### Patch Changes

- Normalize inline base64 image inputs with their MIME type for Qwen, OpenAI, xAI, Azure OpenAI, Meta, and OpenRouter across Chat/Responses generation and streaming. Preserve HTTP(S) and existing base64 image data URLs without mutating history. Use native base64 source blocks for Anthropic. Share the adapter serializer through Core's provider entrypoint, with explicit validation and a required MIME type for bare base64.
  
  Observe streamText's internal final-result rejection for consumers that only iterate eventStream or textStream, while preserving the error event and collect() rejection. Add isolated Node regressions for HTTP, network, mid-stream, cancellation, and provider error events.
- Updated dependencies
  - @zhivex-ai/core@1.20.0

## 0.13.1

### Patch Changes

- Add focused Core agent, generation, provider-helper, and catalog entrypoints. Migrate the Agents root, SDK runtime/catalog, and provider helper imports away from the complete Core aggregation while preserving existing public exports. Qwen also uses the focused provider helpers while retaining its multimodal and realtime behavior.
  
  Separate agent, workflow, and artifact persistence backends and the file generation cache into internal modules without changing schemas, key formats, leases, approvals, or backend behavior. Keep the legacy Core catalog frozen and compatible.
  
  Modularize agent execution helpers and shared type domains behind compatible facades, preserving public signatures and run-view streaming.
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.19.0

## 0.13.0

### Minor Changes

- Align September provider releases: enable DeepSeek V4.1 Flash vision and legacy aliases, remove stale fixed DeepSeek prices, add Gemini 3.8 Live catalog entries and background-thinking protocol handling, preserve signed Anthropic compaction and billed iterations, and expose native Beta managed-agent resources for OpenAI and Anthropic. Keep managed provider state separate from the local agent runtime and document certification boundaries. Accept empty HTTP 202 acknowledgements for native OpenAI agent events and allow Anthropic compaction of completed assistant turns.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.18.0

## 0.12.1

### Patch Changes

- Update provider dependencies and Zod to current stable releases. MCP output schemas now enforce uniqueItems, property-count and contains constraints through Zod 4.6.3. Bedrock requires Node.js 20 or newer; Vertex requires Node.js 22 or newer to match their upstream SDKs. Other packages retain their runtime requirements.
- Updated dependencies
  - @zhivex-ai/core@1.16.1

## 0.12.0

### Minor Changes

- 0679e5c: Add GPT-Live-1 server WebSocket sessions with continuous audio, timestamped transcripts, client delegation, context appends, input muting and acknowledged close with final usage. Add the provider-neutral runRealtimeDelegations bridge for application-owned agents, with bounded context, serialized backend tasks, duplicate detection and cancellation. Keep full-duplex sessions separate from the turn-based streamLiveAgent lifecycle. Add the model to the SDK catalog without inventing token pricing for duration-billed voice. Responses-managed delegation, browser WebRTC and SIP are not implemented by this adapter.

### Patch Changes

- Updated dependencies [0679e5c]
  - @zhivex-ai/core@1.16.0

## 0.11.2

### Patch Changes

- Fix persisted agent compaction counting model usage twice and use current response usage for per-step budget preflight, with or without a run store. Preserve correlated tool-call, approval, and result groups across compaction boundaries, including parallel calls. Serialize synthetic assistant text as output_text in OpenAI Responses while retaining its role and native output metadata.
- Preserve approval policies, tool choice and lifecycle hooks in object generation. Treat provider stream error events as terminal failures before executing buffered tools.

  Expose withResponseRetry in Core and SDK and use it for OpenAI, Anthropic, Gemini and Qwen language generation/stream startup. Honor Retry-After and share timeout signals with retry waits. Cancel DeepSeek backoff on timeout. Preserve exact Uint8Array and Buffer view boundaries when uploading files through Meta and xAI.

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.13.0

## 0.11.1

### Patch Changes

- 744dec7: Add an optional model tool-history capability and an opt-in discriminated JSON tool-result format. OpenAI and Qwen Chat/Responses, and DeepSeek Chat, preserve all tool results and can explicitly serialize success/error envelopes for gateway continuation. Existing direct SDK calls retain raw result serialization. Gateway routing honors adapter-declared support, enables cross-provider fallback without replaying resolved tools, and rejects explicit private-thinking replay for the portable DeepSeek/Qwen subset. Their default portable replay runs without thinking.
- Updated dependencies [744dec7]
  - @zhivex-ai/core@1.12.0

## 0.11.0

### Minor Changes

- Refresh the release-managed model catalog for September 2026, including Astra, Claude 5.1, Gemini 3.8, Muse Spark 1.3, Lyria 3.5, and Qwen. Preserve the frozen core compatibility snapshot and historical retired Kimi entries while removing retired-model recommendations.

  Route OpenAI/Azure Astra through Responses by default and validate its request controls. Add explicit Azure Responses mode for opaque deployment names and normalize Responses reasoning and named tool choice. Validate Gemini 3.8 sampling/prefill/reasoning, recognize Qwen Max/Flash snapshots and Ollama Qwen 3.8, and reject forced tool choices for Claude 5.1. Add typed Claude progress-display and thinking-binding controls with automatic beta headers.

  Catalog additions and offline regression coverage do not imply authenticated model availability or complete parity with every new upstream protocol.

## 0.10.0

### Minor Changes

- 8faf5c9: Add sanitized provider tool-call diagnostics, durable Agent error metadata, and fail-closed OpenAI Responses tool-call assembly that waits for terminal completion before local policy or execution.

### Patch Changes

- Updated dependencies [8faf5c9]
  - @zhivex-ai/core@1.10.0

## 0.9.6

### Patch Changes

- Harden the shared runtime and make its architectural boundaries explicit. File-backed generation caches now use private atomic hashed storage with bounded reads, safe cache-key canonicalization, and explicit authentication scopes; abort composition preserves reasons and supports cleanup; and circuit breakers cover streamed failures with per-model half-open probes.

  Add focused Core entrypoints, discriminated Beta capability profiles, provider-neutral resource dispatch, and generic callable adapters that retain every provider's modeled options. The SDK now owns the release-managed default model catalog, exposes explicit Beta and Experimental entrypoints, and machine-checks its curated relationship to Core exports.

- Updated dependencies
  - @zhivex-ai/core@1.7.0

## 0.9.5

### Patch Changes

- Assemble fragmented Chat Completions tool calls by stream index, preserve their provider call IDs, and emit one terminal event with late usage metadata.

## 0.9.4

### Patch Changes

- 748944f: Harden credentialed endpoints, uploads, response and stream bounds, cancellation, provider resource identifiers, agent persistence and approvals, gateway routing, React chat rendering, local CLI output, and release provenance verification.
- Updated dependencies [748944f]
  - @zhivex-ai/core@1.0.2

## 0.9.3

### Patch Changes

- Updated dependencies [63f9930]
- Updated dependencies [1150a70]
  - @zhivex-ai/core@1.0.0
