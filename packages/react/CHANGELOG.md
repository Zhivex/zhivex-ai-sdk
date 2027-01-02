# @zhivex-ai/react

## Unreleased

### Breaking Changes

- Chat activity `step-finish` entries now use `UIAgentStepSummary` (`index`, `status`, and optional timestamps, token usage, and `error.message`). Request messages, provider options, response text, and tool results are no longer present on that activity entry.

### Patch Changes

- Chat usage merges keep a cache-write lifetime split only when every write in the group is consistent. A later finish with unsplit writes omits `cacheWriteTokensDetails`. Realtime frames omit a split that does not match `cacheWriteTokens`.

## 0.11.0

### Minor Changes

- a5b9669: Adopt normalized reasoning, the public UI projection, and stable chat and approval error codes in the React, AI SDK compatibility, and AG-UI adapters. Reasoning display and projection are opt-in.

### Patch Changes

- Updated dependencies [0f350c1]
- Updated dependencies [4540676]
- Updated dependencies [a5b9669]
- Updated dependencies [672ba9a]
- Updated dependencies [5cde66f]
- Updated dependencies [26e7257]
  - @zhivex-ai/core@1.45.0

## 0.10.1

### Patch Changes

- 871f9e2: Load Core runtime helpers through focused subpaths in `@zhivex-ai/ag-ui` and `@zhivex-ai/react/compat` instead of the full `@zhivex-ai/core` entrypoint.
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

## 0.10.0

### Minor Changes

- a1a4d1e: Add an opt-in AG-UI 1.0 stream adapter and a server-side client approval gate that resumes runs through the existing control-plane approval API. The gate is process-local, caps approval history, rejects unsafe JSON pointer segments, and resumes in the run's stored scope. Add React useObject for streaming structured output and useApproval for those client decisions. Object streams stop when an unterminated SSE event exceeds the size cap.

### Patch Changes

- 7a8b754: Keep a cache-write lifetime split only when every write in a React or budget merge is consistent, so merged usage stays on the catalog write rate. `estimateTokenCost` clamps cache tokens that exceed input with or without a lifetime split, and prices the split only when it matches the clamped write count. Chat Completions ignore `prompt_cache_options.ttl` `"12h"` and warn once.
- f1ed0ce: Accept OpenAI prompt-cache TTL `"12h"` on Responses `prompt_cache_options` and explicit breakpoints, map `cache_write_tokens_details` into `usage.cacheWriteTokensDetails`, and price 12-hour writes at 2.5× the uncached input rate when that split is present. 30-minute writes and usage without a split keep the catalog cache-write rate. React chat state, realtime frames, AG-UI usage, trace-viewer steps, and agent span attributes keep the 30-minute and 12-hour counts. Anthropic Messages and Claude on Vertex accept an optional `userProfileId` and send it as the `anthropic-user-profile-id` header. These paths (OpenAI 12-hour prompt-cache TTL and the Anthropic `userProfileId` header) are covered by unit tests only; they were not exercised in the live certification of this release.
- Updated dependencies [8e377e4]
- Updated dependencies [7a8b754]
- Updated dependencies [f1ed0ce]
  - @zhivex-ai/core@1.36.0

## 0.9.0

### Minor Changes

- 4b20b24: Reject duplicate tool-call IDs before approval or execution, and keep each approval decision on its own call. UI streams omit terminal agent run state unless `includeAgentRunFinish` is set, and `agent-step-finish` chunks are status summaries. This is a breaking default for `toUIMessageStream`, `toUIMessageStreamResponse`, and `toUIAgentStreamResponse`. React chat activity uses the same step summary.
  
  Workflow state must match the authenticated user, and a supplied session or workflow id must match too. Persisted workflow steps take a 15-minute execution claim that the owner renews every 5 minutes. A lost renewal fails that owner without writing its terminal state. The claim, each renewal, and the terminal state advance the workflow record revision. Runner approval resumes compare-and-swap the loaded session revision, so a losing resume cannot execute the approved tool. Memory, SQLite, file, and PostgreSQL idempotency claims no longer overwrite an existing run id, and a failed key write does not leave the new run behind.
  
  `toUIMessageStreamResponse`, `toUIAgentStreamResponse`, and `toUIRunnerStreamResponse` accept `includeAgentRunFinish` and forward it. The default remains off.

### Patch Changes

- Updated dependencies [e41524d]
- Updated dependencies [1a35b44]
- Updated dependencies [4b20b24]
- Updated dependencies [387e15e]
  - @zhivex-ai/core@1.35.0

## 0.8.1

### Patch Changes

- 7c89f38: Preserve agent lifecycle activity and run-view updates when maxSteps is explicitly "unlimited", while retaining numeric limits and rejecting malformed values.

## 0.8.0

### Minor Changes

- d0a4d08: Allow explicit JSON-safe `maxSteps: "unlimited"` in generation and agent runs, including streaming, resume, state and run-view events. Numeric defaults and independent finite operation/budget limits are preserved. Consumers of maxSteps in state and events must narrow the number/string union before arithmetic; older SDK readers must be upgraded before enabling unlimited persisted runs. Clarify existing optional run-policy timeout semantics without adding or relaxing request/tool timeouts.

### Patch Changes

- Updated dependencies [d0a4d08]
- Updated dependencies [21ac5a2]
  - @zhivex-ai/core@1.31.0

## 0.7.1

### Patch Changes

- 10bd4ee: Restrict realtime relay events to public fields, including nested execution summaries, so raw provider metadata and internal tool arguments remain on the server.
- Updated dependencies [70c4fee]
- Updated dependencies [10bd4ee]
- Updated dependencies [10bd4ee]
  - @zhivex-ai/core@1.30.1

