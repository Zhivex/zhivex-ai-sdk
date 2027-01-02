# @zhivex-ai/deepseek

DeepSeek V4 adapter for Zhivex AI SDK. It targets DeepSeek's OpenAI-compatible Chat Completions API at `https://api.deepseek.com`.

## Install

```bash
bun add @zhivex-ai/core @zhivex-ai/deepseek
```

## Usage

```ts
import { generateText, uploadFile } from "@zhivex-ai/core";
import { createDeepSeek } from "@zhivex-ai/deepseek";

const deepseek = createDeepSeek({
  apiKey: process.env.DEEPSEEK_API_KEY
});

const result = await generateText({
  model: deepseek("deepseek-v4-pro"),
  prompt: "Compare BFS and DFS for pathfinding.",
  reasoning: {
    effort: "high"
  }
});

console.log(result.text);

const image = await uploadFile({
  provider: deepseek,
  data: await Bun.file("chart.png").arrayBuffer(),
  mediaType: "image/png",
  filename: "chart.png",
  providerOptions: { expiresAfterSeconds: 3_600 }
});

const visualResult = await generateText({
  model: deepseek("deepseek-flash"),
  messages: [
    {
      role: "user",
      parts: [
        { type: "text", text: "Explain this chart." },
        { type: "file", data: image.name, mediaType: "image/png" }
      ]
    }
  ]
});

console.log(visualResult.text);
```

## Current models

The direct API serves V4.1 Flash as `deepseek-flash` (1M context, up to 384K output, native vision). The legacy IDs `deepseek-v4-flash` and `deepseek-v4-flash-vision-exp` are accepted aliases served by V4.1 Flash. `deepseek-v4-pro` remains available and does not accept images.

As verified on September 16, 2026, pricing varies by UTC time. Peak hours are Monday–Friday, 01:00–04:00 and 06:00–10:00 UTC; other hours are off-peak.

| Model | Cached input / 1M, peak / off-peak | Input / 1M, peak / off-peak | Output / 1M, peak / off-peak |
| --- | ---: | ---: | ---: |
| `deepseek-flash` | $0.006 / $0.003 | $0.30 / $0.15 | $1.20 / $0.60 |
| `deepseek-v4-pro` | $0.044 / $0.022 | $1.32 / $0.66 | $3.96 / $1.98 |

The SDK default catalog intentionally leaves these costs unknown: its single-rate entries cannot represent time-of-use billing. Supply an explicit pricing snapshot for your billing interval when valuing requests. See the [official models and pricing page](https://api-docs.deepseek.com/quick_start/pricing/). QwenCloud serves `deepseek-v4.1-flash` through a separate host; that route has its own pricing and validation boundary.

DeepSeek documents account-level concurrency limits of 2,500 requests for Flash and 500 for Pro. Limits apply to the account rather than to each API key. `providerOptions.user_id` can be used for workload isolation, but it must not contain personal or private user information.

## Capabilities

- text generation and streaming
- function tools, parallel tool calls, and `toolChoice`
- JSON object output through the shared structured-output API
- thinking and non-thinking modes on both V4 models
- automatic upstream context caching, including cached-input usage reporting
- preservation of `reasoning_content` across multi-step tool loops
- JPEG, PNG, GIF, and WebP input on `deepseek-flash` and its accepted aliases, inline, by external URL, or through Files API IDs
- typed Files API upload, list, get, and delete helpers with the documented 64 MiB upload ceiling and optional 1-hour to 30-day expiration

DeepSeek thinking defaults to enabled upstream. In the shared `reasoning` option, `effort: "none"` disables it, `high` and `max` map directly, `low` and `medium` map to `high`, and `xhigh` maps to `max`. Manual `budgetTokens` is not supported.

Thinking mode supports tool loops, but DeepSeek V4 does not accept an explicit `tool_choice` field in that mode. Leave `toolChoice` unset while thinking is enabled. To use `toolChoice: "none"`, `"required"`, or a specific function choice, first select non-thinking mode with `reasoning: { effort: "none" }`.

Official Chat Completions fields such as `user_id`, `logprobs`, and `top_logprobs` are available through `providerOptions`. Streaming chat logprobs are preserved as `provider-data` events, and FIM text-delta events expose optional normalized `logprobs`. The adapter validates the documented sampling, stop-sequence, function-count, and function-name limits locally. It rejects deprecated `user`, `frequency_penalty`, and `presence_penalty` fields instead of silently sending ineffective values. DeepSeek does not support sampling controls such as `temperature` or `top_p` while thinking is enabled; use `reasoning: { effort: "none" }` for non-thinking sampling.

DeepSeek's stable JSON mode guarantees a JSON object but does not enforce an arbitrary JSON Schema. For native `generateObject()` / `streamObject()` calls, the adapter automatically adds the required JSON instruction and the requested schema to the system prompt, then the SDK validates the returned object with Zod. Direct `providerOptions.response_format = { type: "json_object" }` requests also receive a generic JSON instruction when the conversation does not already contain one. Set a sufficient token limit; DeepSeek notes that JSON mode can occasionally return empty content.

Strict tool schemas are available as an opt-in Beta feature: pass `providerOptions: { strictTools: true }`. The adapter routes that request through DeepSeek's Beta endpoint automatically, marks every function as strict, and validates the documented subset locally before network I/O. Every object property must be required, every object must set `additionalProperties: false`, and string/array length constraints plus unsupported string formats are rejected with a typed validation error instead of an opaque upstream 400.

## Chat prefix completion

`providerOptions.prefix` appends the required assistant prefix and routes the request through the Beta endpoint automatically:

```ts
const prefixed = await generateText({
  model: deepseek("deepseek-v4-pro"),
  prompt: "Write an iterative binary search function in TypeScript.",
  reasoning: { effort: "none" },
  providerOptions: {
    prefix: {
      content: "```ts\n"
    },
    stop: "```"
  }
});

