# @zhivex-ai/meta

## 0.6.0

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

## 0.5.1

### Patch Changes

- ad1962a: Preserve `Retry-After` as `ProviderHTTPError.retryAfterMs` in the shared Chat Completions transport and in the DeepSeek, Meta, Vertex and xAI adapters. Adapter retries and Gateway backoff now honor the server-requested delay, and existing error messages stay the same.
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

## 0.5.0

### Minor Changes

- 1d4a84f: Add Muse Ember 1.0 and 1.1 reasoning profiles, Muse Image 2.0 generation and editing, and Muse Video 2.0 job polling with bounded MP4 downloads.

### Patch Changes

- Updated dependencies [1d4a84f]
  - @zhivex-ai/core@1.41.4

## 0.4.0

### Minor Changes

- 938d483: Align provider contracts and the November catalog: FlashX vision/reasoning,
  explicit Gemini GenerateContent logging opt-out, typed DeepSeek Search/Fetch,
  opt-in Anthropic message threads, Meta native computer protocol, Qwen TTS 3.1
  and AudioGen routing, and verified current token/cache prices with promotion
  terms. No implicit training consent, automatic thread replay, or future rate
  activation is introduced.

### Patch Changes

- e97ac3f: Expose capability-derived agent support tiers and the optional durableAgent flag. Add live-certification display metadata independently of the derived tier, and correct tool-less Qwen and Gemini realtime surfaces to Tier C. Qwen Omni 3.8 realtime remains Tier B pending live certification.
- Updated dependencies [938d483]
- Updated dependencies [e97ac3f]
  - @zhivex-ai/core@1.38.0

## 0.3.1

### Patch Changes

- Raise the declared `@zhivex-ai/core` floor to 1.37.0. This package loads helpers from this Core release, and the declared minimum must match the workspace Core version.
- Updated dependencies [e3f4af2]
  - @zhivex-ai/core@1.37.0

## 0.3.0

### Minor Changes

- 8e377e4: Accept `provider/model` strings, an OpenAI-compatible provider factory, and optional AI SDK loop controls (`stopWhen`, `prepareStep`, `activeTools`, `Output`, JSON Schema tools, and shared `topP` / `seed` / `stopSequences`) without changing existing call defaults. `stopWhen` without `maxSteps` uses a 20-step safety ceiling instead of one step or an unbounded loop. OpenAI family checks reject shared `topP` on models that already reject `top_p`, and warn-and-omit shared `seed` / `stopSequences` in both API modes. `Output.object` reads the final step. MCP stdio process-exit errors keep their code and message prefix and append a stderr tail that is redacted before it is truncated.

### Patch Changes

- Updated dependencies [8e377e4]
- Updated dependencies [7a8b754]
- Updated dependencies [f1ed0ce]
  - @zhivex-ai/core@1.36.0

## 0.2.12

### Patch Changes

- 387e15e: Gateway deployments authorize the registered region and endpoint. Credentialed provider fetches reject redirects and still load against published core 1.34.0. Gemini, DeepSeek, and Qwen file uploads reject bodies over 64 MiB before they are read. Qwen measures base64 uploads by decoded bytes. Meta streams cap tool-call state. The A2A server authenticates a JSON-RPC request before reading its body.
- Updated dependencies [e41524d]
- Updated dependencies [1a35b44]
- Updated dependencies [4b20b24]
- Updated dependencies [387e15e]
  - @zhivex-ai/core@1.35.0

## 0.2.11

### Patch Changes

- 1bf939d: Raise the `@zhivex-ai/core` dependency floor to 1.34.0 for DeepSeek, Kimi, Meta, Ollama, OpenRouter, and Z.ai. Their unit tests import Core helpers from this checkout, so the declared floor has to match the workspace Core version.

## 0.2.10

### Patch Changes

- b5833e3: Reject private, loopback, link-local, and metadata hosts in `assertTrustedEndpoint`, including IPv6 and IPv4-mapped forms. Replace the Node-only deep-equal helper so Core can bundle for browser and edge. Share the OpenAI-compatible request and SSE loop across DeepSeek, Kimi, Meta, Z.ai, and Ollama, and raise those packages' Core floor to this release. Gateway and OpenRouter move to the same floor because their unit tests load those adapters.
- Updated dependencies [b5833e3]
- Updated dependencies [56b07bf]
  - @zhivex-ai/core@1.33.0

## 0.2.9

### Patch Changes

- 7568695: Preserve reported reasoning tokens in Responses generation, streaming and grounded generation. Reasoning remains a subset of output tokens, so output and total usage are unchanged. Explicit zero and unreported reasoning counts remain distinct.