## 0.7.0

### Minor Changes

- 4598c5f: Add observable, awaitable remote cancellation while preserving legacy transport cancellation. Add external snapshot presentation and opaque review callbacks using the existing chat controller and components.
  
  Keep external runtime activity and reviews in explicit grid rows between the transcript and error/composer, independent of optional header, execution, or error panels.

### Patch Changes

- Updated dependencies [6ec00f8]
- Updated dependencies [0ea5598]
- Updated dependencies [6f95dac]
- Updated dependencies [fbbd7a1]
- Updated dependencies [b1645cf]
  - @zhivex-ai/core@1.30.0

## 0.6.2

### Patch Changes

- Updated dependencies [be12ce8]
- Updated dependencies [29ae47c]
- Updated dependencies [29ae47c]
- Updated dependencies [9e5715a]
- Updated dependencies [29ae47c]
  - @zhivex-ai/core@1.24.0

## 0.6.2-next.0

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.24.0-next.0

## 0.6.1

### Patch Changes

- Updated dependencies [f35fafe]
- Updated dependencies [4f51d78]
- Updated dependencies [e705a21]
  - @zhivex-ai/core@1.23.0

## 0.6.1-next.0

### Patch Changes

- Updated dependencies
  - @zhivex-ai/core@1.23.0-next.0

## 0.6.0

### Minor Changes

- Add model-aware React media inputs and video rendering, bounded agent execution summaries and hierarchy, and an optional browser realtime voice hook with PCM audio and a server-owned WebSocket relay. Expose optional realtime interruption and implement Qwen response cancellation. Keep provider credentials and tool execution on the server.
  
  Fix resumed tool approvals so the original tool card completes and the final response remains an assistant message. Include a runnable Qwen Omni/voice example and browser regression coverage for uploads, approvals, replay, microphone capture and interruption.
  
  Refresh chat spacing, composer focus, responsive prompt cards and agent status badges while preserving theme tokens. Modernize the example's voice controls with explicit microphone state, surfaced action errors and a keyboard alternative. Request PCM output in the voice example and avoid idle provider cancellation when only local playback needs clearing.

### Patch Changes

- Updated dependencies
- Updated dependencies
  - @zhivex-ai/core@1.19.0

## 0.5.0

### Minor Changes

- Add opt-in cursor replay with authenticated server-side in-memory buffering, bounded native reconnect attempts and explicit background cancellation. Coalesce streaming deltas and avoid duplicate reducer work. Add optional Markdown and variable-height virtualized message entrypoints, plus cancellable attachment preparation, upload adapters, previews, progress, retries and consistent accept validation. Prevent a Stop click from becoming an unintended submit when the button changes state. Add an application-owned AI SDK UI reconnect handler, a runnable Next.js replay example, a reducer benchmark, and Chromium end-to-end coverage.
- Add sendMessageWithResult and ChatSendResult while preserving the legacy send return contracts. Restore unedited drafts after failed or stopped sends, retain attachments until successful completion, preserve files added during a request, and prevent duplicate Composer submissions. Preserve buffered partial output on transport failure.

## 0.4.0

### Minor Changes

- 26947d9: Add the Beta `@zhivex-ai/react/compat` entrypoint for AI SDK UI v7 interoperability. It includes bidirectional `UIMessage` adapters, bounded request parsing, AI SDK UI v1 stream responses, a secure `useChat` transport with abort and approval propagation, versioned protocol fixtures, and an explicit part compatibility matrix.

### Patch Changes

- Updated dependencies [ed84fd9]
  - @zhivex-ai/core@1.11.0

## 0.3.0

### Minor Changes

- Upgrade the ready-made chat with multimodal attachments, starter prompts, run progress, grouped tool execution, message actions and statuses, approval reasons, safe error presentation, explicit themes, compact density, improved accessibility, and a more polished responsive visual system.

## 0.2.2

### Patch Changes

- Harden durable subagent recovery, file-store revision CAS, supervised approvals, ledger redaction, artifact integrity, authenticated redirects, provider diagnostics, remote-media policies, Formula tool names, local CLI exports, and release artifact trust boundaries.
- Updated dependencies [888bf99]
- Updated dependencies
  - @zhivex-ai/core@1.1.2

## 0.2.1

### Patch Changes

- Serialize binary audio safely in the default fetch transport and restore stopped user-message status when reloading a request.

## 0.2.0

### Minor Changes

- ec9a323: Add server-safe package subpaths, multimodal chat input, controlled sessions,
  batched streaming updates, bounded activity, explicit stopped messages,
  public-safe transport errors, respectful auto-follow, accessible completion
  announcements, and browser interaction coverage.

### Patch Changes

- Updated dependencies [4188b59]
- Updated dependencies [4188b59]
  - @zhivex-ai/core@1.1.0

## 0.1.1

### Patch Changes

- 748944f: Harden credentialed endpoints, uploads, response and stream bounds, cancellation, provider resource identifiers, agent persistence and approvals, gateway routing, React chat rendering, local CLI output, and release provenance verification.
- Updated dependencies [748944f]
  - @zhivex-ai/core@1.0.2

## 0.1.0

### Minor Changes

- 63f9930: Add the first Zhivex React chat package with headless state, fetch/SSE transport, accessible customizable components, and Runner-aware UI streaming.

### Patch Changes

- Updated dependencies [63f9930]
- Updated dependencies [1150a70]
  - @zhivex-ai/core@1.0.0
