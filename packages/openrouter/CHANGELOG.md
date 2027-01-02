# @zhivex-ai/openrouter

## 0.10.0

### Minor Changes

- 789e54b: Add the optional `modelType` field to model catalog entries and classify every entry in the SDK default catalog. Add OpenRouter capability profiles for `openai/gpt-6.1-terra`, `openai/gpt-6.1-sol`, `anthropic/claude-sonnet-5.5`, `anthropic/claude-haiku-5.5`, `x-ai/grok-4.7`, `meta/muse-wonder` and `google/gemini-3.8-flash`, so the adapter accepts the tools, reasoning and vision uses that the catalog recommends.

### Patch Changes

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

## 0.9.0

### Minor Changes

- 916cf85: Add profiles for `anthropic/claude-opus-5.6` and `anthropic/claude-sonnet-5.6`. Both routes support images, native schemas and automatic tools. Choose a reasoning effort from `low` through `max`.

### Patch Changes

- Updated dependencies [916cf85]
  - @zhivex-ai/core@1.42.0

## 0.8.0

### Minor Changes

- 1d4a84f: Add profiles for GPT-6.3 Astra, MiniMax M4, DeepSeek V4.1 Flash 1214, Muse Ember 1.1, Qwen4 35B and Qwen3.8 Flash Next. Add Nano Banana 3 images and Lyria 4 music generation.

### Patch Changes

- Updated dependencies [1d4a84f]
  - @zhivex-ai/core@1.41.4

## 0.7.3

### Patch Changes

- 615ea14: Add GLM-5.4, Step 5, GPT-6.2 Sol, and Amazon Ergo route metadata and provider-specific capability profiles.
- Updated dependencies [c070a79]
  - @zhivex-ai/core@1.41.2

## 0.7.2

### Patch Changes

- e97ac3f: Expose capability-derived agent support tiers and the optional durableAgent flag. Add live-certification display metadata independently of the derived tier, and correct tool-less Qwen and Gemini realtime surfaces to Tier C. Qwen Omni 3.8 realtime remains Tier B pending live certification.
- Updated dependencies [938d483]
- Updated dependencies [e97ac3f]
  - @zhivex-ai/core@1.38.0

## 0.7.1

### Patch Changes

- Raise the declared `@zhivex-ai/core` floor to 1.37.0. This package loads helpers from this Core release, and the declared minimum must match the workspace Core version.
- Updated dependencies [e3f4af2]
  - @zhivex-ai/core@1.37.0

## 0.7.0

### Minor Changes

- 8e377e4: Accept `provider/model` strings, an OpenAI-compatible provider factory, and optional AI SDK loop controls (`stopWhen`, `prepareStep`, `activeTools`, `Output`, JSON Schema tools, and shared `topP` / `seed` / `stopSequences`) without changing existing call defaults. `stopWhen` without `maxSteps` uses a 20-step safety ceiling instead of one step or an unbounded loop. OpenAI family checks reject shared `topP` on models that already reject `top_p`, and warn-and-omit shared `seed` / `stopSequences` in both API modes. `Output.object` reads the final step. MCP stdio process-exit errors keep their code and message prefix and append a stderr tail that is redacted before it is truncated.

### Patch Changes

- Updated dependencies [8e377e4]
- Updated dependencies [7a8b754]
- Updated dependencies [f1ed0ce]
  - @zhivex-ai/core@1.36.0

## 0.6.4

### Patch Changes

- f0a6002: Recognize `meta/muse-spark-open` for tools, vision, structured output, and reasoning efforts `low`, `medium`, `high`, and `xhigh`. Reject `none`, `minimal`, and `max`, and do not advertise `parallel_tool_calls`.
- 387e15e: Gateway deployments authorize the registered region and endpoint. Credentialed provider fetches reject redirects and still load against published core 1.34.0. Gemini, DeepSeek, and Qwen file uploads reject bodies over 64 MiB before they are read. Qwen measures base64 uploads by decoded bytes. Meta streams cap tool-call state. The A2A server authenticates a JSON-RPC request before reading its body.
- Updated dependencies [e41524d]
- Updated dependencies [1a35b44]
- Updated dependencies [4b20b24]
- Updated dependencies [387e15e]
  - @zhivex-ai/core@1.35.0

## 0.6.3

### Patch Changes

- 1bf939d: Raise the `@zhivex-ai/core` dependency floor to 1.34.0 for DeepSeek, Kimi, Meta, Ollama, OpenRouter, and Z.ai. Their unit tests import Core helpers from this checkout, so the declared floor has to match the workspace Core version.

## 0.6.2

### Patch Changes

