# @zhivex-ai/anthropic

## Unreleased

### Minor Changes

- Support Claude Haiku 5.5 with adaptive thinking and effort controls, computer/browser toolsets, bound thinking, local rejection of sampling/prefill/`effort=none`, catalog pricing (including the 100k long-context tier), Bedrock/Vertex host IDs, and no managed server-side fallbacks.

## 0.18.0

### Minor Changes

- 38bd4af: Add the opt-in `unknownModelCapabilities: "conservative"` policy, per-model `modelCapabilities` declarations and the `warnOnUnknownModel` warning for language models. Azure OpenAI also accepts `capabilities` in each `deployments` entry, and Ollama maps shared reasoning for models declared with `reasoning: true`. The default behavior is unchanged.

### Patch Changes

- Updated dependencies [0f350c1]
- Updated dependencies [4540676]
- Updated dependencies [a5b9669]
- Updated dependencies [672ba9a]
- Updated dependencies [5cde66f]
- Updated dependencies [26e7257]
  - @zhivex-ai/core@1.45.0

## 0.17.1

### Patch Changes

- e19043d: Load the native Anthropic client on first access to Managed Agents on Node.js and defer credential helpers until refreshable authentication is needed. Direct API key requests and Vertex Claude can use the Messages transport without loading the native client.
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

## 0.17.0

### Minor Changes

- 916cf85: Support `claude-opus-5-6` and `claude-sonnet-5-6` with mandatory adaptive thinking, streaming titles and signed history replay. Use `low` instead of `none` or `between_tools`. Handle `schema_enforcement_failed` as an error and release client tool calls only after a `tool_use` stop.

### Patch Changes

- Updated dependencies [916cf85]
  - @zhivex-ai/core@1.42.0

## 0.16.2

### Patch Changes

- Update production dependencies for WebSocket connections and the Anthropic, Bedrock, and Vertex adapters, including the ws fix for excessive buffering of automatic Pong responses.
- Updated dependencies
  - @zhivex-ai/core@1.40.1

## 0.16.1

### Patch Changes

- Add Claude Fable/Mythos 5.2, Gemini 4 Carbon, and Omni 1.2 Flash to the catalog.
  Validate Claude 5.2 forced tools, computer tools, and advisors; support bound
  thinking and fast mode. Apply Carbon reasoning and implicit-cache rules and
  Omni 1.2 Interactions duration validation. Record host-specific model IDs and
  current direct-provider prices without assigning them to partner hosts.

## 0.16.0

### Minor Changes

- 938d483: Align provider contracts and the November catalog: FlashX vision/reasoning,
  explicit Gemini GenerateContent logging opt-out, typed DeepSeek Search/Fetch,
  opt-in Anthropic message threads, Meta native computer protocol, Qwen TTS 3.1
  and AudioGen routing, and verified current token/cache prices with promotion
  terms. No implicit training consent, automatic thread replay, or future rate
  activation is introduced.

### Patch Changes

- 31041cd: Upgrade the native Anthropic SDK to 1.3.0. Managed Agents use the native routes without the retired beta query parameter, retaining Zhivex credential resolution, redirect rejection, beta headers, and the configured API version. Messages remain on the adapter's direct transport with the 2023-06-01 default API version.
- Updated dependencies [938d483]
- Updated dependencies [e97ac3f]
  - @zhivex-ai/core@1.38.0

## 0.15.0

### Minor Changes

- 8e377e4: Accept `provider/model` strings, an OpenAI-compatible provider factory, and optional AI SDK loop controls (`stopWhen`, `prepareStep`, `activeTools`, `Output`, JSON Schema tools, and shared `topP` / `seed` / `stopSequences`) without changing existing call defaults. `stopWhen` without `maxSteps` uses a 20-step safety ceiling instead of one step or an unbounded loop. OpenAI family checks reject shared `topP` on models that already reject `top_p`, and warn-and-omit shared `seed` / `stopSequences` in both API modes. `Output.object` reads the final step. MCP stdio process-exit errors keep their code and message prefix and append a stderr tail that is redacted before it is truncated.

### Patch Changes

- b246030: Reject `temperature`, `top_p`, and `top_k`, direct assistant document blocks, and non-empty user-message citations locally when `anthropicVersion` is `2026-10-21`. On that version, `model.capabilities.sampling.topP` is false while stop sequences stay supported. The default `anthropic-version` header remains `2023-06-01`, and that version's capabilities are unchanged. Bedrock Messages hosts that opt into `2026-10-21` use the same checks, and that version is accepted there only for Claude 4.7 and later. API version `2026-10-21` is covered by unit tests only; it was not exercised in the live certification of this release.
- f1ed0ce: Accept OpenAI prompt-cache TTL `"12h"` on Responses `prompt_cache_options` and explicit breakpoints, map `cache_write_tokens_details` into `usage.cacheWriteTokensDetails`, and price 12-hour writes at 2.5× the uncached input rate when that split is present. 30-minute writes and usage without a split keep the catalog cache-write rate. React chat state, realtime frames, AG-UI usage, trace-viewer steps, and agent span attributes keep the 30-minute and 12-hour counts. Anthropic Messages and Claude on Vertex accept an optional `userProfileId` and send it as the `anthropic-user-profile-id` header. These paths (OpenAI 12-hour prompt-cache TTL and the Anthropic `userProfileId` header) are covered by unit tests only; they were not exercised in the live certification of this release.
- Updated dependencies [8e377e4]
- Updated dependencies [7a8b754]
- Updated dependencies [f1ed0ce]
  - @zhivex-ai/core@1.36.0

