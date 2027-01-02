# @zhivex-ai/gemini

## 0.19.0

### Minor Changes

- 6c409f6: Report blocked GenerateContent responses as `finishReason: "content-filter"`. Gemini now recognizes `promptFeedback.blockReason` and filtering reasons such as `SAFETY` and `RECITATION`, and a blocked prompt ends a stream with a `finish` event, so `missingFinishMode: "error"` no longer treats it as truncated. Grounded generation on Gemini and Vertex uses the same mapping. The Beta `@zhivex-ai/gemini/transport` entrypoint exports `normalizeGenerateContentFinish()`.
- c79af7c: Add the Beta `@zhivex-ai/gemini/transport` and `@zhivex-ai/gemini/profiles` entrypoints, which share the GenerateContent protocol and model facts between Gemini and Vertex. `@zhivex-ai/gemini/neon` and the root `usesGeminiThinkingLevel` and `geminiImageGenerationConfig` exports are deprecated aliases. Existing requests and responses are unchanged.
- a607ecd: Stop returning `thought: true` parts as ordinary text or media. `reasoning.includeThoughts: true` now requests thought summaries from `generateContent`, which arrive as `provider-data` of type `reasoning_summary` and are omitted when history is replayed. Unrequested thoughts and intermediate thought images are dropped, and Vertex Live reports thoughts as `realtime-provider-data`.
- 38bd4af: Add the opt-in `unknownModelCapabilities: "conservative"` policy, per-model `modelCapabilities` declarations and the `warnOnUnknownModel` warning for language models. Azure OpenAI also accepts `capabilities` in each `deployments` entry, and Ollama maps shared reasoning for models declared with `reasoning: true`. The default behavior is unchanged.

### Patch Changes

- 5d76e17: Report `finishReason: "tool-calls"` when a normally finished response contains tool calls. `providerFinishReason` keeps the original provider value.
- Updated dependencies [0f350c1]
- Updated dependencies [4540676]
- Updated dependencies [a5b9669]
- Updated dependencies [672ba9a]
- Updated dependencies [5cde66f]
- Updated dependencies [26e7257]
  - @zhivex-ai/core@1.45.0

## 0.18.1

### Patch Changes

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

## 0.18.0

### Minor Changes

- 38eb54f: Add Gemini Helium (`gemini-helium`) to Gemini and Vertex with five reasoning levels, automatic continuation for long responses, and catalog pricing and limits. Vertex supports Helium in `global` and `us`.

## 0.17.0

### Minor Changes

- 1d4a84f: Support Live 1, server-side Duplex WebSockets, Transcribe 1 and live captions, Decision 2, Nano Banana 3 and Lyria 4. Report PCM sample rates, map MP3 output and validate image settings before dispatch.

### Patch Changes

- Updated dependencies [1d4a84f]
  - @zhivex-ai/core@1.41.4

## 0.16.1

### Patch Changes

- d54195c: Add GPT-Live-1.1 and Gemini 4 Live model IDs. Support Gemini 4 Live background thinking and the separate audio-only Live Translate session contract.
- Updated dependencies [c070a79]
  - @zhivex-ai/core@1.41.2

## 0.16.0

### Minor Changes

- 8367b5d: Support Gemini 4 Neon on Gemini and Vertex with four thinking levels, model-specific validation, and catalog pricing and limits. Follow long-decode continuations across GenerateContent and foreground Interactions, and expose Interaction checkpoints for explicit resumption.

### Patch Changes

- Updated dependencies [8367b5d]
  - @zhivex-ai/core@1.41.0

## 0.15.1

### Patch Changes

- Add Gemini 4 Hydrogen with low, medium, high, and xhigh reasoning on Gemini and Vertex, model-specific request validation, implicit-only caching, and Vertex global/us/eu location checks. Add catalog context/output limits and current Standard pricing with host-specific evidence and non-global Vertex pricing notes.
- Updated dependencies [8f98ad7]
  - @zhivex-ai/core@1.39.1

