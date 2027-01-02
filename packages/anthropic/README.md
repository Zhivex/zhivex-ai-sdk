# @zhivex-ai/anthropic

Anthropic adapter for Zhivex AI SDK, with model-specific Claude thinking and tool controls.

On Node.js, API key and static bearer requests use the direct Messages transport. The provider loads native credential helpers when resolving refreshable credentials and the native client when you access `managedAgents`. The native SDK remains installed for those features and their TypeScript types.

## Claude Opus 5.6 and Sonnet 5.6

```ts
import { createAnthropic } from "@zhivex-ai/anthropic";
import { generateText } from "@zhivex-ai/core";

const anthropic = createAnthropic();
const result = await generateText({
  model: anthropic("claude-sonnet-5-6"), // or "claude-opus-5-6"
  prompt: "Explain the tradeoffs of a read replica in two sentences.",
  reasoning: { effort: "medium" },
  maxTokens: 2048
});
console.log(result.text);
```

Both models have a 1M-token context window and a 128K output limit. Adaptive thinking is always on. Omit effort for the provider default of `medium` or choose `low`, `medium`, `high`, `xhigh` or `max`. When migrating from Sonnet 5.5, replace `none` or `between_tools` with `low`. Omit manual budgets and sampling overrides.

- Keep the system prompt, tool definitions and previous messages unchanged, including empty signed thinking blocks. Pass the returned messages back in order. Editing the prefix can cause HTTP 400. For deliberate edits, review the consequences of `thinking.block_binding.prefix_mismatch_behavior: "drop_block"`.
- Use automatic tool choice or `none`. For computer use, declare `computer_toolset_20260801`. A Sonnet 5.5 advisor is incompatible with 5.6. Both models accept `fallbacks: "default"` on the direct API.
- Summaries arrive after reasoning. To show progress in a stream, use `providerOptions: { thinking: { type: "adaptive", display: "titles" } }`. The adapter adds the beta header. Read nonempty `thinking_delta` events from `provider-data`.
- Check `providerFinishReason` before using structured output. A `schema_enforcement_failed` response has `finishReason: "error"` and retains usage. Object helpers reject it. The adapter releases client tool calls only after `tool_use`, so an early stop cannot trigger a partial call.
- Opus 5.6 requires 30-day retention unless your organization qualifies for zero data retention. Fast mode is available for Opus 5.6 on Google Cloud. Check access and pricing before enabling it.