## 0.14.1

### Patch Changes

- 06fe4f7: Bump `@anthropic-ai/sdk` to 0.133.0, `@aws-sdk/client-bedrock-runtime` to ^3.1149.0, `@google-cloud/aiplatform` to ^7.5.0, and `google-auth-library` to ^11.2.0.

## 0.14.0

### Minor Changes

- 19dfe07: Support Claude Haiku 5.5 in the Anthropic adapter and model catalogs (direct API, Bedrock, Vertex), including adaptive effort, toolsets, bound thinking, and Haiku-specific refusal/fallback rules.

## 0.13.2

### Patch Changes

- 6f95dac: Update the WebSocket and Anthropic, Bedrock, and Vertex client dependencies while preserving the existing SDK API and supported runtimes.
- Updated dependencies [6ec00f8]
- Updated dependencies [0ea5598]
- Updated dependencies [6f95dac]
- Updated dependencies [fbbd7a1]
- Updated dependencies [b1645cf]
  - @zhivex-ai/core@1.30.0

## 0.13.1

### Patch Changes

- 6356553: Advertise computer-use support for Claude Sonnet 5.5 and its dated variants through agent capability inspection, matching the supported computer toolset while retaining the other agent capabilities.

## 0.13.0

### Minor Changes

- e9b7fc8: Support Claude Sonnet 5.5 with typed between-tools thinking, shared none-effort mapping, progress/binding controls, default server fallback, and local validation of incompatible thinking, forced tools, computer tools, and advisor pairings. Preserve Sonnet 5 behavior and opaque conversation history.
  
  Expose Sonnet 5.5 thinking controls and computer/browser toolsets on Vertex with host-specific beta transport. Add separate Anthropic and Vertex catalog entries, verified direct API token/cache pricing, migration documentation, regression coverage, and an opt-in direct API smoke.

## 0.12.4

### Patch Changes

- cab08fd: Update the Anthropic SDK dependency to 0.127.0, including upstream client retry and beta-header fixes while preserving the adapter's credential and Managed Agents integration.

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

- Support GPT-6 Sol and Luna with automatic Responses routing, current capabilities, and Chat Completions/sampling validation. Support Claude Opus 5.5 always-on thinking, automatic tool selection, thinking display and binding controls, and the computer toolset migration. Add all three models and their direct-provider pricing to the SDK catalog.

## 0.12.0

### Minor Changes

- Support Claude browser toolset declarations and preserve toolset identity in generated/streamed calls and replayed results. Allow native browser result blocks through the shared Anthropic transport. Vertex enables the browser toolset only on supported models.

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

## 0.11.2

### Patch Changes

- Normalize inline base64 image inputs with their MIME type for Qwen, OpenAI, xAI, Azure OpenAI, Meta, and OpenRouter across Chat/Responses generation and streaming. Preserve HTTP(S) and existing base64 image data URLs without mutating history. Use native base64 source blocks for Anthropic. Share the adapter serializer through Core's provider entrypoint, with explicit validation and a required MIME type for bare base64.
  
  Observe streamText's internal final-result rejection for consumers that only iterate eventStream or textStream, while preserving the error event and collect() rejection. Add isolated Node regressions for HTTP, network, mid-stream, cancellation, and provider error events.
- Updated dependencies
  - @zhivex-ai/core@1.20.0

## 0.11.1

### Patch Changes

- Add focused Core agent, generation, provider-helper, and catalog entrypoints. Migrate the Agents root, SDK runtime/catalog, and provider helper imports away from the complete Core aggregation while preserving existing public exports. Qwen also uses the focused provider helpers while retaining its multimodal and realtime behavior.
  
  Separate agent, workflow, and artifact persistence backends and the file generation cache into internal modules without changing schemas, key formats, leases, approvals, or backend behavior. Keep the legacy Core catalog frozen and compatible.
  
  Modularize agent execution helpers and shared type domains behind compatible facades, preserving public signatures and run-view streaming.
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.19.0

## 0.11.0

### Minor Changes