- b5833e3: Reject private, loopback, link-local, and metadata hosts in `assertTrustedEndpoint`, including IPv6 and IPv4-mapped forms. Replace the Node-only deep-equal helper so Core can bundle for browser and edge. Share the OpenAI-compatible request and SSE loop across DeepSeek, Kimi, Meta, Z.ai, and Ollama, and raise those packages' Core floor to this release. Gateway and OpenRouter move to the same floor because their unit tests load those adapters.
- Updated dependencies [b5833e3]
- Updated dependencies [56b07bf]
  - @zhivex-ai/core@1.33.0

## 0.6.1

### Patch Changes

- 10bd4ee: Retry transient HTTP failures before language-model response consumption, honor deadlines during retry backoff, and release stream-opening resources on rejection. Preserve fragmented OpenRouter tool calls and final OpenRouter/Kimi token usage. Surface Bedrock Responses failures and truncation, and release streamed function calls only after successful completion.
- Updated dependencies [70c4fee]
- Updated dependencies [10bd4ee]
- Updated dependencies [10bd4ee]
  - @zhivex-ai/core@1.30.1

## 0.6.0

### Minor Changes

- Centralize OpenAI family request policy and use conservative capability defaults for unknown language model IDs. Add explicit legacy migration and per-model capability declarations, and reject undeclared advanced requests before sending them to OpenAI or OpenRouter.
  
  Preserve JSON-object versus native JSON-schema controls and declared raw formats. xAI and Vertex supply host-owned capability declarations to their OpenAI transport delegates.

## 0.5.22

### Patch Changes

- Updated dependencies [be12ce8]
- Updated dependencies [29ae47c]
- Updated dependencies [29ae47c]
- Updated dependencies [9e5715a]
- Updated dependencies [29ae47c]
  - @zhivex-ai/core@1.24.0

## 0.5.22-next.0

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.24.0-next.0

## 0.5.21

### Patch Changes

- Updated dependencies [f35fafe]
- Updated dependencies [4f51d78]
- Updated dependencies [e705a21]
  - @zhivex-ai/core@1.23.0

## 0.5.21-next.0

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.23.0-next.0

## 0.5.20

### Patch Changes

- Normalize inline base64 image inputs with their MIME type for Qwen, OpenAI, xAI, Azure OpenAI, Meta, and OpenRouter across Chat/Responses generation and streaming. Preserve HTTP(S) and existing base64 image data URLs without mutating history. Use native base64 source blocks for Anthropic. Share the adapter serializer through Core's provider entrypoint, with explicit validation and a required MIME type for bare base64.
  
  Observe streamText's internal final-result rejection for consumers that only iterate eventStream or textStream, while preserving the error event and collect() rejection. Add isolated Node regressions for HTTP, network, mid-stream, cancellation, and provider error events.
- Updated dependencies
  - @zhivex-ai/core@1.20.0

## 0.5.19

### Patch Changes

- Add focused Core agent, generation, provider-helper, and catalog entrypoints. Migrate the Agents root, SDK runtime/catalog, and provider helper imports away from the complete Core aggregation while preserving existing public exports. Qwen also uses the focused provider helpers while retaining its multimodal and realtime behavior.
  
  Separate agent, workflow, and artifact persistence backends and the file generation cache into internal modules without changing schemas, key formats, leases, approvals, or backend behavior. Keep the legacy Core catalog frozen and compatible.
  
  Modularize agent execution helpers and shared type domains behind compatible facades, preserving public signatures and run-view streaming.
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.19.0

## 0.5.18

### Patch Changes

- Update provider dependencies and Zod to current stable releases. MCP output schemas now enforce uniqueItems, property-count and contains constraints through Zod 4.6.3. Bedrock requires Node.js 20 or newer; Vertex requires Node.js 22 or newer to match their upstream SDKs. Other packages retain their runtime requirements.
- Updated dependencies
  - @zhivex-ai/core@1.16.1

## 0.5.17

### Patch Changes

- Harden the shared runtime and make its architectural boundaries explicit. File-backed generation caches now use private atomic hashed storage with bounded reads, safe cache-key canonicalization, and explicit authentication scopes; abort composition preserves reasons and supports cleanup; and circuit breakers cover streamed failures with per-model half-open probes.

  Add focused Core entrypoints, discriminated Beta capability profiles, provider-neutral resource dispatch, and generic callable adapters that retain every provider's modeled options. The SDK now owns the release-managed default model catalog, exposes explicit Beta and Experimental entrypoints, and machine-checks its curated relationship to Core exports.

- Updated dependencies
  - @zhivex-ai/core@1.7.0

## 0.5.16

### Patch Changes

- 748944f: Harden credentialed endpoints, uploads, response and stream bounds, cancellation, provider resource identifiers, agent persistence and approvals, gateway routing, React chat rendering, local CLI output, and release provenance verification.
- Updated dependencies [748944f]
  - @zhivex-ai/core@1.0.2

## 0.5.15

### Patch Changes

- Updated dependencies [63f9930]
- Updated dependencies [1150a70]
  - @zhivex-ai/core@1.0.0