## 0.15.0

### Minor Changes

- Add native Gemini Decisions through `createGemini().decisionModel()`, defaulting to `gemini-decision-1`. Support predicates, choices and rubric scores over text, image, audio, video and PDF evidence, inline base64 or HTTPS/Files API URIs, media resolution, predicate criteria, confidence and per-modality token usage.
  
  Extend portable decision contracts and capability-gated validation for multimodal inputs. Preserve the existing input limits and accepted formats of other providers. Let the gateway snapshot large requests within the tightest selected destination budget before any network attempt. Add the model to the SDK catalog, tests and usage documentation.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.39.0

## 0.14.2

### Patch Changes

- Add Claude Fable/Mythos 5.2, Gemini 4 Carbon, and Omni 1.2 Flash to the catalog.
  Validate Claude 5.2 forced tools, computer tools, and advisors; support bound
  thinking and fast mode. Apply Carbon reasoning and implicit-cache rules and
  Omni 1.2 Interactions duration validation. Record host-specific model IDs and
  current direct-provider prices without assigning them to partner hosts.

## 0.14.1

### Patch Changes

- 938d483: Align provider contracts and the November catalog: FlashX vision/reasoning,
  explicit Gemini GenerateContent logging opt-out, typed DeepSeek Search/Fetch,
  opt-in Anthropic message threads, Meta native computer protocol, Qwen TTS 3.1
  and AudioGen routing, and verified current token/cache prices with promotion
  terms. No implicit training consent, automatic thread replay, or future rate
  activation is introduced.
- e97ac3f: Expose capability-derived agent support tiers and the optional durableAgent flag. Add live-certification display metadata independently of the derived tier, and correct tool-less Qwen and Gemini realtime surfaces to Tier C. Qwen Omni 3.8 realtime remains Tier B pending live certification.
- Updated dependencies [938d483]
- Updated dependencies [e97ac3f]
  - @zhivex-ai/core@1.38.0

## 0.14.0

### Minor Changes

- 8e377e4: Accept `provider/model` strings, an OpenAI-compatible provider factory, and optional AI SDK loop controls (`stopWhen`, `prepareStep`, `activeTools`, `Output`, JSON Schema tools, and shared `topP` / `seed` / `stopSequences`) without changing existing call defaults. `stopWhen` without `maxSteps` uses a 20-step safety ceiling instead of one step or an unbounded loop. OpenAI family checks reject shared `topP` on models that already reject `top_p`, and warn-and-omit shared `seed` / `stopSequences` in both API modes. `Output.object` reads the final step. MCP stdio process-exit errors keep their code and message prefix and append a stderr tail that is redacted before it is truncated.

### Patch Changes

- d17c142: Reject non-string voice values before a request. These providers accept string voice names only, and string voices and defaults are unchanged.
- Updated dependencies [8e377e4]
- Updated dependencies [7a8b754]
- Updated dependencies [f1ed0ce]
  - @zhivex-ai/core@1.36.0

## 0.13.2

### Patch Changes

- 387e15e: Gateway deployments authorize the registered region and endpoint. Credentialed provider fetches reject redirects and still load against published core 1.34.0. Gemini, DeepSeek, and Qwen file uploads reject bodies over 64 MiB before they are read. Qwen measures base64 uploads by decoded bytes. Meta streams cap tool-call state. The A2A server authenticates a JSON-RPC request before reading its body.
- Updated dependencies [e41524d]
- Updated dependencies [1a35b44]
- Updated dependencies [4b20b24]
- Updated dependencies [387e15e]
  - @zhivex-ai/core@1.35.0

## 0.13.1

### Patch Changes

- b5833e3: Add Gemini 4 Argon (`gemini-4-argon`) on the Gemini API and Vertex. Reasoning uses `thinkingLevel` with efforts low, medium, and high, and the catalog records the introductory token price through 2026-11-30.
- Updated dependencies [b5833e3]
- Updated dependencies [56b07bf]
  - @zhivex-ai/core@1.33.0

