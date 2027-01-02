# @zhivex-ai/vertex

## 2.1.0

### Minor Changes

- a607ecd: Stop returning `thought: true` parts as ordinary text or media. `reasoning.includeThoughts: true` now requests thought summaries from `generateContent`, which arrive as `provider-data` of type `reasoning_summary` and are omitted when history is replayed. Unrequested thoughts and intermediate thought images are dropped, and Vertex Live reports thoughts as `realtime-provider-data`.
- 38bd4af: Add the opt-in `unknownModelCapabilities: "conservative"` policy, per-model `modelCapabilities` declarations and the `warnOnUnknownModel` warning for language models. Azure OpenAI also accepts `capabilities` in each `deployments` entry, and Ollama maps shared reasoning for models declared with `reasoning: true`. The default behavior is unchanged.

### Patch Changes

- 6c409f6: Report blocked GenerateContent responses as `finishReason: "content-filter"`. Gemini now recognizes `promptFeedback.blockReason` and filtering reasons such as `SAFETY` and `RECITATION`, and a blocked prompt ends a stream with a `finish` event, so `missingFinishMode: "error"` no longer treats it as truncated. Grounded generation on Gemini and Vertex uses the same mapping. The Beta `@zhivex-ai/gemini/transport` entrypoint exports `normalizeGenerateContentFinish()`.
- c79af7c: Add the Beta `@zhivex-ai/gemini/transport` and `@zhivex-ai/gemini/profiles` entrypoints, which share the GenerateContent protocol and model facts between Gemini and Vertex. `@zhivex-ai/gemini/neon` and the root `usesGeminiThinkingLevel` and `geminiImageGenerationConfig` exports are deprecated aliases. Existing requests and responses are unchanged.
- 42a2270: Run xAI language models and Vertex Grok Responses on the shared `@zhivex-ai/openai/transport` engine. Requests, results and stored history are unchanged. Errors and warnings that used to name OpenAI now name `xai` or `vertex`, including `ProviderToolCallError.provider`; `diagnosticCode` and `reason` stay the same.
- Updated dependencies [0529abf]
- Updated dependencies [6c409f6]
- Updated dependencies [c79af7c]
- Updated dependencies [a607ecd]
- Updated dependencies [0f350c1]
- Updated dependencies [4540676]
- Updated dependencies [a5b9669]
- Updated dependencies [672ba9a]
- Updated dependencies [82479ce]
- Updated dependencies [5cde66f]
- Updated dependencies [26e7257]
- Updated dependencies [5d76e17]
- Updated dependencies [38bd4af]
  - @zhivex-ai/openai@0.22.0
  - @zhivex-ai/gemini@0.19.0
  - @zhivex-ai/core@1.45.0
  - @zhivex-ai/anthropic@0.18.0

## 2.0.0

### Major Changes

- e19043d: Vertex gRPC prediction streams now require an explicit installation of `@google-cloud/aiplatform@^7.10.1`. REST requests and Live WebSocket sessions work with the base installation. Starting a gRPC stream without the client raises a configuration error with installation instructions.

### Patch Changes

- ad1962a: Preserve `Retry-After` as `ProviderHTTPError.retryAfterMs` in the shared Chat Completions transport and in the DeepSeek, Meta, Vertex and xAI adapters. Adapter retries and Gateway backoff now honor the server-requested delay, and existing error messages stay the same.
- e19043d: Use the shared Core converter for tool inputs and native structured output. Providers that only convert schemas no longer declare their own Zod dependency. Gateway derives its schema type from the Core structured output contract. Applications that import Zod directly should declare it in their own dependencies.
- Updated dependencies [f784cf5]
- Updated dependencies [789e54b]
- Updated dependencies [27475ee]
- Updated dependencies [64d7ccb]
- Updated dependencies [4146b75]
- Updated dependencies [e19043d]
- Updated dependencies [fb72c67]
- Updated dependencies [def3a0d]
- Updated dependencies [ad1962a]
- Updated dependencies [bd3ae93]
- Updated dependencies [e19043d]
- Updated dependencies [dc8e9dc]
  - @zhivex-ai/core@1.44.0
  - @zhivex-ai/anthropic@0.17.1
  - @zhivex-ai/openai@0.21.1
  - @zhivex-ai/gemini@0.18.1