## 0.2.8

### Patch Changes

- Updated dependencies [be12ce8]
- Updated dependencies [29ae47c]
- Updated dependencies [29ae47c]
- Updated dependencies [9e5715a]
- Updated dependencies [29ae47c]
  - @zhivex-ai/core@1.24.0

## 0.2.8-next.0

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.24.0-next.0

## 0.2.7

### Patch Changes

- Updated dependencies [f35fafe]
- Updated dependencies [4f51d78]
- Updated dependencies [e705a21]
  - @zhivex-ai/core@1.23.0

## 0.2.7-next.0

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.23.0-next.0

## 0.2.6

### Patch Changes

- Normalize inline base64 image inputs with their MIME type for Qwen, OpenAI, xAI, Azure OpenAI, Meta, and OpenRouter across Chat/Responses generation and streaming. Preserve HTTP(S) and existing base64 image data URLs without mutating history. Use native base64 source blocks for Anthropic. Share the adapter serializer through Core's provider entrypoint, with explicit validation and a required MIME type for bare base64.
  
  Observe streamText's internal final-result rejection for consumers that only iterate eventStream or textStream, while preserving the error event and collect() rejection. Add isolated Node regressions for HTTP, network, mid-stream, cancellation, and provider error events.
- Updated dependencies
  - @zhivex-ai/core@1.20.0

## 0.2.5

### Patch Changes

- Add focused Core agent, generation, provider-helper, and catalog entrypoints. Migrate the Agents root, SDK runtime/catalog, and provider helper imports away from the complete Core aggregation while preserving existing public exports. Qwen also uses the focused provider helpers while retaining its multimodal and realtime behavior.
  
  Separate agent, workflow, and artifact persistence backends and the file generation cache into internal modules without changing schemas, key formats, leases, approvals, or backend behavior. Keep the legacy Core catalog frozen and compatible.
  
  Modularize agent execution helpers and shared type domains behind compatible facades, preserving public signatures and run-view streaming.
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.19.0

## 0.2.4

### Patch Changes

- Update provider dependencies and Zod to current stable releases. MCP output schemas now enforce uniqueItems, property-count and contains constraints through Zod 4.6.3. Bedrock requires Node.js 20 or newer; Vertex requires Node.js 22 or newer to match their upstream SDKs. Other packages retain their runtime requirements.
- Updated dependencies
  - @zhivex-ai/core@1.16.1

## 0.2.3

### Patch Changes

- Preserve approval policies, tool choice and lifecycle hooks in object generation. Treat provider stream error events as terminal failures before executing buffered tools.

  Expose withResponseRetry in Core and SDK and use it for OpenAI, Anthropic, Gemini and Qwen language generation/stream startup. Honor Retry-After and share timeout signals with retry waits. Cancel DeepSeek backoff on timeout. Preserve exact Uint8Array and Buffer view boundaries when uploading files through Meta and xAI.

## 0.2.2

### Patch Changes

- Harden the shared runtime and make its architectural boundaries explicit. File-backed generation caches now use private atomic hashed storage with bounded reads, safe cache-key canonicalization, and explicit authentication scopes; abort composition preserves reasons and supports cleanup; and circuit breakers cover streamed failures with per-model half-open probes.

  Add focused Core entrypoints, discriminated Beta capability profiles, provider-neutral resource dispatch, and generic callable adapters that retain every provider's modeled options. The SDK now owns the release-managed default model catalog, exposes explicit Beta and Experimental entrypoints, and machine-checks its curated relationship to Core exports.

- Updated dependencies
  - @zhivex-ai/core@1.7.0

## 0.2.1

### Patch Changes

- Assemble fragmented Chat Completions tool calls by stream index, preserve their provider call IDs, and emit one terminal event with late usage metadata.

## 0.2.0

### Minor Changes

- Add first-class Muse Spark 1.2 support, align tool choice with the authenticated Meta contract, repair retry and Responses streaming behavior in the direct Meta Model API adapter, and add current Muse Glimmer 30B routes for Ollama and OpenRouter with catalog, documentation, and regression coverage.

### Patch Changes

- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.3.0

## 0.1.7

### Patch Changes

- 748944f: Harden credentialed endpoints, uploads, response and stream bounds, cancellation, provider resource identifiers, agent persistence and approvals, gateway routing, React chat rendering, local CLI output, and release provenance verification.
- Updated dependencies [748944f]
  - @zhivex-ai/core@1.0.2

## 0.1.6

### Patch Changes

- Updated dependencies [63f9930]
- Updated dependencies [1150a70]
  - @zhivex-ai/core@1.0.0