## 0.13.0

### Minor Changes

- Expose existing Google hosted-tool helpers from Gemini and Vertex through a focused Core compatibility bridge. Existing Core and SDK imports preserve their function identities and wire formats.

### Patch Changes

- Allow bounded Qwen Responses hosted search on documented model families, validate output limits, and report incomplete responses as length-limited. Preserve public URL citations across Responses streaming events and terminal snapshots without duplicate citations or replaying citation metadata as API input.
  
  Preserve Google Search grounding metadata, citation indices, queries and attribution in Gemini GenerateContent streaming through bounded, deduplicated provider-data snapshots. Document the distinct Interactions contract.
  
  Expose typed internal hosted-tool metering snapshots and per-route limit evidence. Preserve Qwen search counters, derive Gemini search units without emitting query text in public grounding snapshots, and reject unverified max_tool_calls limits. No prices or credit accounting are added.
- Updated dependencies
- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.27.0

## 0.12.3

### Patch Changes

- Updated dependencies [be12ce8]
- Updated dependencies [29ae47c]
- Updated dependencies [29ae47c]
- Updated dependencies [9e5715a]
- Updated dependencies [29ae47c]
  - @zhivex-ai/core@1.24.0

## 0.12.3-next.0

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.24.0-next.0

## 0.12.2

### Patch Changes

- Updated dependencies [f35fafe]
- Updated dependencies [4f51d78]
- Updated dependencies [e705a21]
  - @zhivex-ai/core@1.23.0

## 0.12.2-next.0

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.23.0-next.0

## 0.12.1

### Patch Changes

- Add focused Core agent, generation, provider-helper, and catalog entrypoints. Migrate the Agents root, SDK runtime/catalog, and provider helper imports away from the complete Core aggregation while preserving existing public exports. Qwen also uses the focused provider helpers while retaining its multimodal and realtime behavior.
  
  Separate agent, workflow, and artifact persistence backends and the file generation cache into internal modules without changing schemas, key formats, leases, approvals, or backend behavior. Keep the legacy Core catalog frozen and compatible.
  
  Modularize agent execution helpers and shared type domains behind compatible facades, preserving public signatures and run-view streaming.
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.19.0

## 0.12.0

### Minor Changes

- Align September provider releases: enable DeepSeek V4.1 Flash vision and legacy aliases, remove stale fixed DeepSeek prices, add Gemini 3.8 Live catalog entries and background-thinking protocol handling, preserve signed Anthropic compaction and billed iterations, and expose native Beta managed-agent resources for OpenAI and Anthropic. Keep managed provider state separate from the local agent runtime and document certification boundaries. Accept empty HTTP 202 acknowledgements for native OpenAI agent events and allow Anthropic compaction of completed assistant turns.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.18.0

## 0.11.3

### Patch Changes

- Update provider dependencies and Zod to current stable releases. MCP output schemas now enforce uniqueItems, property-count and contains constraints through Zod 4.6.3. Bedrock requires Node.js 20 or newer; Vertex requires Node.js 22 or newer to match their upstream SDKs. Other packages retain their runtime requirements.
- Updated dependencies
  - @zhivex-ai/core@1.16.1

## 0.11.2

### Patch Changes

- Preserve approval policies, tool choice and lifecycle hooks in object generation. Treat provider stream error events as terminal failures before executing buffered tools.

  Expose withResponseRetry in Core and SDK and use it for OpenAI, Anthropic, Gemini and Qwen language generation/stream startup. Honor Retry-After and share timeout signals with retry waits. Cancel DeepSeek backoff on timeout. Preserve exact Uint8Array and Buffer view boundaries when uploading files through Meta and xAI.

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.13.0

## 0.11.1

### Patch Changes