## 1.7.0

### Minor Changes

- 916cf85: Support Claude Opus 5.6 and Sonnet 5.6 with adaptive thinking, computer and browser toolsets, and streaming thinking titles. Opus 5.6 also accepts `speed: "fast"` on Google Cloud at premium rates.

### Patch Changes

- Updated dependencies [916cf85]
  - @zhivex-ai/core@1.42.0
  - @zhivex-ai/anthropic@0.17.0

## 1.6.0

### Minor Changes

- 38eb54f: Add Gemini Helium (`gemini-helium`) to Gemini and Vertex with five reasoning levels, automatic continuation for long responses, and catalog pricing and limits. Vertex supports Helium in `global` and `us`.

### Patch Changes

- Updated dependencies [38eb54f]
  - @zhivex-ai/gemini@0.18.0

## 1.5.1

### Patch Changes

- Updated dependencies [766380e]
  - @zhivex-ai/openai@0.21.0

## 1.5.0

### Minor Changes

- 1d4a84f: Add Gemini 4 Carbon reasoning, sampling and location checks. Support Nano Banana 3 on the global endpoint, preserving Vertex image output options alongside size and aspect ratio.

### Patch Changes

- Updated dependencies [1d4a84f]
- Updated dependencies [1d4a84f]
  - @zhivex-ai/core@1.41.4
  - @zhivex-ai/gemini@0.17.0

## 1.4.1

### Patch Changes

- Updated dependencies [c331ca4]
- Updated dependencies [87d599e]
  - @zhivex-ai/openai@0.20.0
  - @zhivex-ai/core@1.41.3

## 1.4.0

### Minor Changes

- 8367b5d: Support Gemini 4 Neon on Gemini and Vertex with four thinking levels, model-specific validation, and catalog pricing and limits. Follow long-decode continuations across GenerateContent and foreground Interactions, and expose Interaction checkpoints for explicit resumption.

### Patch Changes

- Updated dependencies [8367b5d]
  - @zhivex-ai/core@1.41.0
  - @zhivex-ai/gemini@0.16.0

## 1.3.7

### Patch Changes

- Updated dependencies [6d2bcb6]
  - @zhivex-ai/openai@0.19.0

## 1.3.6

### Patch Changes

- Update production dependencies for WebSocket connections and the Anthropic, Bedrock, and Vertex adapters, including the ws fix for excessive buffering of automatic Pong responses.
- Updated dependencies
  - @zhivex-ai/core@1.40.1
  - @zhivex-ai/anthropic@0.16.2

## 1.3.5

### Patch Changes

- Add Gemini 4 Hydrogen with low, medium, high, and xhigh reasoning on Gemini and Vertex, model-specific request validation, implicit-only caching, and Vertex global/us/eu location checks. Add catalog context/output limits and current Standard pricing with host-specific evidence and non-global Vertex pricing notes.
- Updated dependencies
- Updated dependencies [8f98ad7]
  - @zhivex-ai/gemini@0.15.1
  - @zhivex-ai/core@1.39.1

## 1.3.4

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.39.0
  - @zhivex-ai/gemini@0.15.0

## 1.3.3

### Patch Changes

- Add Claude Fable/Mythos 5.2, Gemini 4 Carbon, and Omni 1.2 Flash to the catalog.
  Validate Claude 5.2 forced tools, computer tools, and advisors; support bound
  thinking and fast mode. Apply Carbon reasoning and implicit-cache rules and
  Omni 1.2 Interactions duration validation. Record host-specific model IDs and
  current direct-provider prices without assigning them to partner hosts.
- Updated dependencies
- Updated dependencies [5abec43]
  - @zhivex-ai/anthropic@0.16.1
  - @zhivex-ai/gemini@0.14.2
  - @zhivex-ai/openai@0.18.2

## 1.3.2

### Patch Changes

- 1baca38: Update the Bedrock runtime client to ^3.1157.0 and the Vertex AI platform client to ^7.7.0. Adapter capabilities and model defaults are unchanged. Live provider certification remains separate from offline compatibility validation.
- 938d483: Update the reviewed Bedrock runtime and Google authentication dependencies while
  preserving the existing provider interfaces. Consolidates the production
  dependency updates from PR #213 alongside the November provider alignment.
