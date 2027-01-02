# @zhivex-ai/bedrock

## 2.4.0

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

## 2.3.1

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

## 2.3.0

### Minor Changes

- 916cf85: Support `global.anthropic.claude-opus-5-6` and `global.anthropic.claude-sonnet-5-6` on Converse. Preserve the order of signed stream parts and reject forced tool calls, disabled thinking and manual thinking budgets.

### Patch Changes

- Updated dependencies [916cf85]
  - @zhivex-ai/core@1.42.0

## 2.2.0

### Minor Changes

- 1d4a84f: Support US and global GLM 5.4 inference profiles, including reasoning effort validation and Converse mapping.

### Patch Changes

- Updated dependencies [1d4a84f]
  - @zhivex-ai/core@1.41.4

## 2.1.5

### Patch Changes

- 87d599e: Validate the effective model and messages after step preparation, including audio, reasoning and structured output. Preserve the last responding model in durable agent state. Bedrock Converse rejects conflicting model IDs and unsupported media and advertises reasoning only for mapped families.

  Gateway resolves capabilities per destination, keeps model selection and attempt reporting aligned, excludes tools from exact caching and accepts equivalent route bindings with reordered keys.
- Updated dependencies [87d599e]
  - @zhivex-ai/core@1.41.3

## 2.1.4

### Patch Changes

- 615ea14: Add GLM-5.4, Step 5, GPT-6.2 Sol, and Amazon Ergo route metadata and provider-specific capability profiles.
- Updated dependencies [c070a79]
  - @zhivex-ai/core@1.41.2

## 2.1.3

### Patch Changes

- Update production dependencies for WebSocket connections and the Anthropic, Bedrock, and Vertex adapters, including the ws fix for excessive buffering of automatic Pong responses.
- Updated dependencies
  - @zhivex-ai/core@1.40.1

## 2.1.2

### Patch Changes

- b4235b5: Raise the Amazon Bedrock runtime client floor to 3.1164.0.
- Add Claude Fable/Mythos 5.2, Gemini 4 Carbon, and Omni 1.2 Flash to the catalog.
  Validate Claude 5.2 forced tools, computer tools, and advisors; support bound
  thinking and fast mode. Apply Carbon reasoning and implicit-cache rules and
  Omni 1.2 Interactions duration validation. Record host-specific model IDs and
  current direct-provider prices without assigning them to partner hosts.

## 2.1.1

### Patch Changes

- 1baca38: Update the Bedrock runtime client to ^3.1157.0 and the Vertex AI platform client to ^7.7.0. Adapter capabilities and model defaults are unchanged. Live provider certification remains separate from offline compatibility validation.
- 938d483: Update the reviewed Bedrock runtime and Google authentication dependencies while
  preserving the existing provider interfaces. Consolidates the production
  dependency updates from PR #213 alongside the November provider alignment.
- Updated dependencies [938d483]
- Updated dependencies [e97ac3f]
  - @zhivex-ai/core@1.38.0

## 2.1.0

### Minor Changes

- 8e377e4: Accept `provider/model` strings, an OpenAI-compatible provider factory, and optional AI SDK loop controls (`stopWhen`, `prepareStep`, `activeTools`, `Output`, JSON Schema tools, and shared `topP` / `seed` / `stopSequences`) without changing existing call defaults. `stopWhen` without `maxSteps` uses a 20-step safety ceiling instead of one step or an unbounded loop. OpenAI family checks reject shared `topP` on models that already reject `top_p`, and warn-and-omit shared `seed` / `stopSequences` in both API modes. `Output.object` reads the final step. MCP stdio process-exit errors keep their code and message prefix and append a stderr tail that is redacted before it is truncated.

### Patch Changes

- Updated dependencies [8e377e4]
- Updated dependencies [7a8b754]
- Updated dependencies [f1ed0ce]
  - @zhivex-ai/core@1.36.0

## 2.0.8

### Patch Changes

- 387e15e: Gateway deployments authorize the registered region and endpoint. Credentialed provider fetches reject redirects and still load against published core 1.34.0. Gemini, DeepSeek, and Qwen file uploads reject bodies over 64 MiB before they are read. Qwen measures base64 uploads by decoded bytes. Meta streams cap tool-call state. The A2A server authenticates a JSON-RPC request before reading its body.
- Updated dependencies [e41524d]
- Updated dependencies [1a35b44]
- Updated dependencies [4b20b24]
- Updated dependencies [387e15e]
  - @zhivex-ai/core@1.35.0

## 2.0.7

### Patch Changes

