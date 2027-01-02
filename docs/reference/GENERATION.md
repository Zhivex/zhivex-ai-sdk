# Generation recipes

Text, structured output, streaming, reasoning, and HTTP response recipes.

[Documentation index](../README.md)

## Text Generation

```ts
import { generateText } from "@zhivex-ai/sdk";
import { createAnthropic } from "@zhivex-ai/anthropic";

const anthropic = createAnthropic({
  apiKey: process.env.ANTHROPIC_API_KEY
});

const result = await generateText({
  model: anthropic("claude-opus-5"),
  system: "Be concise and technical.",
  prompt: "Explain what a provider adapter does."
});

console.log(result.text);
```

`createAnthropic()` also supports zero-argument authentication through `ANTHROPIC_AUTH_TOKEN`, named
Anthropic profiles, or Workload Identity Federation. Multi-workspace personal/service-account keys use
`workspaceId` or `ANTHROPIC_WORKSPACE_ID`. Async `apiKey` providers are resolved before every request,
while `credentials` providers and WIF/profile tokens are cached, refreshed before expiry, and retried
once with a forced refresh after a `401`.

## Streaming

`streamText()` exposes both a text-only stream for simple UX flows and a lower-level event stream for advanced handling.

```ts
import { streamText } from "@zhivex-ai/sdk";
import { createOpenAI } from "@zhivex-ai/openai";

const openai = createOpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

const result = streamText({
  model: openai("gpt-4o-mini"),
  prompt: "Answer in two short sentences."
});

for await (const chunk of result.textStream) {
  process.stdout.write(chunk);
}

const final = await result.collect();
console.log(final.finishReason);
```

## Reasoning Configuration

Use the shared `reasoning` option when you want to control reasoning behavior without coupling your app to provider-specific request fields.

```ts
import { generateText } from "@zhivex-ai/sdk";
import { createOpenAI } from "@zhivex-ai/openai";

const openai = createOpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

const result = await generateText({
  model: openai("gpt-5"),
  prompt: "Compare BFS and DFS for pathfinding.",
  maxTokens: 600,
  reasoning: {
    effort: "high"
  }
});

console.log(result.text);
```

Provider compatibility for the common `reasoning` option:

- OpenAI: supports `effort`; GPT-5.6 adds `effort: "max"` and the Responses-only `mode` / `context` controls
- Azure OpenAI: supports `effort`
- OpenRouter: supports `effort` and `budgetTokens`; Claude 5.5 and 5.6 routes accept only `effort`
- Anthropic:
  - Claude Opus 5 supports `low`, `medium`, `high`, `xhigh`, and `max` effort, adaptive thinking by default, native structured output, files, a 1M-token context window, and up to 128K output tokens
  - omit `thinking` to use Opus 5's default adaptive thinking; `thinking.disabled` is valid only with `low`, `medium`, or `high`, and manual `thinking.enabled + budget_tokens` is rejected
  - Opus 5 accepts only default sampling (`temperature: 1`, `top_p >= 0.99`, and no `top_k`) and does not support assistant prefill
  - Opt-in `anthropicVersion: "2026-10-21"` rejects `temperature`, `top_p`, and `top_k` on every model, including those defaults, and reports `sampling.topP` as unsupported while stop sequences stay supported. The default header remains `2023-06-01`, which keeps the sampling rules above and still reports `sampling.topP: true`. See the [Anthropic adapter](../../packages/anthropic/README.md#api-version).
  - for `xhigh` and `max`, Anthropic recommends starting with `maxTokens: 64_000` and tuning with evals
  - `providerOptions.speed = "fast"` adds the required fast-mode beta header automatically; fast mode is a separately provisioned, premium-priced research preview
  - `providerOptions.fallbacks = "default"` enables Anthropic-managed refusal fallback; explicit fallback arrays remain available with up to three unique models
  - `providerOptions.output_config.task_budget` and `providerOptions.midConversationToolChanges` add their required beta headers automatically
  - Claude Sonnet 5 supports `effort`, adaptive thinking, files, and mid-conversation system messages
  - Claude Fable 5 and Claude Mythos 5 support `effort`; adaptive thinking is always on, so the adapter sends only `output_config.effort` for common reasoning requests
  - current Claude families expose native structured output through `output_config.format`; this includes Opus 5, Sonnet 5, Fable/Mythos 5, Opus 4.6–4.8, Sonnet 4.5–4.6, and Haiku 4.5
  - Claude Opus 4.6 and later, Claude Sonnet 4.6 and later, and Claude Fable/Mythos 5 reject assistant prefill locally
  - Claude Mythos 5 remains limited-availability upstream; use it only for approved Anthropic accounts
  - Claude Fable 5 server-side refusal fallback is available with `providerOptions.fallbacks`; the adapter adds the required `server-side-fallback-2026-06-01` beta header automatically
  - Claude Opus 4.7 and later, including Claude Opus 4.8, support `effort`; `budgetTokens` is rejected
  - Claude Opus 4.5, Claude Opus 4.6, and Claude Sonnet 4.6 support `effort`; integration checks use `effort` instead of deprecated undersized manual thinking budgets
  - Claude Haiku 5.5 uses adaptive thinking with `effort` (no `budgetTokens`, no `effort=none`/`between_tools`); computer toolsets are supported and managed `fallbacks=default` is rejected
  - Claude Haiku 4.5 supports extended thinking through `budgetTokens`; it does not use the modern `effort` mapping
  - `budgetTokens` remains available only on Anthropic models that still accept manual thinking
  - Claude Opus 5, Claude Opus 4.8, and Claude Opus 4.7 accept provider-specific `providerOptions.speed = "fast"` for fast mode
- Gemini and Vertex:
  - Gemini 3 models support `effort`
  - Gemini 2.5 and earlier models support `budgetTokens`
- Qwen:
  - supported on reasoning-capable model families such as `qwen3.8-flash`, `qwen3.8-max`, `qwen3.8-max-preview`, `qwen3.7-plus`, `qwen3.7-max`, `qwen-plus`, `qwen-turbo`, `qwq`, and `qwen3*`
  - production `qwen3.8-flash` and `qwen3.8-max` are hybrid and expose all seven shared efforts in Responses; Chat normalizes them to native `low`, `medium`, or `xhigh`, while `none` disables thinking
  - production and preview Chat requests preserve `reasoning_content`, reject simultaneous effort and budget controls, cap thinking budgets at 262144, and send `maxTokens` as `max_completion_tokens`
  - while Qwen 3.8 thinking is active, forced or named tool choices are rejected; production Flash and Max can use them after thinking is disabled
  - for structured output, check the [model and endpoint rules](./PROVIDERS.md#provider-compatibility) before choosing native Chat or prompted Responses
  - Qwen 3.8 automatic routing selects Chat for thinking budgets and native structured output. Hosted tools and response continuations require Responses. See the [Qwen4 controls](../../packages/qwen/README.md#qwen4-max) for video and output token limits.
  - older families retain the generic Responses mapping where shared `low` becomes Qwen `minimal`
- Kimi:
  - `kimi-k3`, `kimi-k3.1-pro`, and `kimi-k3.1-pro-highspeed` always reason and map `effort` `low`, `high`, and `max` to top-level `reasoning_effort`; other efforts are rejected. Upstream defaults to `max` when the field is omitted
  - those models accept `prompt_cache_options.ttl` `5m` or `1h` (`implicit` mode only). Omitting the option keeps the upstream 5-minute default
  - K2.6, K2.5, and legacy thinking models map to Kimi `thinking.enabled/disabled`; K2.7 Code uses preserved `thinking.enabled` with `keep: "all"`
  - K3 and K2.7 Code reject non-default `temperature`, `top_p`, `n`, `presence_penalty`, and `frequency_penalty` values
  - K3 maps shared `maxTokens` to `max_completion_tokens` and accepts values up to 1,048,576
  - `budgetTokens` is not supported in the common mapping
  - K3 supports `toolChoice: "required"`; selecting one specific tool remains incompatible with reasoning
  - K3, K2.7 Code, and K2.6 accept base64 or `ms://` image/video references; public HTTP(S) media URLs are rejected
- DeepSeek:
  - supported on `deepseek-v4-flash` and `deepseek-v4-pro`
  - `effort: "none"` disables thinking; `high` and `max` map directly to DeepSeek `reasoning_effort`
  - for compatibility with the shared contract, `low` and `medium` map to DeepSeek `high`, while `xhigh` maps to `max`
- Z.ai:
  - `glm-5.3` and `glm-5.3-flash` require thinking and accept `low`, `high`, or `max`; unsupported efforts and disabled thinking fail before network I/O
  - `glm-5.3-flash` accepts ordered image inputs as public HTTP(S) URLs, image Data URLs, or raw base64 normalized by the adapter; other Z.ai model IDs remain text-only
  - `glm-5.2` maps `none`/`minimal` to disabled thinking, `low`/`medium` to `high`, and `xhigh` to `max`
  - use the default general endpoint for pay-as-you-go access or `endpoint: "coding"` with Coding Plan credentials
  - leave `toolChoice` unset while thinking is enabled; explicit choices require non-thinking mode
  - `budgetTokens` is not supported in the common mapping
- Ollama:
  - shared reasoning is enabled for recognized Qwen 3/3.5, GPT-OSS, DeepSeek R1/v3.1, Gemma 4, and Muse Glimmer model IDs; custom models can use `providerOptions.think`
  - most recognized families preserve `low`, `medium`, `high`, and `max`; `none` maps to `think: false`
  - Muse Glimmer accepts `none`, `low`, `medium`, or `high`; `max` is rejected
  - GPT-OSS accepts only `low`, `medium`, or `high` and cannot disable thinking
  - returned thinking is preserved as provider data and replayed through multi-step tool loops
- Bedrock: not supported through the shared reasoning option

Claude Opus 5 production controls:

```ts
const result = await generateText({
  model: anthropic("claude-opus-5"),
  prompt: "Plan and review this migration.",
  maxTokens: 64_000,
  reasoning: { effort: "xhigh" },
  providerOptions: {
    fallbacks: "default",
    output_config: {
      task_budget: {
        type: "tokens",
        total: 64_000
      }
    },
    midConversationToolChanges: true
  }
});
```

Fast mode is opt-in: add `speed: "fast"` under `providerOptions` only after Anthropic enables the research preview for the account. The adapter composes and deduplicates the fast, task-budget, fallback, MCP, Files API, and mid-conversation beta headers. It also preserves fallback and other provider-native response blocks as `provider-data`.

Claude Fable 5 explicit refusal fallback:

```ts
const result = await generateText({
  model: anthropic("claude-fable-5"),
  prompt: "Help me assess this request.",
  reasoning: { effort: "high" },
  providerOptions: {
    fallbacks: [{ model: "claude-opus-4-8" }]
  }
});

console.log(result.providerFinishReason, result.text);
```

When a provider or model does not support the requested `reasoning` field, the SDK throws an explicit error instead of silently ignoring it. For the broader matrix, see [Provider compatibility](./PROVIDERS.md#provider-compatibility).

For Qwen, Kimi, DeepSeek, and Z.ai, the SDK also preserves provider reasoning state across multi-step loops by storing `reasoning_content` inside assistant `provider-data` parts and replaying it on subsequent requests when needed.

Gemini and Vertex `generateContent` models keep parts marked `thought: true` out of `text` and media. With `reasoning: { includeThoughts: true }` on Gemini 2.5 text models and Gemini 3 or later, `generateText()` and `streamText()` return text thoughts as `provider-data` of type `reasoning_summary`. Unrequested thoughts, intermediate thought images, and thoughts in grounded and media results are dropped. The summaries are for display and are not sent back to the model on later turns. `gemini-4-neon` and `gemini-helium` follow the same rules.

### Reading and hiding reasoning

In 1.x each adapter stores reasoning in its own `provider-data` shape. The experimental helpers in `@zhivex-ai/sdk/experimental` and `@zhivex-ai/core/experimental` give one read-only view of those shapes without changing stored messages.

```ts
import { createReasoningReader, getReasoning, getReasoningText, redactReasoning } from "@zhivex-ai/sdk/experimental";

console.log(getReasoningText(result.messages));
for (const block of getReasoning(result.messages.at(-1))) {
  console.log(block.provider, block.kind, block.text);
}

const reader = createReasoningReader();
for await (const event of stream.eventStream) {
  const reasoning = reader.read(event); // Pass every event so step boundaries are seen.
  if (reasoning?.text) process.stdout.write(reasoning.text);
}

const visible = redactReasoning(result);
const masked = redactReasoning(stream, { reasoning: "redact", policy });
```

- `getReasoning(message)` returns blocks with `provider`, `text`, `kind` (`"text"`, `"summary"`, or `"redacted"`), an optional `id`, and `partIndex`. Streamed fragments are merged, and reasoning that a provider repeats in the same step is counted once.
- `getReasoningText()` accepts one message or a list. `readReasoning()` reads a single part or event.
- Signatures and encrypted content are never returned. Opaque blocks have `kind: "redacted"` and empty text.
- Recognized shapes cover Chat Completions `reasoning_content`, Anthropic and Ollama thinking, Bedrock reasoning, Responses reasoning items, Vertex inline thinking, and Gemini and Vertex `generateContent` and interaction thoughts.

`redactReasoning()` is an optional reasoning channel applied after generation. It accepts messages, `generateText()`, `streamText()`, and agent results, agent state, and event or UI chunk streams. Pass `eventStream` for Runner streams.

| `reasoning` | Effect |
| --- | --- |
| `true` or `"hide"` (default) | Removes reasoning, including nested copies and reasoning log probabilities. |
| `"redact"` | Replaces readable reasoning with a `reasoning_content` part masked by `policy`, which defaults to the credential policy. Streams hold each block until it ends so split matches are masked. |
| `false` | Returns the input unchanged. |

Both active modes drop `rawResponse`. The input is not modified. Keep the original history on the server when a provider needs signed reasoning on later turns.

To apply the same channel during generation, set the experimental `reasoning` field of the `redaction` option. It is off by default and accepts `"hide"`, `"redact"`, or `false`. `"redact"` uses the policy of that `redaction` option. The other channels keep their usual defaults.

```ts
const result = await generateText({
  model,
  prompt,
  tools,
  maxSteps: 4,
  redaction: { policy, reasoning: "hide" }
});
```

- The channel works wherever `redaction` is accepted, including `generateText()`, `streamText()`, object generation, agents, the Runner, and the gateway.
- Only returned results and stream events are cleaned. The provider receives the original reasoning on every step of the tool loop. A later `generateText()` call that reuses the returned `messages` no longer has it.
- Lifecycle hooks such as `onModelStep` and `prepareStep`, tool execution context, guardrails, compaction, and telemetry see the original reasoning.
- Agents keep the original reasoning in their store and in Runner sessions. The returned `state`, including `state` inside `agent-run-finish`, is a cleaned copy. Resuming with that copy restores reasoning from the store when the revision and history still match. Without a store, resume continues without reasoning. Do not save the cleaned copy back to a store or session service.
- `streamLiveAgent()` has no `redaction` option, so this channel does not apply to live agents.
- The channel of the top-level run decides what a subagent's returned state shows. A channel set only on a subagent has no effect on the parent's output.

Limits: caller-supplied `providerOptions` and application metadata are left as they are. For untrusted clients, `projection: "public"` on the UI helpers removes all provider data, including reasoning; see [server-side chat](../SERVER_CHAT.md#public-projection).

## HTTP Responses and UI Streams

The SDK can convert streaming results into Web `Response` objects for server frameworks and edge runtimes.

```ts
import { streamText, toTextStreamResponse } from "@zhivex-ai/sdk";
import { createOpenAI } from "@zhivex-ai/openai";

const openai = createOpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

const result = streamText({
  model: openai("gpt-4o-mini"),
  prompt: "Stream a short answer."
});

return toTextStreamResponse(result);
```

For richer event payloads and UI-oriented transport:

```ts
import { streamText, toUIMessageStreamResponse } from "@zhivex-ai/sdk";
import { createOpenAI } from "@zhivex-ai/openai";

const openai = createOpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

const result = streamText({
  model: openai("gpt-4o-mini"),
  prompt: "Stream a short answer."
});

return toUIMessageStreamResponse(result);
```

Pass `projection: "public"` when the client is untrusted, and read client input
with `parseChatRequest()`. See [server-side chat](../SERVER_CHAT.md).

Existing AI SDK UI applications can keep `useChat` and their message reducer by
using the Beta `@zhivex-ai/react/compat` entrypoint. It certifies `ai` 7.x with
`@ai-sdk/react` 4.x, maps Zhivex events to the AI SDK UI v1 stream protocol, and
retains bounded parsing, abort propagation, safe errors, and redirect rejection.
See [AI SDK UI Compatibility](../AI_SDK_UI_COMPAT.md).

## Structured Output

Structured generation supports `native`, `prompted`, and `auto` modes. `native` should be preferred when the selected provider/model supports schema-constrained responses.

```ts
import { generateObject } from "@zhivex-ai/sdk";
import { createGemini } from "@zhivex-ai/gemini";
import { z } from "zod";

const gemini = createGemini({
  apiKey: process.env.GEMINI_API_KEY
});

const recipe = await generateObject({
  model: gemini("gemini-3.7-flash"),
  prompt: "Return JSON with title and servings.",
  mode: "native",
  schema: z.object({
    title: z.string(),
    servings: z.number()
  })
});

console.log(recipe.object);
console.log(recipe.objectMode);
```

### Typed output on generateText and streamText

`generateText()` and `streamText()` accept `output: Output.object({ schema })` or `output: Output.text()`, together with `tools` in the same call. The type of `result.output` comes from that option.

```ts
import { Output, generateText } from "@zhivex-ai/sdk";

const result = await generateText({
  model,
  prompt: "Return JSON with title and servings.",
  output: Output.object({ schema: z.object({ title: z.string(), servings: z.number() }) })
});

console.log(result.output?.servings); // number | undefined
```

`output` stays optional because a call paused for tool approval has no output. Its type remains `unknown` when the option is omitted, when the options are typed as `GenerateTextOptions`, or when `generateText<MyModel>()` fixes the type arguments explicitly.

### Standard Schema

`Output.object()`, `generateObject()`, `streamObject()`, `tool()`, `dynamicTool()`, `createAgent()`, and `new Agent()` accept [Standard Schema](https://standardschema.dev) validators, such as those from Valibot or ArkType, in addition to Zod. Zod schemas keep their existing behavior. No extra dependency is needed.

The model needs a JSON Schema. When the validator implements Standard JSON Schema, core reads it from `~standard.jsonSchema.input`. Otherwise pass `jsonSchema` next to the schema; omitting it throws `ValidationError`.

```ts
import { Output, generateText, tool } from "@zhivex-ai/sdk";

const orderJsonSchema = {
  type: "object",
  properties: { id: { type: "string" } },
  required: ["id"]
};

const lookup = tool({
  name: "lookup",
  schema: orderSchema, // any Standard Schema v1 validator
  jsonSchema: orderJsonSchema,
  execute: ({ id }) => ({ id, status: "shipped" })
});

const result = await generateText({
  model,
  prompt: "Describe order a1.",
  tools: { lookup },
  maxSteps: 3,
  output: Output.object({ schema: orderSchema, jsonSchema: orderJsonSchema })
});
```

- `execute` and the result receive the validator's output, including transforms. Asynchronous validators are supported.
- Recoverable tool input errors report each issue with code `"custom"` and its path.
- Core wraps the validator in a real Zod schema and stores that in `schema`. Its `parse()`, `safeParseAsync()`, and `z.toJSONSchema()` work, and existing schema types stay unchanged. Use the asynchronous methods when the validator is asynchronous.
- Define tools with `tool()` or `dynamicTool()`. A plain object passed in `tools` is not adapted.
- Agents accept Standard Schema in `outputSchema` and `contextSchema` through `createAgent()` or `new Agent()`. Pass `outputJsonSchema` when `outputSchema` cannot produce JSON Schema. `contextSchema` only validates and needs none. To use a plain definition object with `runAgent()`, wrap it in `createAgent()` first.
- The gateway infers `response.output` and accepts Standard Schema in `generateObject()` and `streamObject()`.
- The low-level `structuredOutput` option takes a Zod schema or the `schema` returned by `Output.object()`.

## Structured Output Streaming

```ts
import { streamObject } from "@zhivex-ai/sdk";
import { createOpenAI } from "@zhivex-ai/openai";
import { z } from "zod";

const openai = createOpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

const result = streamObject({
  model: openai("gpt-4o-mini"),
  prompt: "Return JSON with title and servings.",
  mode: "native",
  schema: z.object({
    title: z.string(),
    servings: z.number()
  })
});

for await (const partial of result.partialObjectStream) {
  console.log(partial);
}

const final = await result.collect();
console.log(final.object);
```

## Stream retention, context, and errors

Text, object generation, and agents accept `streamBuffer: { maxHistory, maxSubscriberQueue, replayOverflow }`. Full replay remains the default and fails beyond 4,096 retained events; explicitly use `replayOverflow: "drop-oldest"` for long responses with bounded tail replay. Active subscribers receive ordered events with backpressure, late subscribers receive the retained tail, and `collect()` returns the full result. For agents, also inspect the terminal status.

`streamText` can be consumed through `eventStream` or `textStream` without calling `collect()`. Internal generation failures are observed by Core, so ignoring `collect()` does not cause an unhandled promise rejection. `eventStream` still emits the terminal `error` event without a successful `finish`, and `collect()` still rejects with that error even when called later. Consumers of `textStream` that need failure details should also inspect `eventStream` or await `collect()`.

`streamText()` and `streamObject()` expose `cancel(reason?)` for cooperative cancellation. Text responses and UI responses built from a `streamText()` result forward HTTP body cancellation to that generation. SSE adapters pull one item at a time instead of draining the source; for custom iterables or agent/runner streams, pass `onCancel` to `toSSEStream()`, `toSSEResponse()` or the UI response helper to abort the application's controller. Cancelling a response does not wait for an uncooperative iterator, and code that ignores its abort signal can continue running. `streamObject()` emits `object-complete` only after validating the final JSON; repaired intermediate values remain `object-partial` events.

`generateText()` and `streamText()` check `abortSignal` between steps of a tool loop, including after resuming pending tool calls. Tool results that already completed still reach `onToolExecutionComplete`. The call then rejects with the signal's reason before preparing or dispatching the next model request, even when a custom model ignores the signal. If the loop had already ended, through `maxSteps` or `stopWhen`, the completed result is returned. `generateText()` leaves cancellation of the first model request to the adapter and still reports a response that arrives after cancellation to `onModelStep`; `streamText()` also checks before the first request and discards a response cancelled before that hook.

When `redaction` is enabled and leaves a step's text unchanged, `streamText().collect()` keeps the same part order and text `providerMetadata` as an unredacted stream. See [redaction on generateText and streamText](../GOVERNANCE.md#on-generatetext-and-streamtext).

`maxSteps` rejects non-positive, fractional, non-finite, or unsafe integers with `ValidationError`. Agent context schemas infer separate raw input and parsed output types, including Zod transforms and defaults. Operational errors including `ConflictError` and `ValidationError` are available directly from `@zhivex-ai/agents`.

`instanceof` checks against core error classes also recognize errors created by another installed copy of `@zhivex-ai/core`, for example when a package manager nests a second version under an adapter. Each core class carries a stable brand, and subclass relationships are preserved: a `ToolNotRegisteredError` from either copy is a `ValidationError`. Errors from older copies without the brand are recognized by `name` and their distinctive fields; classes without such fields, such as `ValidationError` and `ConflictError`, must also extend a `ZhivexAIError`. Subclasses defined outside core match their core ancestors across copies and keep exact `instanceof` identity for themselves. An older copy that performs the check itself still recognizes only its own errors.


## Finish events and truncated streams

`streamText()` emits one `finish` event for each model response and a final `finish` for the whole call, so a two-step tool loop produces three. The `scope` field tells them apart. `scope: "step"` carries that step's finish reason and usage. `scope: "operation"` is the last event of a successful call and carries the aggregated usage. Events emitted directly by an adapter have no `scope`.

```ts
for await (const event of result.eventStream) {
  if (event.type === "finish" && event.scope === "operation") {
    console.log(event.finishReason, event.usage);
  }
}
```

Agent and gateway streams carry the same field. `streamObject()` forwards the same events and emits `object-complete` after the operation `finish`. UI chunks from `toUIMessageStream()` do not include `scope`.

By default, a model stream that ends without a `finish` event is reported as `finishReason: "stop"`. Set `missingFinishMode: "error"` on `streamText()` or `streamObject()` to treat it as truncated:

```ts
const result = streamText({ model, prompt, missingFinishMode: "error" });
```

The call then fails with a `ParseError` through `eventStream` and `collect()`. Tool calls from the truncated step do not run and `onModelStep` is not called for it. If `abortSignal` was aborted, the call rejects with the abort reason. `generateText()` ignores this option, and agent runs and gateway requests do not expose it. The check relies on the adapter omitting `finish` when its response is cut short.

Several built-in adapters already reject a truncated stream in either mode. These include Azure OpenAI, OpenRouter, MiniMax, Kimi, Z.ai, Bedrock, the Responses route of Qwen, the Gemini route of Vertex, and the Chat Completions routes of OpenAI and xAI. Their own error reaches the caller unchanged, so a truncated stream can also surface as `ConfigurationError`, `ProviderToolCallError`, `ValidationError`, or `ProviderHTTPError`.

Chat Completions adapters emit `finish` only after the provider sends a finish reason. Usage received before that point does not complete the response, so a stream cut short after an early `usage` chunk is still treated as truncated.

A blocked prompt on Gemini or on the Gemini route of Vertex (`promptFeedback.blockReason` with no candidates) is a complete response. `generateText()` and `streamText()`, in either `missingFinishMode`, report `finishReason: "content-filter"`. Responses that end with a filtering reason such as `SAFETY` or `RECITATION` report the same value. See the [Gemini](../../packages/gemini/README.md#blocked-prompts-and-filtered-responses) and [Vertex](../../packages/vertex/README.md#generatecontent-tool-validation) READMEs for details.

## Deprecated generation aliases

These aliases keep working in 1.x and may be removed in 2.0.

| Deprecated | Use instead |
| --- | --- |
| `toolsContext: value` | `toolContext: { context: value }` |
| `stepNumber` in `prepareStep` (zero-based) | `step` (one-based), the same index the other lifecycle hooks receive |
| `inputSchema` in `tool()` | `schema` |

Without `stepOffset`, `stepNumber === 0` corresponds to `step === 1`. `step` includes `stepOffset`, which durable agent runs set when they resume. `dynamicTool()` keeps `inputSchema` as its only schema field.