- Align September provider releases: enable DeepSeek V4.1 Flash vision and legacy aliases, remove stale fixed DeepSeek prices, add Gemini 3.8 Live catalog entries and background-thinking protocol handling, preserve signed Anthropic compaction and billed iterations, and expose native Beta managed-agent resources for OpenAI and Anthropic. Keep managed provider state separate from the local agent runtime and document certification boundaries. Accept empty HTTP 202 acknowledgements for native OpenAI agent events and allow Anthropic compaction of completed assistant turns.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.18.0

## 0.10.2

### Patch Changes

- Update provider dependencies and Zod to current stable releases. MCP output schemas now enforce uniqueItems, property-count and contains constraints through Zod 4.6.3. Bedrock requires Node.js 20 or newer; Vertex requires Node.js 22 or newer to match their upstream SDKs. Other packages retain their runtime requirements.
- Updated dependencies
  - @zhivex-ai/core@1.16.1

## 0.10.1

### Patch Changes

- Preserve approval policies, tool choice and lifecycle hooks in object generation. Treat provider stream error events as terminal failures before executing buffered tools.

  Expose withResponseRetry in Core and SDK and use it for OpenAI, Anthropic, Gemini and Qwen language generation/stream startup. Honor Retry-After and share timeout signals with retry waits. Cancel DeepSeek backoff on timeout. Preserve exact Uint8Array and Buffer view boundaries when uploading files through Meta and xAI.

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.13.0

## 0.10.0

### Minor Changes

- 744dec7: Support Claude on Vertex with Google bearer authentication, Anthropic publisher routing, text, client tools, streaming, reasoning, and native structured output on supported models. Reuse Anthropic message mapping through an explicit host transport factory and reject direct-API-only features.

  Keep the Vertex package, factory, and provider identity. Add validated explicit publisher resources to raw prediction, limit raw prediction capabilities to their actual contract, and correct Model Garden coverage documentation. Add separate Vertex Claude catalog entries without inheriting direct Anthropic pricing or recommendations.

### Patch Changes

- 744dec7: Update the Anthropic credential SDK dependency to 0.123.0.
- Updated dependencies [744dec7]
  - @zhivex-ai/core@1.12.0

## 0.9.0

### Minor Changes

- Refresh the release-managed model catalog for September 2026, including Astra, Claude 5.1, Gemini 3.8, Muse Spark 1.3, Lyria 3.5, and Qwen. Preserve the frozen core compatibility snapshot and historical retired Kimi entries while removing retired-model recommendations.

  Route OpenAI/Azure Astra through Responses by default and validate its request controls. Add explicit Azure Responses mode for opaque deployment names and normalize Responses reasoning and named tool choice. Validate Gemini 3.8 sampling/prefill/reasoning, recognize Qwen Max/Flash snapshots and Ollama Qwen 3.8, and reject forced tool choices for Claude 5.1. Add typed Claude progress-display and thinking-binding controls with automatic beta headers.

  Catalog additions and offline regression coverage do not imply authenticated model availability or complete parity with every new upstream protocol.

## 0.8.0

### Minor Changes

- 2efba2f: Add current Anthropic authentication support for Bearer tokens, personal and service-account API keys with workspace selection, rotating API-key providers, named profiles, and Workload Identity Federation with cached token refresh and one forced refresh after a 401. Teach the SDK doctor command to recognize API keys, auth tokens, configured WIF environments, and active profiles.

## 0.7.4

### Patch Changes

- Harden the shared runtime and make its architectural boundaries explicit. File-backed generation caches now use private atomic hashed storage with bounded reads, safe cache-key canonicalization, and explicit authentication scopes; abort composition preserves reasons and supports cleanup; and circuit breakers cover streamed failures with per-model half-open probes.

  Add focused Core entrypoints, discriminated Beta capability profiles, provider-neutral resource dispatch, and generic callable adapters that retain every provider's modeled options. The SDK now owns the release-managed default model catalog, exposes explicit Beta and Experimental entrypoints, and machine-checks its curated relationship to Core exports.

- Updated dependencies
  - @zhivex-ai/core@1.7.0

## 0.7.3

### Patch Changes

- Harden durable subagent recovery, file-store revision CAS, supervised approvals, ledger redaction, artifact integrity, authenticated redirects, provider diagnostics, remote-media policies, Formula tool names, local CLI exports, and release artifact trust boundaries.
- Updated dependencies [888bf99]
- Updated dependencies
  - @zhivex-ai/core@1.1.2

## 0.7.2

### Patch Changes

- 748944f: Harden credentialed endpoints, uploads, response and stream bounds, cancellation, provider resource identifiers, agent persistence and approvals, gateway routing, React chat rendering, local CLI output, and release provenance verification.
- Updated dependencies [748944f]
  - @zhivex-ai/core@1.0.2

## 0.7.1

### Patch Changes

- Updated dependencies [63f9930]
- Updated dependencies [1150a70]
  - @zhivex-ai/core@1.0.0
