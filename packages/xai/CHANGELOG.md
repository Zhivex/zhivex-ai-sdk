# @zhivex-ai/xai

## 0.5.0

### Minor Changes

- 38bd4af: Add the opt-in `unknownModelCapabilities: "conservative"` policy, per-model `modelCapabilities` declarations and the `warnOnUnknownModel` warning for language models. Azure OpenAI also accepts `capabilities` in each `deployments` entry, and Ollama maps shared reasoning for models declared with `reasoning: true`. The default behavior is unchanged.

### Patch Changes

- 42a2270: Run xAI language models and Vertex Grok Responses on the shared `@zhivex-ai/openai/transport` engine. Requests, results and stored history are unchanged. Errors and warnings that used to name OpenAI now name `xai` or `vertex`, including `ProviderToolCallError.provider`; `diagnosticCode` and `reason` stay the same.
- Updated dependencies [0529abf]
- Updated dependencies [0f350c1]
- Updated dependencies [4540676]
- Updated dependencies [a5b9669]
- Updated dependencies [672ba9a]
- Updated dependencies [82479ce]
- Updated dependencies [5cde66f]
- Updated dependencies [26e7257]
  - @zhivex-ai/openai@0.22.0
  - @zhivex-ai/core@1.45.0

## 0.4.6

### Patch Changes

- 50a6b80: Support `grok-5-beta` for teams with enterprise beta access. The xAI adapter uses global Responses by default and accepts reasoning efforts through `max`. The SDK catalog records the combined 576,000-token context window and promotional pricing, including the higher rates at 256,000 prompt tokens.
- fb72c67: Fix MCP OAuth PKCE on Node.js 18 and open WebSocket connections without custom headers, such as Gemini Live, through `ws` on Node.js 18 and 20. Multipart uploads for OpenAI, Azure OpenAI, and xAI transcription and for DeepSeek and Qwen files no longer require the global `File` constructor.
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
- Updated dependencies [e19043d]
- Updated dependencies [dc8e9dc]
  - @zhivex-ai/core@1.44.0
  - @zhivex-ai/openai@0.21.1

## 0.4.5

### Patch Changes

- Updated dependencies [766380e]
  - @zhivex-ai/openai@0.21.0

## 0.4.4

### Patch Changes

- Updated dependencies [c331ca4]
- Updated dependencies [87d599e]
  - @zhivex-ai/openai@0.20.0
  - @zhivex-ai/core@1.41.3

## 0.4.3

### Patch Changes

- Updated dependencies [6d2bcb6]
  - @zhivex-ai/openai@0.19.0

## 0.4.2

### Patch Changes

- e97ac3f: Expose capability-derived agent support tiers and the optional durableAgent flag. Add live-certification display metadata independently of the derived tier, and correct tool-less Qwen and Gemini realtime surfaces to Tier C. Qwen Omni 3.8 realtime remains Tier B pending live certification.
- Updated dependencies [938d483]
- Updated dependencies [e97ac3f]
  - @zhivex-ai/core@1.38.0
  - @zhivex-ai/openai@0.18.1

## 0.4.1

### Patch Changes

- Updated dependencies [e3f4af2]
- Updated dependencies [e3f4af2]
  - @zhivex-ai/openai@0.18.0
  - @zhivex-ai/core@1.37.0

## 0.4.0

### Minor Changes

- 8e377e4: Accept `provider/model` strings, an OpenAI-compatible provider factory, and optional AI SDK loop controls (`stopWhen`, `prepareStep`, `activeTools`, `Output`, JSON Schema tools, and shared `topP` / `seed` / `stopSequences`) without changing existing call defaults. `stopWhen` without `maxSteps` uses a 20-step safety ceiling instead of one step or an unbounded loop. OpenAI family checks reject shared `topP` on models that already reject `top_p`, and warn-and-omit shared `seed` / `stopSequences` in both API modes. `Output.object` reads the final step. MCP stdio process-exit errors keep their code and message prefix and append a stderr tail that is redacted before it is truncated.

### Patch Changes