See the [Opus migration guide](https://platform.claude.com/docs/en/models/opus-5-6/migration-guide), [Sonnet migration guide](https://platform.claude.com/docs/en/models/sonnet-5-6/migration-guide) and [structured output changes](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/later-models).

## Claude Haiku 5.5

Use `createAnthropic()("claude-haiku-5-5")`. Haiku 5.5 is the latency/cost tier of the Claude 5.5 family: adaptive thinking with `reasoning.effort` (`low`–`max`, provider default `medium`), a 1M context window, and tiered prompt pricing (short prompts ≤100k tokens vs long prompts).

```ts
import { generateText } from "@zhivex-ai/core";
import { createAnthropic } from "@zhivex-ai/anthropic";

const result = await generateText({
  model: createAnthropic()("claude-haiku-5-5"),
  prompt: "Classify this ticket in one word.",
  reasoning: { effort: "low" },
  maxTokens: 1024,
});
console.log(result.text);
```

Local validation mirrors Sonnet 5.5 for adaptive/`effort`, non-default sampling, assistant prefill, and `computer_toolset_20260801`, with three Haiku-specific differences:

- `reasoning.effort: "none"` and `thinking.type: "disabled"` / `"between_tools"` are rejected (use a lower adaptive effort such as `"low"`).
- Forced tool choice (`required`, named tools, native `any`/`tool`) is allowed, matching the Claude API.
- Managed `providerOptions.fallbacks: "default"` is **not** supported: Haiku 5.5 can return `stop_reason: "refusal"` without a server-side fallback path.

Bound thinking (`display: "updates"`, `block_binding`) and native structured output are supported. The SDK catalog includes direct API short-tier and long-context (100k) multipliers; Bedrock lists `anthropic.claude-haiku-5-5`, and Vertex lists a host-only `claude-haiku-5-5` entry. Sources: [Haiku 5.5 overview](https://platform.claude.com/docs/en/models/haiku-5-5/overview), [migration guide](https://platform.claude.com/docs/en/models/haiku-5-5/migration-guide).

## Claude Sonnet 5.5

Sonnet 5.5 and its dated variants advertise `computerUse: true` through the shared agent capability helpers, matching support for `computer_toolset_20260801`.

Use `createAnthropic()("claude-sonnet-5-5")`. Adaptive thinking is on by default with API effort `high`; shared `reasoning.effort` accepts `low`, `medium`, `high`, `xhigh`, and `max`. Shared `reasoning.effort: "none"` maps to `thinking: { type: "between_tools" }`: it turns off up-front thinking, while progress between tools may still appear as signed thinking blocks. This is the model's lowest thinking setting, not a promise of no thinking blocks.

```ts
import { generateText } from "@zhivex-ai/core";
import { createAnthropic } from "@zhivex-ai/anthropic";

const result = await generateText({
  model: createAnthropic()("claude-sonnet-5-5"),
  prompt: "Reply with one short greeting.",
  reasoning: { effort: "none" },
  maxTokens: 1024,
});
console.log(result.text);
```

Alternatively, set `providerOptions.thinking: { type: "between_tools" }` with effort `low`, `medium`, or `high`. This mode takes no other thinking fields: `display`, `budget_tokens`, and `block_binding` are rejected, as are `xhigh`/`max` effort. Raw `thinking.disabled`, manual budgets, forced tool choice (`required`, named tools, native `any`/`tool`), assistant prefill, and non-default sampling controls fail locally before generation or streaming. Use automatic tools and native structured output for schemas. Sonnet 5 retains its existing disabled-thinking and forced-tool behavior.

With adaptive thinking, `display: "updates"` and `block_binding: { prefix_mismatch_behavior: "drop_block" }` use the corresponding beta headers. Generation preserves signed blocks and streaming exposes thinking/signature deltas as provider data. Replay returned history unchanged and append new turns: thinking is bound to the model, account, and conversation. With `between_tools`, binding controls are unavailable; applications editing history must remove affected thinking blocks themselves.

On the direct API, use `computer_toolset_20260801`; `computer_20250124` and `computer_20251124` are rejected. The toolset declaration omits `name`, and member calls/results retain `toolset_name`. A native `advisor_20260301` tool must select an Opus 5/5.5, Fable 5/5.1, Mythos 5/5.1, or Sonnet 5.5 advisor; rejected legacy pairings fail locally. `providerOptions.fallbacks: "default"` is accepted with its beta header. On-demand compaction uses the existing `compaction` option. Per-message effort and inline tool definitions do not yet have dedicated shared helpers.

The SDK-owned catalog includes direct API input/output and cache pricing; Vertex has a separate entry without inferred prices. This does not certify Bedrock or other hosts. The opt-in direct smoke covers text/usage, streaming, native JSON, a tool loop, and progress/binding controls with history replay:

```bash
ZHIVEX_SONNET55_LIVE=1 bun --env-file=.env run test:integration packages/anthropic/tests/sonnet55.integration.test.ts
```

Missing credentials skip these tests and do not constitute live certification. On September 28, 2026, all five checks passed against the direct API from the checkout, with a 1,024-token limit, no retries, a 45-second timeout and at most three tool-loop steps. This did not certify Vertex, Bedrock, installed packages, computer/advisor tools, server fallback or compaction. Sources: [Sonnet 5.5 specifications](https://platform.claude.com/docs/en/models/sonnet-5-5/overview), [breaking changes](https://platform.claude.com/docs/en/models/sonnet-5-5/whats-new-sonnet-5-5).

## Claude Opus 5.5

Use `createAnthropic()("claude-opus-5-5")`. Adaptive thinking is always on; omit thinking configuration or use `thinking.type: "adaptive"`. Supported reasoning efforts are `low`, `medium` (provider default), `high`, `xhigh`, and `max`. Disabling thinking, manual token budgets, and forced tool choice (`required` or a named tool, including native `any`/`tool`) fail locally. Use `auto` or `none` tool choice and native structured output for schema-constrained responses.

Progress between tools arrives in thinking blocks. Set `providerOptions.thinking.display: "updates"` to receive progress, and optionally `thinking.block_binding.prefix_mismatch_behavior: "drop_block"` when editing earlier context. The adapter adds the corresponding beta headers and preserves opaque thinking blocks in generation history; keep history append-only when replaying signatures.

On the direct API, replace `computer_20251124` with a generic `hostedTool` whose provider is `anthropic` and type is `computer_toolset_20260801`. The adapter emits the toolset without a `name` field. Your application must handle member tool calls, batch actions, and `toolset_name`; this does not install a computer executor. Old computer tool requests fail locally on Opus 5.5. Existing Opus 5 behavior is preserved.

See the official [Opus 5.5 overview](https://platform.claude.com/docs/en/models/opus-5-5/overview) and [breaking changes](https://platform.claude.com/docs/en/models/opus-5-5/whats-new-opus-5-5).

## Install

```bash
bun add @zhivex-ai/core @zhivex-ai/anthropic
```

## Authentication

`createAnthropic()` resolves the current Anthropic credential chain automatically. Existing
`ANTHROPIC_API_KEY` configurations continue to send `x-api-key`; `ANTHROPIC_AUTH_TOKEN` sends a
Bearer token. With neither variable set, the adapter resolves an explicit `profile`,
`ANTHROPIC_PROFILE`, the complete Workload Identity Federation environment, or the active Anthropic
profile. WIF and profile tokens are cached, refreshed before expiry, and force-refreshed once after a
`401` response.

```ts
// ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, a profile, or WIF environment.
const anthropic = createAnthropic();
```

For a personal or service-account API key that spans multiple workspaces, select the workspace with
`workspaceId` or `ANTHROPIC_WORKSPACE_ID`. A user profile is separate and opt-in per request: set
`providerOptions.userProfileId` to send the `anthropic-user-profile-id` header on Messages create.
The value is not a JSON body field. Omit it and the header is absent. The profile ID must be a
single printable line of 1–1024 characters. See
[Anthropic user profiles](https://platform.claude.com/docs/en/manage-claude/user-profiles).

```ts
const anthropic = createAnthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
  workspaceId: process.env.ANTHROPIC_WORKSPACE_ID
});
```

Long-running applications can rotate API keys without rebuilding the provider, or supply a custom
access-token provider with expiry metadata:

```ts
const anthropic = createAnthropic({
  apiKey: async () => secrets.get("anthropic-api-key")
});

const federatedAnthropic = createAnthropic({
  credentials: async ({ forceRefresh } = {}) => tokenBroker.getAnthropicToken({ forceRefresh })
});
```

Credential precedence matches Anthropic: explicit constructor authentication, environment API key or
auth token, explicit/named profile, federation environment, then the active profile. An explicit
`profile` suppresses ambient `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN`. API keys take precedence
over Bearer credentials when both are explicitly configured.

## API version

`createAnthropic()` sends `anthropic-version: 2023-06-01` unless you set `anthropicVersion`. That default is unchanged. `2023-06-01` remains a supported API version; Anthropic has not announced a deprecation for it.

```ts
const anthropic = createAnthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
  anthropicVersion: "2026-10-21"
});
```

Opt in to the October 21, 2026 Messages API with `anthropicVersion: "2026-10-21"`. On that version the adapter rejects the settings Anthropic returns as HTTP 400, before the request is sent:

- `temperature`, shared `topP`, `providerOptions.top_p`, and `providerOptions.top_k`, including `temperature: 1` and `top_p >= 0.99`
- a `document` block placed directly in an assistant message (user documents stay allowed; a document nested inside another block, such as a tool result, stays allowed)
- a non-empty `citations` array on a `text` block in a user message, including inside a `search_result` block (citations on assistant text, and `citations: { enabled: true }` on documents or search results, stay allowed)

Those failures are `UnsupportedFeatureError`, the same error used for other unsupported Claude sampling and prefill settings. The adapter does not drop the fields. Dropping `temperature` would silently sample at the API default of 1.0, and dropping a document or citation would discard caller content. Remove the setting, or keep `anthropicVersion` at `2023-06-01` when the request depends on it. Requests that omit the sampling parameters still sample at the API defaults, including temperature 1.0.

On `2026-10-21`, `model.capabilities.sampling.topP` is `false`. Stop sequences stay supported, and the rest of the capability object matches the same model on the default version. `temperature` and `top_k` are not shared sampling capabilities. The default version, an explicit `2023-06-01`, and any other version string still report `sampling.topP: true`.

Any other version string is forwarded as the header and keeps the `2023-06-01` validation rules. This package does not switch the default to `2026-10-21`.

`@anthropic-ai/sdk` is pinned at `1.3.0`. That client sends `anthropic-version: 2026-10-21` and an API key as `Authorization: Bearer` on its own requests. This adapter still builds Messages requests itself and still sends the configured version, default `2023-06-01`, with an API key in `x-api-key`. Managed Agents use the same client and the same header override. This adapter does not rewrite native managed-agent request bodies.

Amazon Bedrock Converse in `@zhivex-ai/bedrock` does not send this header. It keeps AWS Converse `inferenceConfig`. Anthropic's `2026-10-21` version on Bedrock exists only for Claude 4.7 and later, and only on the Messages API. A custom Messages transport built with `createAnthropicMessagesModel({ provider: "bedrock", anthropicVersion: "2026-10-21" })` gets the same local checks, and model ids older than Claude 4.7 are rejected for that version. Claude on Vertex stays on body field `anthropic_version: "vertex-2023-10-16"` and is not opted into `2026-10-21`.

See [Migrating to API version 2026-10-21](https://platform.claude.com/docs/en/api/migration-2026-10-21) and [API versions](https://platform.claude.com/docs/en/api/versioning).

## Claude Opus 5

```ts
import { generateText } from "@zhivex-ai/core";
import { createAnthropic } from "@zhivex-ai/anthropic";

const anthropic = createAnthropic({
  apiKey: process.env.ANTHROPIC_API_KEY
});

const result = await generateText({
  model: anthropic("claude-opus-5"),
  prompt: "Review this architecture and identify the highest-risk assumption.",
  maxTokens: 64_000,
  reasoning: {
    effort: "xhigh"
  }
});

console.log(result.text);
```

The model advertises the complete shared effort ladder: `none`, `low`, `medium`, `high`, `xhigh`, and
`max`. Omitting `reasoning` leaves Opus 5's default adaptive thinking untouched. `none` maps to
`thinking.disabled`; disabling thinking with `xhigh` or `max` is rejected before the network request.
Manual thinking budgets, non-default sampling, and assistant prefills are also rejected locally.

Native structured output is available through `generateObject()` and `streamObject()` across current
Claude families, including Opus 5, Sonnet 5, Fable/Mythos 5, Opus 4.6–4.8, Sonnet 4.5–4.6, and Haiku
4.5. The adapter maps the shared schema to `output_config.format` without a legacy beta header.

Provider-specific Opus 5 controls are typed:

```ts
const result = await generateText({
  model: anthropic("claude-opus-5"),
  prompt: "Run the task within the declared token budget.",
  maxTokens: 64_000,
  reasoning: { effort: "max" },
  providerOptions: {
    fallbacks: "default",
    output_config: {
      task_budget: {
        type: "tokens",
        total: 64_000,
        remaining: 48_000
      }
    },
    midConversationToolChanges: true
  }
});
```

The adapter automatically adds and composes the beta headers required for task budgets, managed or
explicit server-side fallbacks, mid-conversation tool changes, MCP, and Files API. Set
`providerOptions.speed = "fast"` only when Anthropic has enabled the premium fast-mode research preview
for the account; the adapter then adds `fast-mode-2026-02-01`.

Usage maps uncached input, cache reads, cache writes, output, thinking tokens, total tokens, and the
reported standard/fast speed. Unknown provider-native blocks—including fallback metadata—are preserved
as `provider-data`.

The package also supports current Claude families such as Claude Sonnet 5.6, Claude Opus 5.6, Claude Sonnet 5.5, Claude Haiku 5.5, Claude Opus 5.5, Claude Fable 5.1, Claude
Mythos 5.1, Claude Sonnet 5, and Claude Haiku 4.5, with model-specific capability validation. Models
that reject assistant-prefilled conversations fail locally before an API request is attempted.

Authenticated Anthropic requests and WIF token exchanges reject redirects so a `307` or `308` cannot
replay an API key, Bearer token, identity assertion, or prompt body to another origin. The adapter's
explicit `rawFetch` escape hatch remains uncredentialed.

Official references:

- [Claude Opus 5](https://platform.claude.com/docs/en/about-claude/models/whats-new-opus-5)
- [Effort](https://platform.claude.com/docs/en/build-with-claude/effort)
- [Thinking](https://platform.claude.com/docs/en/build-with-claude/thinking)
- [Structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)
- [Fast mode](https://platform.claude.com/docs/en/build-with-claude/fast-mode)
- [Authentication](https://platform.claude.com/docs/en/manage-claude/authentication)
- [Workload Identity Federation](https://platform.claude.com/docs/en/manage-claude/workload-identity-federation)

## Unknown models

Unrecognized model IDs keep their historical capabilities by default. Pass `unknownModelCapabilities: "conservative"` to limit them to text and streaming, `modelCapabilities` to declare verified features by model ID, and `warnOnUnknownModel: true` to log unrecognized IDs. A declaration can also enable `structuredOutput` for a new model. See [Unknown models](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/reference/PROVIDERS.md#unknown-models).

Repository and full documentation:

- <https://github.com/Zhivex/zhivex-ai-sdk>

## Claude Fable 5.1 and Mythos 5.1

`claude-fable-5-1` and `claude-mythos-5-1` use the existing adaptive-thinking, structured-output, and streaming mappings. Forced tools (`required` or a named tool, including raw `tool_choice`) are rejected before fetch. Use automatic tool choice or disable tools with `none`. Mythos 5.1 is invitation-only and is not included in catalog recommendations.

`providerOptions.thinking.display: "updates"` automatically adds `thinking-display-updates-2026-08-18`. The optional `thinking.block_binding.prefix_mismatch_behavior` accepts `error` or `drop_block` and adds `thinking-binding-controls-2026-08-01`. Keep conversations append-only when preserving thinking: changing earlier messages, system instructions, or tools can invalidate later blocks. The SDK never silently drops or rewrites those blocks; opt into upstream `drop_block` explicitly when needed and inspect the raw response for input transformations.

See [Anthropic's migration contract](https://platform.claude.com/docs/en/models/fable-5-1/whats-new-fable-5-1). Per-message effort and turn-scoped system-message metadata are not yet exposed as dedicated shared helpers.

## Reusing the Messages protocol for cloud hosts

`createAnthropicMessagesModel({ modelId, transport, provider, capabilities, anthropicVersion })` is an advanced adapter-building helper. It reuses Claude message, tool, reasoning, structured-output, and stream mapping without resolving direct Anthropic credentials. The `AnthropicMessagesTransport.send(body, signal, withMcpToolset, withFilesApi, betas)` callback owns authentication, routing, unsupported-feature checks, and HTTP status handling. Capability overrides are shallow; cloud hosts must constrain them to their own supported contract. Omit `anthropicVersion` to keep `2023-06-01` sampling and block rules. Pass `"2026-10-21"` only when the host sends that version. On Amazon Bedrock, pass it only for Claude 4.7 and later. Application code should use `createAnthropic()` for the direct API or `createVertex()` from `@zhivex-ai/vertex` for Claude on Google Cloud.

### Generation retries

Language-model generation and streaming startup validate HTTP failures inside the retry boundary. `maxRetries` applies to HTTP 408, 429 and 5xx responses, with bounded `Retry-After` waits. Other 4xx responses are not retried. Timeout and caller cancellation interrupt retry waits; successful stream bodies remain unread until consumption.

## On-demand compaction (Beta)

```ts
const model = anthropic("claude-opus-5");
const summary = await model.generate({
  messages: history,
  maxTokens: 4096,
  providerOptions: { compaction: { type: "summarize" } }
});
// Only replace the submitted prefix when a signed summary was returned.
if (summary.providerFinishReason === "compaction" && summary.messages[0]?.parts.length) {
  history = summary.messages;
}
```

The adapter automatically sends `compact-2026-09-04` for summarization and replay of a signed block. Keep the returned `provider-data` block, including its signature, unchanged and first in the non-system history. For background/keep-tail compaction, replace exactly the submitted prefix and retain later turns; preserve the same system/tools when relying on preserved thinking. A completed assistant turn can be summarized without being treated as an assistant prefill. No history is replaced automatically. Empty or refused summaries remain visible in `providerFinishReason`; retain the original history.

`compaction` cannot be combined with `context_management`, stop sequences, structured output, or forced tool choice. Optional `instructions` must be non-blank and at most 16,384 characters. Usage aggregates billed `usage.iterations` rather than the zero top-level counters of summary-only responses. Raw responses retain the provider breakdown. See [Anthropic compaction](https://platform.claude.com/docs/en/build-with-claude/compaction).

## Managed Agents (native Beta)

`createAnthropic(options).managedAgents` exposes the installed official SDK's `agents`, `environments`, and `sessions` resources, including session event streaming, pagination, cancellation via input events, and tool confirmations. Types and errors are native Anthropic SDK types. Zhivex supplies its existing credential chain, refresh handling, endpoint policy, and `managed-agents-2026-04-01` header. Automatic request retries are disabled; caller request options can explicitly opt in using the native SDK.

```ts
const native = anthropic.managedAgents;
const agent = await native.agents.create({
  name: "Support", model: "claude-opus-5", system: "Help with support requests.",
  tools: [{ type: "agent_toolset_20260401", default_config: { permission_policy: { type: "auto" } } }]
});
const session = await native.sessions.create({ agent: agent.id, environment_id: "env_existing" });
const events = await native.sessions.events.stream(session.id);
try {
  await native.sessions.events.send(session.id, { events: [{ type: "user.message", content: [{ type: "text", text: "Inspect the project" }] }] });
  for await (const event of events) {
    console.log(event); // evaluated_permission and evaluation are preserved
    if (event.type === "session.status_idle") break;
  }
} finally { events.controller.abort(); }
```

`auto` is a server decision and can execute a call without human review. Use `always_ask` when a human checkpoint is required. These resources run on Anthropic's platform and do not use Zhivex's local agent persistence or approval queues. The September certification additionally exercises a real managed session, automatic permission evaluation, a successful tool result, idle state, and cleanup; see the [scoped evidence report](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/maintainers/WEEKLY_PROVIDER_LIVE_2026_09_16.md). See [permission policies](https://platform.claude.com/docs/en/managed-agents/permission-policies).

## Message threads (explicit opt-in)

`anthropicThreadCreate()` and `anthropicThreadContinue(previousMessageId)` return
values for `providerOptions.thread`. They add the
`message-threads-2026-08-12` beta header in both generate and stream requests.
Normal requests do not create threads. The API version default is unchanged.

```ts
import { createAnthropic, anthropicThreadCreate, anthropicThreadContinue } from "@zhivex-ai/anthropic";
const model = createAnthropic()("claude-opus-5-5");
const first = await model.generate({
  messages: [{ role: "user", parts: [{ type: "text", text: "Remember this task." }] }],
  providerOptions: { thread: anthropicThreadCreate() }
});
const id = (first.rawResponse as { id: string }).id;
await model.generate({
  messages: [{ role: "user", parts: [{ type: "text", text: "Continue." }] }],
  providerOptions: { thread: anthropicThreadContinue(id) }
});
```

Continuation takes **only new messages**. Omit system messages and tools: the
server inherits them from creation. The caller owns history and the latest
response ID (`rawResponse.id`; streams emit an Anthropic `provider-data` event with
`{ type: "message-thread", messageId }` for continuation). Threads expire after 5 minutes of inactivity and are
deleted within 1 hour after last use. They are not ZDR or HIPAA eligible. On a
404, explicitly create a new thread with the full local history; these helpers
never replay, switch retention, or retry an expired conversation automatically.
See [Message threads](https://platform.claude.com/docs/en/build-with-claude/message-threads).

### November 2026 additions

Claude Fable 5.2 and Mythos 5.2 support adaptive thinking, binding controls, and fast mode without a fast-mode beta. Forced tools and older advisors are rejected. Use `computer_toolset_20260801` outside Bedrock. Keep conversation prefixes unchanged when replaying signed thinking; opt into `drop_block` explicitly if needed. Mythos requires provider verification; 30-day retention applies unless authorized otherwise.