- Refresh the release-managed model catalog for September 2026, including Astra, Claude 5.1, Gemini 3.8, Muse Spark 1.3, Lyria 3.5, and Qwen. Preserve the frozen core compatibility snapshot and historical retired Kimi entries while removing retired-model recommendations.

  Route OpenAI/Azure Astra through Responses by default and validate its request controls. Add explicit Azure Responses mode for opaque deployment names and normalize Responses reasoning and named tool choice. Validate Gemini 3.8 sampling/prefill/reasoning, recognize Qwen Max/Flash snapshots and Ollama Qwen 3.8, and reject forced tool choices for Claude 5.1. Add typed Claude progress-display and thinking-binding controls with automatic beta headers.

  Catalog additions and offline regression coverage do not imply authenticated model availability or complete parity with every new upstream protocol.

## 0.11.0

### Minor Changes

- 2efba2f: Add first-class support and catalog coverage for Gemini 3.7 Flash, Gemini 3.5 Transcribe and Transcribe Live, Gemini Omni 1.1 Flash, Grok 4.6, and DeepSeek V4 Flash Vision Exp with Files API. Enforce current model-specific reasoning and realtime contracts, and restore the configured Qwen realtime frame-size limit on Bun 1.4.

## 0.10.5

### Patch Changes

- Harden the shared runtime and make its architectural boundaries explicit. File-backed generation caches now use private atomic hashed storage with bounded reads, safe cache-key canonicalization, and explicit authentication scopes; abort composition preserves reasons and supports cleanup; and circuit breakers cover streamed failures with per-model half-open probes.

  Add focused Core entrypoints, discriminated Beta capability profiles, provider-neutral resource dispatch, and generic callable adapters that retain every provider's modeled options. The SDK now owns the release-managed default model catalog, exposes explicit Beta and Experimental entrypoints, and machine-checks its curated relationship to Core exports.

- Updated dependencies
  - @zhivex-ai/core@1.7.0

## 0.10.4

### Patch Changes

- fc64a26: Promote the shared realtime and live-agent contract to Stable. Harden session
  lifecycle, browser transport and frame encoding, tool-call deduplication,
  post-tool continuation, cancellation, durable idempotency, memory context, and
  fail-closed approvals. Correct provider capability claims and Google/Qwen Live
  protocol handling, and add deterministic installed-package plus live
  Gemini/Qwen/OpenAI certification gates.
- Updated dependencies [fc64a26]
  - @zhivex-ai/core@1.4.0

## 0.10.3

### Patch Changes

- Harden durable subagent recovery, file-store revision CAS, supervised approvals, ledger redaction, artifact integrity, authenticated redirects, provider diagnostics, remote-media policies, Formula tool names, local CLI exports, and release artifact trust boundaries.
- Updated dependencies [888bf99]
- Updated dependencies
  - @zhivex-ai/core@1.1.2

## 0.10.2

### Patch Changes

- 4188b59: Map Gemini GenerateContent usage metadata into the shared token usage contract for generated and streamed responses.
- Updated dependencies [4188b59]
- Updated dependencies [4188b59]
  - @zhivex-ai/core@1.1.0

## 0.10.1

### Patch Changes

- 748944f: Harden credentialed endpoints, uploads, response and stream bounds, cancellation, provider resource identifiers, agent persistence and approvals, gateway routing, React chat rendering, local CLI output, and release provenance verification.
- Updated dependencies [748944f]
  - @zhivex-ai/core@1.0.2

## 0.10.0

### Minor Changes

- Add production-ready support for Gemini 3.6 Flash, Gemini 3.5 Flash-Lite, and the Token Plan-only Qwen 3.8 Max Preview, including model-specific request validation, catalog metadata, documentation, examples, and regression coverage.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.0.1

## 0.9.3

### Patch Changes

- Updated dependencies [63f9930]
- Updated dependencies [1150a70]
  - @zhivex-ai/core@1.0.0