- d17c142: Reject non-string voice values before a request. These providers accept string voice names only, and string voices and defaults are unchanged.
- Updated dependencies [8e377e4]
- Updated dependencies [7a8b754]
- Updated dependencies [f1ed0ce]
- Updated dependencies [d17c142]
  - @zhivex-ai/core@1.36.0
  - @zhivex-ai/openai@0.17.0

## 0.3.1

### Patch Changes

- d3f6e4c: Mark `grok-imagine-image-quality` deprecated ahead of its 2026-11-02 retirement and point callers at `grok-imagine-image-2.0`. The slug still sends as-is until xAI retires it. `grok-imagine-image-2.0` continues to accept `quality: "auto"`.
- Updated dependencies [d3f6e4c]
- Updated dependencies [d3f6e4c]
- Updated dependencies [0e7c9f6]
- Updated dependencies [d3f6e4c]
  - @zhivex-ai/core@1.34.0
  - @zhivex-ai/openai@0.16.2

## 0.3.0

### Minor Changes

- 56b07bf: Reject Chat Completions for `grok-4.7`, record xAI cached-input prices and context windows, encode the inclusive 200k tier as an exclusive 199,999-token threshold, and add Grok Imagine image, video, and voice adapters. `grok-voice-2.0` is marked deprecated.

### Patch Changes

- Updated dependencies [b5833e3]
- Updated dependencies [56b07bf]
  - @zhivex-ai/core@1.33.0

## 0.2.12

### Patch Changes

- 0979b26: Recognize `gpt-6.1-sol` as a vision and tool model that rejects `none` and `minimal` reasoning and requires the Responses API for tools. Treat `grok-4.7` as always-reasoning with `low`, `medium`, `high`, and `xhigh`. Accept Kimi K3 `reasoning_effort` values `low`, `high`, and `max`, and remove retired Kimi ids from the SDK catalog.
- Updated dependencies [0979b26]
- Updated dependencies [06fe4f7]
  - @zhivex-ai/openai@0.16.1

## 0.2.11

### Patch Changes

- Updated dependencies [69bd0d9]
  - @zhivex-ai/openai@0.16.0

## 0.2.10

### Patch Changes

- Updated dependencies [d0a4d08]
- Updated dependencies [21ac5a2]
  - @zhivex-ai/core@1.31.0
  - @zhivex-ai/openai@0.15.0

## 0.2.9

### Patch Changes

- Centralize OpenAI family request policy and use conservative capability defaults for unknown language model IDs. Add explicit legacy migration and per-model capability declarations, and reject undeclared advanced requests before sending them to OpenAI or OpenRouter.
  
  Preserve JSON-object versus native JSON-schema controls and declared raw formats. xAI and Vertex supply host-owned capability declarations to their OpenAI transport delegates.
- Updated dependencies
  - @zhivex-ai/openai@0.14.0

## 0.2.8

### Patch Changes

- Updated dependencies [be12ce8]
- Updated dependencies [29ae47c]
- Updated dependencies [29ae47c]
- Updated dependencies [9e5715a]
- Updated dependencies [29ae47c]
  - @zhivex-ai/core@1.24.0
  - @zhivex-ai/openai@0.13.6

## 0.2.8-next.0

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.24.0-next.0
  - @zhivex-ai/openai@0.13.6-next.0

## 0.2.7

### Patch Changes

- Updated dependencies [f35fafe]
- Updated dependencies [4f51d78]
- Updated dependencies [e705a21]
- Updated dependencies [e3f1444]
  - @zhivex-ai/core@1.23.0
  - @zhivex-ai/openai@0.13.5

## 0.2.7-next.0

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.23.0-next.0
  - @zhivex-ai/openai@0.13.5-next.0

## 0.2.6

### Patch Changes

- Normalize inline base64 image inputs with their MIME type for Qwen, OpenAI, xAI, Azure OpenAI, Meta, and OpenRouter across Chat/Responses generation and streaming. Preserve HTTP(S) and existing base64 image data URLs without mutating history. Use native base64 source blocks for Anthropic. Share the adapter serializer through Core's provider entrypoint, with explicit validation and a required MIME type for bare base64.
  
  Observe streamText's internal final-result rejection for consumers that only iterate eventStream or textStream, while preserving the error event and collect() rejection. Add isolated Node regressions for HTTP, network, mid-stream, cancellation, and provider error events.