- Updated dependencies [31041cd]
- Updated dependencies [938d483]
- Updated dependencies [e97ac3f]
  - @zhivex-ai/anthropic@0.16.0
  - @zhivex-ai/core@1.38.0
  - @zhivex-ai/gemini@0.14.1
  - @zhivex-ai/openai@0.18.1

## 1.3.1

### Patch Changes

- Updated dependencies [e3f4af2]
- Updated dependencies [e3f4af2]
  - @zhivex-ai/openai@0.18.0
  - @zhivex-ai/core@1.37.0

## 1.3.0

### Minor Changes

- 8e377e4: Accept `provider/model` strings, an OpenAI-compatible provider factory, and optional AI SDK loop controls (`stopWhen`, `prepareStep`, `activeTools`, `Output`, JSON Schema tools, and shared `topP` / `seed` / `stopSequences`) without changing existing call defaults. `stopWhen` without `maxSteps` uses a 20-step safety ceiling instead of one step or an unbounded loop. OpenAI family checks reject shared `topP` on models that already reject `top_p`, and warn-and-omit shared `seed` / `stopSequences` in both API modes. `Output.object` reads the final step. MCP stdio process-exit errors keep their code and message prefix and append a stderr tail that is redacted before it is truncated.

### Patch Changes

- f1ed0ce: Accept OpenAI prompt-cache TTL `"12h"` on Responses `prompt_cache_options` and explicit breakpoints, map `cache_write_tokens_details` into `usage.cacheWriteTokensDetails`, and price 12-hour writes at 2.5× the uncached input rate when that split is present. 30-minute writes and usage without a split keep the catalog cache-write rate. React chat state, realtime frames, AG-UI usage, trace-viewer steps, and agent span attributes keep the 30-minute and 12-hour counts. Anthropic Messages and Claude on Vertex accept an optional `userProfileId` and send it as the `anthropic-user-profile-id` header. These paths (OpenAI 12-hour prompt-cache TTL and the Anthropic `userProfileId` header) are covered by unit tests only; they were not exercised in the live certification of this release.
- d17c142: Reject non-string voice values before a request. These providers accept string voice names only, and string voices and defaults are unchanged.
- Updated dependencies [8e377e4]
- Updated dependencies [b246030]
- Updated dependencies [7a8b754]
- Updated dependencies [f1ed0ce]
- Updated dependencies [d17c142]
- Updated dependencies [d17c142]
  - @zhivex-ai/core@1.36.0
  - @zhivex-ai/openai@0.17.0
  - @zhivex-ai/anthropic@0.15.0
  - @zhivex-ai/gemini@0.14.0

## 1.2.10

### Patch Changes

- 387e15e: Gateway deployments authorize the registered region and endpoint. Credentialed provider fetches reject redirects and still load against published core 1.34.0. Gemini, DeepSeek, and Qwen file uploads reject bodies over 64 MiB before they are read. Qwen measures base64 uploads by decoded bytes. Meta streams cap tool-call state. The A2A server authenticates a JSON-RPC request before reading its body.
- Updated dependencies [e41524d]
- Updated dependencies [1a35b44]
- Updated dependencies [cb38034]
- Updated dependencies [4b20b24]
- Updated dependencies [387e15e]
  - @zhivex-ai/core@1.35.0
  - @zhivex-ai/openai@0.16.3
  - @zhivex-ai/gemini@0.13.2

## 1.2.9

### Patch Changes

- b5833e3: Add Gemini 4 Argon (`gemini-4-argon`) on the Gemini API and Vertex. Reasoning uses `thinkingLevel` with efforts low, medium, and high, and the catalog records the introductory token price through 2026-11-30.
- Updated dependencies [b5833e3]
- Updated dependencies [b5833e3]
- Updated dependencies [56b07bf]
  - @zhivex-ai/gemini@0.13.1
  - @zhivex-ai/core@1.33.0

## 1.2.8

### Patch Changes