console.log(prefixed.text);
```

For thinking-mode prefix completion, `prefix.reasoningContent` can provide the optional reasoning prefix.

## FIM, models, balance, and files

The callable provider also exposes DeepSeek's provider-specific clients:

```ts
const fim = await deepseek.fim.generate({
  prompt: "function fib(value: number): number {\n",
  suffix: "\n}",
  maxTokens: 256
});

for await (const event of await deepseek.fim.stream({
  prompt: "const answer = ",
  maxTokens: 64
})) {
  if (event.type === "text-delta") {
    process.stdout.write(event.textDelta);
  }
}

const { models } = await deepseek.models.list();
const balance = await deepseek.balance.get();

console.log(fim.text, models, balance.isAvailable);
```

FIM uses the Beta `/completions` endpoint automatically and supports both `deepseek-v4-flash` and `deepseek-v4-pro` in non-thinking completion mode. The official sources currently disagree: the FIM reference enumerates Pro and the guide still mentions 4K, while the current pricing table lists FIM for both V4 models. Live validation confirmed both model IDs and a `max_tokens` value above 4,096, so `maxTokens` accepts any positive integer and the API enforces its current model ceiling. `models.list()` and `balance.get()` use the stable API.

This OpenAI Chat Completions adapter does not expose provider-hosted tools, remote MCP, hosted web search, embeddings, audio, or realtime sessions. Vision and Files support is model-dependent and available on `deepseek-flash` and its two legacy aliases. DeepSeek separately exposes web search through its Anthropic-compatible endpoint for supported agent integrations.

## Live validation

With a real DeepSeek key, run the opt-in extended integration suite from the repository root:

```bash
DEEPSEEK_EXTENDED_INTEGRATION=1 \
DEEPSEEK_API_KEY=... \
bun run test:integration:deepseek
```

It validates the shared text, streaming, thinking-mode tools, structured-output, reasoning, and chat-logprobs paths plus live model listing, balance lookup, FIM and FIM logprobs on both V4 models, chat prefix completion, and Beta strict tools in both thinking and non-thinking modes. `DEEPSEEK_BASE_URL` and `DEEPSEEK_BETA_BASE_URL` are optional endpoint overrides. A run without the opt-in flag or API key is skipped and does not count as live validation.

## Unknown models

Unrecognized model IDs keep their historical capabilities by default. Pass `unknownModelCapabilities: "conservative"` to limit them to text and streaming, `modelCapabilities` to declare verified features by model ID, and `warnOnUnknownModel: true` to log unrecognized IDs. See [Unknown models](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/reference/PROVIDERS.md#unknown-models).

Repository and full documentation:

- <https://github.com/Zhivex/zhivex-ai-sdk>


## Gateway tool history

The language adapter advertises `capabilities.toolHistory: "json"` for compatible
models. Chat Completions preserve multiple results in a tool message.
When the low-level model input sets `toolResultFormat: "envelope"`, callable tool
outputs use JSON `{ "output": value }` or `{ "error": { "message": "..." } }`,
so error state survives the string-only tool output protocol. Direct SDK calls
retain their existing raw output format by default. See the
[gateway history contract](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/packages/gateway/README.md#continuing-canonical-tool-history)
for routing, exclusions and the isolated-consumer verification command.

Portable gateway replay defaults to non-thinking mode and rejects explicit thinking
requests, because the accepted history has no provider-specific reasoning state.
Thinking-only models are excluded from the gateway history capability.

Generation and streaming startup share the combined timeout/caller signal with retry backoff, so expiration cancels pending waits before another provider request. Chat, FIM and client requests record `Retry-After` as `ProviderHTTPError.retryAfterMs` and honor it, up to 60 seconds, in retry waits.

## Search and Fetch

The provider exposes typed JSON clients through `search`:

```ts
import { createDeepSeek } from "@zhivex-ai/deepseek";
const deepseek = createDeepSeek();
const found = await deepseek.search.search({ query: "DeepSeek site:deepseek.com", count: 5, need_content: true });
const page = await deepseek.search.fetch({ url: "https://example.com/article" });
```

These call `/v1/tools/search` and `/v1/tools/fetch` using the same bearer key.
The search syntax and snake_case fields follow the provider contract; returned
results preserve scores, metadata, and Markdown content. Retry, timeout, and
abort controls use the existing client conventions. Search accepts 1–128 Unicode
characters and 1–50 results; fetch requires an HTTP(S) URL without credentials.
The service fetches the supplied page, not the local SDK process.

Each API costs $0.75 per 1,000 successful requests producing results/content;
empty searches, errors and timeouts are not billed. Account limits are 100 QPS
for search and 25 QPS for fetch (plus per-domain fetch limits). The client does
not impose an account-wide limiter. See [the official contract](https://api-docs.deepseek.com/guides/search/).