- d3f6e4c: Retry Azure millisecond `retry-after` headers, and fix Bedrock Converse and Azure OpenAI production gaps: typed retries, stream termination, stop reasons, tool-choice history, reasoning round-trip, Entra token providers, deployment base models, Responses URLs, and verified catalog ids. Bedrock Converse reports agent support Tier B. The OpenAI-compatible Bedrock runtime and Azure OpenAI stay Tier A.
- d3f6e4c: Honor Bedrock and Azure reasoning requests that the adapters already map. Older Claude `effort: "none"` no longer enables a default thinking budget. Bedrock advertises adaptive `max` and OpenAI-compatible reasoning mode and context. Azure `providerOptions.baseModel` feeds reasoning validation when core calls `resolveCapabilities`. Core 1.30.1 does not, so those checks still use the deployments map.
- d3f6e4c: Fix the Bedrock OpenAI-compatible runtime against Mantle: streaming HTTP errors keep their status, forced tool choice uses the Responses shape, shared reasoning is sent, and code execution is no longer advertised.
- Updated dependencies [d3f6e4c]
- Updated dependencies [d3f6e4c]
- Updated dependencies [0e7c9f6]
  - @zhivex-ai/core@1.34.0

## 2.0.6

### Patch Changes

- 06fe4f7: Bump `@anthropic-ai/sdk` to 0.133.0, `@aws-sdk/client-bedrock-runtime` to ^3.1149.0, `@google-cloud/aiplatform` to ^7.5.0, and `google-auth-library` to ^11.2.0.

## 2.0.5

### Patch Changes

- 10bd4ee: Retry transient HTTP failures before language-model response consumption, honor deadlines during retry backoff, and release stream-opening resources on rejection. Preserve fragmented OpenRouter tool calls and final OpenRouter/Kimi token usage. Surface Bedrock Responses failures and truncation, and release streamed function calls only after successful completion.
- Updated dependencies [70c4fee]
- Updated dependencies [10bd4ee]
- Updated dependencies [10bd4ee]
  - @zhivex-ai/core@1.30.1

## 2.0.4

### Patch Changes

- 6f95dac: Update the WebSocket and Anthropic, Bedrock, and Vertex client dependencies while preserving the existing SDK API and supported runtimes.
- Updated dependencies [6ec00f8]
- Updated dependencies [0ea5598]
- Updated dependencies [6f95dac]
- Updated dependencies [fbbd7a1]
- Updated dependencies [b1645cf]
  - @zhivex-ai/core@1.30.0

## 2.0.3

### Patch Changes

- Updated dependencies [be12ce8]
- Updated dependencies [29ae47c]
- Updated dependencies [29ae47c]
- Updated dependencies [9e5715a]
- Updated dependencies [29ae47c]
  - @zhivex-ai/core@1.24.0

## 2.0.3-next.0

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.24.0-next.0

## 2.0.2

### Patch Changes

- Updated dependencies [f35fafe]
- Updated dependencies [4f51d78]
- Updated dependencies [e705a21]
  - @zhivex-ai/core@1.23.0

## 2.0.2-next.0

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.23.0-next.0

## 2.0.1

### Patch Changes

- Add focused Core agent, generation, provider-helper, and catalog entrypoints. Migrate the Agents root, SDK runtime/catalog, and provider helper imports away from the complete Core aggregation while preserving existing public exports. Qwen also uses the focused provider helpers while retaining its multimodal and realtime behavior.
  
  Separate agent, workflow, and artifact persistence backends and the file generation cache into internal modules without changing schemas, key formats, leases, approvals, or backend behavior. Keep the legacy Core catalog frozen and compatible.
  
  Modularize agent execution helpers and shared type domains behind compatible facades, preserving public signatures and run-view streaming.
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.19.0

## 2.0.0

### Major Changes

- Update provider dependencies and Zod to current stable releases. MCP output schemas now enforce uniqueItems, property-count and contains constraints through Zod 4.6.3. Bedrock requires Node.js 20 or newer; Vertex requires Node.js 22 or newer to match their upstream SDKs. Other packages retain their runtime requirements.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.16.1

## 1.0.2

### Patch Changes

- Harden the shared runtime and make its architectural boundaries explicit. File-backed generation caches now use private atomic hashed storage with bounded reads, safe cache-key canonicalization, and explicit authentication scopes; abort composition preserves reasons and supports cleanup; and circuit breakers cover streamed failures with per-model half-open probes.

  Add focused Core entrypoints, discriminated Beta capability profiles, provider-neutral resource dispatch, and generic callable adapters that retain every provider's modeled options. The SDK now owns the release-managed default model catalog, exposes explicit Beta and Experimental entrypoints, and machine-checks its curated relationship to Core exports.

- Updated dependencies
  - @zhivex-ai/core@1.7.0

## 1.0.1

### Patch Changes

- 748944f: Harden credentialed endpoints, uploads, response and stream bounds, cancellation, provider resource identifiers, agent persistence and approvals, gateway routing, React chat rendering, local CLI output, and release provenance verification.
- Updated dependencies [748944f]
  - @zhivex-ai/core@1.0.2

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

### Patch Changes

- Updated dependencies [63f9930]
- Updated dependencies [1150a70]
  - @zhivex-ai/core@1.0.0