- 06fe4f7: Bump `@anthropic-ai/sdk` to 0.133.0, `@aws-sdk/client-bedrock-runtime` to ^3.1149.0, `@google-cloud/aiplatform` to ^7.5.0, and `google-auth-library` to ^11.2.0.
- Updated dependencies [06fe4f7]
- Updated dependencies [0979b26]
- Updated dependencies [06fe4f7]
  - @zhivex-ai/anthropic@0.14.1
  - @zhivex-ai/openai@0.16.1

## 1.2.7

### Patch Changes

- Updated dependencies [19dfe07]
  - @zhivex-ai/anthropic@0.14.0

## 1.2.6

### Patch Changes

- Updated dependencies [69bd0d9]
  - @zhivex-ai/openai@0.16.0

## 1.2.5

### Patch Changes

- Updated dependencies [d0a4d08]
- Updated dependencies [21ac5a2]
  - @zhivex-ai/core@1.31.0
  - @zhivex-ai/openai@0.15.0

## 1.2.4

### Patch Changes

- 6f95dac: Update the WebSocket and Anthropic, Bedrock, and Vertex client dependencies while preserving the existing SDK API and supported runtimes.
- Updated dependencies [6ec00f8]
- Updated dependencies [0ea5598]
- Updated dependencies [6f95dac]
- Updated dependencies [fbbd7a1]
- Updated dependencies [b1645cf]
  - @zhivex-ai/core@1.30.0
  - @zhivex-ai/anthropic@0.13.2
  - @zhivex-ai/openai@0.14.1

## 1.2.3

### Patch Changes

- Centralize OpenAI family request policy and use conservative capability defaults for unknown language model IDs. Add explicit legacy migration and per-model capability declarations, and reject undeclared advanced requests before sending them to OpenAI or OpenRouter.
  
  Preserve JSON-object versus native JSON-schema controls and declared raw formats. xAI and Vertex supply host-owned capability declarations to their OpenAI transport delegates.
- Updated dependencies
  - @zhivex-ai/openai@0.14.0

## 1.2.2

### Patch Changes

- e9b7fc8: Support Claude Sonnet 5.5 with typed between-tools thinking, shared none-effort mapping, progress/binding controls, default server fallback, and local validation of incompatible thinking, forced tools, computer tools, and advisor pairings. Preserve Sonnet 5 behavior and opaque conversation history.
  
  Expose Sonnet 5.5 thinking controls and computer/browser toolsets on Vertex with host-specific beta transport. Add separate Anthropic and Vertex catalog entries, verified direct API token/cache pricing, migration documentation, regression coverage, and an opt-in direct API smoke.
- Updated dependencies [e9b7fc8]
  - @zhivex-ai/anthropic@0.13.0

## 1.2.1

### Patch Changes

- abbe1c1: Preserve caller cancellation reasons and timeout errors while reading Vertex GenerateContent streams instead of converting them into truncated tool-response errors.

## 1.2.0

### Minor Changes

- Expose existing Google hosted-tool helpers from Gemini and Vertex through a focused Core compatibility bridge. Existing Core and SDK imports preserve their function identities and wire formats.

### Patch Changes

- Validate GenerateContent tool calls against the terminal provider state before exposing executable calls. Reject malformed, truncated, duplicate-ID and unfinished responses with sanitized typed errors. Generate collision-safe tool IDs across chunks and retained history, preserve thought signatures and final usage, and release streamed response bodies on early termination.
- Updated dependencies
- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.27.0
  - @zhivex-ai/openai@0.13.7

## 1.1.2

### Patch Changes

- Updated dependencies [be12ce8]
- Updated dependencies [29ae47c]
- Updated dependencies [29ae47c]
- Updated dependencies [9e5715a]
- Updated dependencies [29ae47c]
  - @zhivex-ai/core@1.24.0
  - @zhivex-ai/anthropic@0.12.3
  - @zhivex-ai/openai@0.13.6

## 1.1.2-next.0

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.24.0-next.0
  - @zhivex-ai/anthropic@0.12.3-next.0
  - @zhivex-ai/openai@0.13.6-next.0

## 1.1.1

### Patch Changes