- Updated dependencies
  - @zhivex-ai/core@1.20.0
  - @zhivex-ai/openai@0.13.2

## 0.2.5

### Patch Changes

- Add focused Core agent, generation, provider-helper, and catalog entrypoints. Migrate the Agents root, SDK runtime/catalog, and provider helper imports away from the complete Core aggregation while preserving existing public exports. Qwen also uses the focused provider helpers while retaining its multimodal and realtime behavior.
  
  Separate agent, workflow, and artifact persistence backends and the file generation cache into internal modules without changing schemas, key formats, leases, approvals, or backend behavior. Keep the legacy Core catalog frozen and compatible.
  
  Modularize agent execution helpers and shared type domains behind compatible facades, preserving public signatures and run-view streaming.
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.19.0
  - @zhivex-ai/openai@0.13.1

## 0.2.4

### Patch Changes

- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.18.0
  - @zhivex-ai/openai@0.13.0

## 0.2.3

### Patch Changes

- Updated dependencies [0679e5c]
  - @zhivex-ai/core@1.16.0
  - @zhivex-ai/openai@0.12.0

## 0.2.2

### Patch Changes

- Preserve approval policies, tool choice and lifecycle hooks in object generation. Treat provider stream error events as terminal failures before executing buffered tools.

  Expose withResponseRetry in Core and SDK and use it for OpenAI, Anthropic, Gemini and Qwen language generation/stream startup. Honor Retry-After and share timeout signals with retry waits. Cancel DeepSeek backoff on timeout. Preserve exact Uint8Array and Buffer view boundaries when uploading files through Meta and xAI.

- Updated dependencies
  - @zhivex-ai/openai@0.11.2

## 0.2.1

### Patch Changes

- Updated dependencies
  - @zhivex-ai/openai@0.11.0

## 0.2.0

### Minor Changes

- 2efba2f: Add first-class support and catalog coverage for Gemini 3.7 Flash, Gemini 3.5 Transcribe and Transcribe Live, Gemini Omni 1.1 Flash, Grok 4.6, and DeepSeek V4 Flash Vision Exp with Files API. Enforce current model-specific reasoning and realtime contracts, and restore the configured Qwen realtime frame-size limit on Bun 1.4.

## 0.1.7

### Patch Changes

- Updated dependencies [8faf5c9]
  - @zhivex-ai/core@1.10.0
  - @zhivex-ai/openai@0.10.0

## 0.1.6

### Patch Changes

- Harden the shared runtime and make its architectural boundaries explicit. File-backed generation caches now use private atomic hashed storage with bounded reads, safe cache-key canonicalization, and explicit authentication scopes; abort composition preserves reasons and supports cleanup; and circuit breakers cover streamed failures with per-model half-open probes.

  Add focused Core entrypoints, discriminated Beta capability profiles, provider-neutral resource dispatch, and generic callable adapters that retain every provider's modeled options. The SDK now owns the release-managed default model catalog, exposes explicit Beta and Experimental entrypoints, and machine-checks its curated relationship to Core exports.

- Updated dependencies
  - @zhivex-ai/core@1.7.0
  - @zhivex-ai/openai@0.9.6

## 0.1.5

### Patch Changes

- 748944f: Harden credentialed endpoints, uploads, response and stream bounds, cancellation, provider resource identifiers, agent persistence and approvals, gateway routing, React chat rendering, local CLI output, and release provenance verification.
- Updated dependencies [748944f]
  - @zhivex-ai/core@1.0.2
  - @zhivex-ai/openai@0.9.4

## 0.1.4

### Patch Changes

- Updated dependencies [63f9930]
- Updated dependencies [1150a70]
  - @zhivex-ai/core@1.0.0
  - @zhivex-ai/openai@0.9.3