- e3f1444: Preserve Responses function results named apply_patch, shell, or computer. Select native output protocols from explicit call/result metadata rather than tool names, reject conflicting metadata, and retain receipt payloads across persisted and stateless continuations.
  
  Remove the obsolete Vertex Responses tool-name workaround so canonical call/result names remain consistent.
- Updated dependencies [f35fafe]
- Updated dependencies [4f51d78]
- Updated dependencies [e705a21]
- Updated dependencies [e3f1444]
  - @zhivex-ai/core@1.23.0
  - @zhivex-ai/openai@0.13.5
  - @zhivex-ai/anthropic@0.12.2

## 1.1.1-next.1

### Patch Changes

- Preserve Responses function results named apply_patch, shell, or computer. Select native output protocols from explicit call/result metadata rather than tool names, reject conflicting metadata, and retain receipt payloads across persisted and stateless continuations.
  
  Remove the obsolete Vertex Responses tool-name workaround so canonical call/result names remain consistent.
- Updated dependencies
  - @zhivex-ai/openai@0.13.5-next.1

## 1.1.1-next.0

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.23.0-next.0
  - @zhivex-ai/anthropic@0.12.2-next.0
  - @zhivex-ai/openai@0.13.5-next.0

## 1.1.0

### Minor Changes

- Add the optional context-cache expiration update contract and implement Vertex cache PATCH with explicit field masks, expiry validation, retries and deadlines.
- Support Claude browser toolset declarations and preserve toolset identity in generated/streamed calls and replayed results. Allow native browser result blocks through the shared Anthropic transport. Vertex enables the browser toolset only on supported models.
- Expose source-backed model lifecycle metadata and expand the SDK Vertex catalog to partner chat and specialized models. Enable supported Claude native tools on Vertex, prompt-cache TTL validation and session affinity, while rejecting unsupported image/document sources and beta features locally.

  Enable Vertex-supported automatic Claude compaction and context editing with body beta flags and strategy validation; keep direct-only on-demand compaction rejected.

  Add a dedicated claude.countTokens client with native Claude message blocks, tools and system inputs, OAuth/location guards, bounded responses and normalized input-token counts.
- Support Gemini 3.5 Transcribe with native language hints, vocabulary, timestamps, diarization and formatting configuration. Preserve complete transcript text and typed native word/speaker details. Add the synchronous model to the Vertex catalog and reject incompatible configuration and Live-model use in the synchronous factory.

  Support the dedicated Live Transcribe model with text-only setup, recognition options, replaceable interim hypotheses, final user transcripts and audio-stream-end/mute handling. Add its catalog entry and reject unsupported conversation controls.
- Add native endpoints.rawPredict and endpoints.streamRawPredict clients for arbitrary text/binary HTTP payloads, bounded binary responses, cancellable streaming and deployed-model response metadata.

  Add endpoints.directRawPredict for serialized gRPC request/response messages over Vertex's REST bridge, including base64 encoding and bounded decoding.

  Expose endpoints.explain with native configuration overrides, predictions and per-instance explanations.

  Expose endpoints.directPredict with typed native REST tensors, precision-preserving 64-bit integer fields and bounded responses.

  Add bidirectional endpoints.streamDirectPredict and endpoints.streamDirectRawPredict using the official Google gRPC client, with cancellation, bounded responses and typed tensor conversion.

  Keep bidirectional gRPC cancellation and deadlines responsive while synchronous input sources continuously supply messages.

  Expose the separate bidirectional streamingPredict and streamingRawPredict RPCs with the same bounded, cancellable tensor and byte contracts.

  Expose serverStreamingPredict with a single typed tensor request, streamed tensor responses, cumulative limits and cancellation.

  Support publisher model resources on serverStreamingPredict and preserve unescaped resource identifiers in gRPC protobuf requests.
- Expose gemini.countTokens with mapped messages, system instructions, tools and native generation configuration. Return validated token and billable-character counts, with bounded retries and request deadlines.
- Add `responsesModel()` for Grok on Vertex/global with Google authentication,
  streaming, function tool loops and native structured output. Preserve Vertex
  provider-data and stateless history; reject unsupported storage, continuation,
  hosted-tool and reasoning controls. Reuse the internal OpenAI Responses transport
  without inheriting its provider-specific API defaults.
- Add optional local previousEvents history to Vertex Interactions resume, restoring
  partial tool arguments and duplicate-call guards without re-emitting previously
  consumed output. Export VertexInteractionResumeInput and validate history/cursor
  consistency before issuing requests.
- Support multimodalembedding@001 text and image embeddings through the unified embedding factory. Add a native multimodalEmbeddings client for combined text/image/video requests, preserving video segment timestamps and individual vectors. Include the model in the Vertex catalog.
- Correct Vertex jurisdictional US/EU hosts, Gemini Embedding 2 multimodal requests, and native batchPredictionJobs lifecycle with Cloud Storage and BigQuery input/output. Resolve full cache/job resource names correctly and support prediction against self-deployed endpoint resources. Vertex batch jobs require bearer credentials; Gemini Developer API files and inline batch requests are rejected locally.

  Resolve publisher/model selectors for partner batches and raw prediction. Retry transient batch HTTP errors inside the retry boundary, preserving cancellation and nonretryable error behavior.

  Fix Vertex Live setup to send the full project/location/publisher model resource instead of the Gemini Developer API models path.

  Decode Vertex Live native toolCall.functionCalls events, preserving IDs for correlated tool responses and rejecting malformed or duplicate calls.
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
- Add a native `virtualTryOn.generate()` client with named person/product images,
  inline and GCS input, masks and native options, normalized image output and
  filtering reasons. Include Virtual Try-On in the Vertex catalog and reject
  routing this specialized model through Gemini generation factories.

### Patch Changes

- Honor HTTP retries and deadline-bound backoff for transcription, speech generation and speech stream setup without replaying partially consumed audio streams.
- Bound HTTP credential acquisition by the request abort signal and deadline. Tokens arriving after cancellation no longer trigger an outbound request.
- Reject conflicting batch fileName/inputConfig sources and incomplete BigQuery input table URIs before creating a job.
- Map context-cache kmsKeyName configuration into the native encryptionSpec object. Reject malformed key names and conflicting encryption aliases; preserve native encryptionSpec input.
- Reject conflicting context-cache expiry fields and native options that override dedicated cache inputs. Preserve other provider options, including encryption configuration.
- Accept publisher-prefixed Google model IDs when creating context caches without duplicating the publisher path. Preserve fully qualified model resources.
- Honor explicitly configured HTTP retries for cache creation and deletion, bounded by the request deadline. Preserve delete 204 success and 404 errors.
- Retry transient HTTP errors when reading or listing context caches, respecting the overall request deadline and preserving pagination.
- Convert callable tool schemas to the supported Vertex parameter schema before sending requests. Strip unsupported JSON Schema metadata and additionalProperties recursively, preventing HTTP 400 errors during agent tool calls while retaining local input validation.
- Stop advertising inherited chat-only operations on transcription and speech adapters. Reject dedicated Transcribe and Live Translate models in language and grounded-language factories with guidance to use their audio factory instead.
- Reject Google embedding responses that do not match requested dimensions and
  Google/E5 batches with inconsistent vector lengths, including split requests.
- Reject malformed embedding token counts and unsafe aggregate totals rather than returning invalid usage to consumers. Apply safe-integer validation to Google and E5 responses.
- Honor retryable HTTP statuses for Gemini generation and initial streaming requests. Bound backoff by the request deadline and release timeout resources on streaming setup failure. Never replay a stream after partial output.
- Map unified reasoning controls for Vertex GLM 4.7, 5 and 5.2 to the documented
  enable_thinking template option. The none effort disables thinking; low, medium
  and high enable it without claiming distinct effort levels.
- Return normalized token usage from grounded generation and retry retryable HTTP errors within the request deadline.
- Correct Imagen output MIME mapping to `parameters.outputOptions.mimeType` and
  send canonical Vertex generation parameters without redundant snake-case aliases.
  Preserve native JPEG compression options, reject conflicting output formats,
  and reject unsupported reference-image input instead of silently dropping it.
- Include credential acquisition in the Vertex Live transport connection deadline and prevent late credentials from opening sockets after cancellation.
- Implement explicit interruption of Vertex Live conversation generation through manual activity signals. Require automatic activity detection to be disabled and reject the operation for the dedicated translation model.
- Surface Live response interruptions and clear interrupted transcript accumulation. Parse native GoAway protobuf durations into milliseconds so clients can act on impending connection closure.
- Pass the previous session configuration to realtime update callbacks. Vertex Live now updates instructions through system client content instead of resending setup, and rejects immutable configuration changes before sending them.
- Expose realtime tool-call cancellation events with correlated IDs. Vertex maps native cancellation messages; callback sessions suppress cancelled call replays and reject late results locally while retaining the connection. Live agents propagate per-call cancellation to approval waits and tool execution through an optional session signal, retaining indeterminate durable claims when effects may still be running. This does not undo local tool side effects.
- Send Live translation configuration inside generationConfig, matching Google's native WebSocket contract. Reject unsupported explicit source-language selection instead of sending an unrecognized sourceLanguageCode field. Request AUDIO and TEXT when output transcription is enabled, and support input muting to signal audioStreamEnd for translation sessions.

  Enforce the documented global region for dedicated Live Translate models, with the existing custom baseURL override preserved.
- Send Live visual frames through the native realtimeInput.mediaChunks field. The previous media field was a client-SDK argument rather than a valid WebSocket field and caused the service to close the session.
- Send store:false explicitly for Lyria 3 Clip interactions and reject store:true
  locally, matching the verified Vertex route restriction. Keep storage options
  for other models and agents unchanged.
- Validate Google Maps coordinate ranges and finite values, and reject non-boolean widget configuration before sending a request.
- Honor configured HTTP retries and deadline-bound backoff for native image, music, video generation and video operation polling. Poll retries preserve the existing operation.
- Separate MiniMax M2's leading inline thinking envelope from answer text in
  generation and streaming, fixing native structured output. Preserve the envelope
  as Vertex provider data and restore it in subsequent assistant history. Reject
  incomplete or oversized envelopes without altering other models or deployments.
- Reject partner batch creation on the unsupported global endpoint with an actionable regional configuration error before making a request.
- Separate Jamba JSON mode from unverified native JSON-schema output and reject streaming tool requests. Reject the unsupported Mistral safe_prompt option on managed Vertex routes while preserving custom deployed endpoint options.
- Honor configured HTTP retries and bound backoff by the deadline for native Vertex prediction and operation polling methods.
- Keep the native prediction action selector out of generated request bodies and reject provider options that override dedicated inputs or operation identity. Explicit raw bodies remain unchanged.
- Share the authenticated Node/Bun WebSocket transport through core. Vertex Live now connects with OAuth headers without a custom factory; Qwen reuses the same implementation. Keep browser transport selection separate, disable redirects, and handle handshake cancellation/timeout errors without unhandled socket events.
- Allow Gemini to answer after a forced Vertex tool call completes, while preserving explicit tool disabling. Correct the Kimi Thinking publisher identifier and DeepSeek OCR capability flags. Keep the earlier Kimi publisher spelling as a normalized alias.

  Enable documented DeepSeek R1-0528 function calling and disable the reasoning flag for Grok non-reasoning variants. Add the Vertex-hosted Grok catalog entries with explicit Grok 4.1 retirement metadata.
- Updated dependencies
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
  - @zhivex-ai/anthropic@0.12.0

## 1.0.2

### Patch Changes

- Add focused Core agent, generation, provider-helper, and catalog entrypoints. Migrate the Agents root, SDK runtime/catalog, and provider helper imports away from the complete Core aggregation while preserving existing public exports. Qwen also uses the focused provider helpers while retaining its multimodal and realtime behavior.

  Separate agent, workflow, and artifact persistence backends and the file generation cache into internal modules without changing schemas, key formats, leases, approvals, or backend behavior. Keep the legacy Core catalog frozen and compatible.

  Modularize agent execution helpers and shared type domains behind compatible facades, preserving public signatures and run-view streaming.
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.19.0
  - @zhivex-ai/anthropic@0.11.1

## 1.0.1

### Patch Changes

- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.18.0
  - @zhivex-ai/anthropic@0.11.0

## 1.0.0

### Major Changes

- Update provider dependencies and Zod to current stable releases. MCP output schemas now enforce uniqueItems, property-count and contains constraints through Zod 4.6.3. Bedrock requires Node.js 20 or newer; Vertex requires Node.js 22 or newer to match their upstream SDKs. Other packages retain their runtime requirements.

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.16.1
  - @zhivex-ai/anthropic@0.10.2

## 0.11.0

### Minor Changes

- 744dec7: Support Claude on Vertex with Google bearer authentication, Anthropic publisher routing, text, client tools, streaming, reasoning, and native structured output on supported models. Reuse Anthropic message mapping through an explicit host transport factory and reject direct-API-only features.

  Keep the Vertex package, factory, and provider identity. Add validated explicit publisher resources to raw prediction, limit raw prediction capabilities to their actual contract, and correct Model Garden coverage documentation. Add separate Vertex Claude catalog entries without inheriting direct Anthropic pricing or recommendations.

### Patch Changes

- Updated dependencies [744dec7]
- Updated dependencies [744dec7]
- Updated dependencies [744dec7]
  - @zhivex-ai/anthropic@0.10.0
  - @zhivex-ai/core@1.12.0

## 0.10.1

### Patch Changes

- Refresh the release-managed model catalog for September 2026, including Astra, Claude 5.1, Gemini 3.8, Muse Spark 1.3, Lyria 3.5, and Qwen. Preserve the frozen core compatibility snapshot and historical retired Kimi entries while removing retired-model recommendations.

  Route OpenAI/Azure Astra through Responses by default and validate its request controls. Add explicit Azure Responses mode for opaque deployment names and normalize Responses reasoning and named tool choice. Validate Gemini 3.8 sampling/prefill/reasoning, recognize Qwen Max/Flash snapshots and Ollama Qwen 3.8, and reject forced tool choices for Claude 5.1. Add typed Claude progress-display and thinking-binding controls with automatic beta headers.

  Catalog additions and offline regression coverage do not imply authenticated model availability or complete parity with every new upstream protocol.

## 0.10.0

### Minor Changes

- 2efba2f: Add first-class support and catalog coverage for Gemini 3.7 Flash, Gemini 3.5 Transcribe and Transcribe Live, Gemini Omni 1.1 Flash, Grok 4.6, and DeepSeek V4 Flash Vision Exp with Files API. Enforce current model-specific reasoning and realtime contracts, and restore the configured Qwen realtime frame-size limit on Bun 1.4.

## 0.9.5

### Patch Changes

- Harden the shared runtime and make its architectural boundaries explicit. File-backed generation caches now use private atomic hashed storage with bounded reads, safe cache-key canonicalization, and explicit authentication scopes; abort composition preserves reasons and supports cleanup; and circuit breakers cover streamed failures with per-model half-open probes.

  Add focused Core entrypoints, discriminated Beta capability profiles, provider-neutral resource dispatch, and generic callable adapters that retain every provider's modeled options. The SDK now owns the release-managed default model catalog, exposes explicit Beta and Experimental entrypoints, and machine-checks its curated relationship to Core exports.

- Updated dependencies
  - @zhivex-ai/core@1.7.0

## 0.9.4

### Patch Changes

- fc64a26: Promote the shared realtime and live-agent contract to Stable. Harden session
  lifecycle, browser transport and frame encoding, tool-call deduplication,
  post-tool continuation, cancellation, durable idempotency, memory context, and
  fail-closed approvals. Correct provider capability claims and Google/Qwen Live
  protocol handling, and add deterministic installed-package plus live
  Gemini/Qwen/OpenAI certification gates.
- Updated dependencies [fc64a26]
  - @zhivex-ai/core@1.4.0

## 0.9.3

### Patch Changes

- Harden durable subagent recovery, file-store revision CAS, supervised approvals, ledger redaction, artifact integrity, authenticated redirects, provider diagnostics, remote-media policies, Formula tool names, local CLI exports, and release artifact trust boundaries.
- Updated dependencies [888bf99]
- Updated dependencies
  - @zhivex-ai/core@1.1.2

## 0.9.2

### Patch Changes

- 4188b59: Map Gemini GenerateContent usage metadata into the shared token usage contract for generated and streamed responses.
- Updated dependencies [4188b59]
- Updated dependencies [4188b59]
  - @zhivex-ai/core@1.1.0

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
