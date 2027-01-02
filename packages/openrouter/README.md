# @zhivex-ai/openrouter

OpenRouter adapter for Zhivex AI SDK.

## Install

```bash
bun add @zhivex-ai/sdk @zhivex-ai/openrouter
```

## Usage

```ts
import { generateText } from "@zhivex-ai/sdk";
import { createOpenRouter, openRouterWebSearchTool } from "@zhivex-ai/openrouter";

const openrouter = createOpenRouter({
  apiKey: process.env.OPENROUTER_API_KEY,
  appName: "my-zhivex-app",
  appURL: "https://example.com"
});

const result = await generateText({
  model: openrouter("openai/gpt-4o-mini"),
  prompt: "Summarize current TypeScript runtime news.",
  tools: {
    search: openRouterWebSearchTool({
      search_context_size: "medium"
    })
  }
});

console.log(result.text);
```

Current Meta routes can be selected without a provider-specific fork:

```ts
const spark = openrouter("meta/muse-spark-1.2");
const glimmer = openrouter("meta/muse-glimmer-30b");
```

Muse Spark 1.2 provides the hosted 1M-context route. Muse Glimmer 30B is the smaller open-weight agent model route. Both are represented in the shared model catalog with separate input, cached-input, and output rates; the selected OpenRouter endpoint remains the operational source of truth for availability and billing.

`createOpenRouter()` reads `OPENROUTER_API_KEY` and defaults to `https://openrouter.ai/api/v1`. `appName` and `appURL` populate OpenRouter's optional attribution headers.

The adapter supports streaming, callable tools, tool choice, native structured output, reasoning controls, vision, and OpenRouter web search. It does not expose embeddings, audio, files, remote MCP, approval requests, or provider-hosted code execution through the shared contract. Model-level support can be narrower than the adapter surface, so select a model that implements every requested capability.

Repository and full documentation:

- <https://github.com/Zhivex/zhivex-ai-sdk>

### Model capability profiles

Unrecognized language model IDs default to text and streaming support. Tools, vision,
native structured output and reasoning require a known provider profile or explicit
per-model declarations. Direct requests reject undeclared advanced features before
sending them to the provider. The model ID remains usable for ordinary text requests.

For a new model or a private deployment, declare only features verified for that route:

```ts
const provider = createOpenRouter({
  apiKey: process.env.OPENROUTER_API_KEY,
  modelCapabilities: {
    "private-model": { tools: true, toolChoice: true, structuredOutput: true },
  },
});
```

`unknownModelCapabilities: "legacy"` explicitly restores the historical optimistic
capabilities for unrecognized IDs during migration. Exact per-ID declarations take
precedence over the selected defaults; nested `agentCapabilities` declarations merge
with the profile. Known profiles keep their existing behavior.

OpenRouter web search is a host plugin capability, so `webSearch` and
`hostedWebSearch` remain enabled for unknown model IDs. Function tools and model
vision/native schema support are independent of that host capability. Registered
host profiles currently preserve the existing behavior for `openai/gpt-4o-mini`,
`meta/muse-spark-1.2`, `meta/muse-glimmer-30b`, and `meta/muse-spark-open`.
Muse Spark Open accepts reasoning efforts `low`, `medium`, `high`, and `xhigh`.
Reasoning is mandatory, so `none`, `minimal`, and `max` are rejected. The OpenRouter
models API does not list `parallel_tool_calls` for this id, so that request flag stays off.

## December routes

`anthropic/claude-opus-5.6` and `anthropic/claude-sonnet-5.6` support images, tools, streaming and native JSON schemas. Choose `low`, `medium`, `high`, `xhigh` or `max` for reasoning. Use automatic tool choice or `none`.

Use `openai/gpt-6.3-astra`, `deepseek/deepseek-v4.1-flash-1214`, `meta/muse-ember-1.1`, `qwen/qwen4-35b-a3b` or `qwen/qwen3.8-flash-next` for image input, tools and native schemas. Flash Next accepts reasoning budgets. The other four use model-specific effort levels. `minimax/minimax-m4` supports tools and JSON mode. Use prompted schemas on that route.

For images use `imageGenerationModel("google/gemini-nano-banana-3")` with a prompt and optional reference images. For text-to-music use `musicGenerationModel("google/lyria-4")` and `generateMusic`. The adapter assembles audio from the stream. See the [route inventory](https://openrouter.ai/api/v1/models).

## Additional catalog routes

These routes support image input, tools, tool choice and native JSON schemas. Their profiles were verified on January 1, 2027 against the [OpenRouter models API](https://openrouter.ai/api/v1/models) and each route's endpoint list.

| Route | Reasoning efforts |
| --- | --- |
| `openai/gpt-6.1-terra` | none, low, medium, high, xhigh, max |
| `openai/gpt-6.1-sol` | low, medium, high, xhigh, max |
| `anthropic/claude-sonnet-5.5` | low, medium, high, xhigh, max |
| `anthropic/claude-haiku-5.5` | none, low, medium, high, xhigh, max |
| `x-ai/grok-4.7` | low, medium, high, xhigh |
| `meta/muse-wonder` | minimal, low, medium, high, xhigh, max |
| `google/gemini-3.8-flash` | low, medium, high |

Some AWS endpoints for GPT-6.1 Sol and Claude 5.5 omit structured outputs. By default, OpenRouter [sends those requests to endpoints that support them](https://openrouter.ai/docs/guides/routing/provider-selection#default-parameter-preferences). If you restrict providers yourself, keep one that supports structured outputs. `parallel_tool_calls` stays off because most endpoints do not list it.

Claude 5.5 uses adaptive reasoning, so the adapter rejects `reasoning.budgetTokens` on both routes. Claude Sonnet 5.5 accepts only `auto` or `none` for tool choice. See the [Claude 5.5 migration guide](https://openrouter.ai/docs/cookbook/evaluate-and-optimize/model-migrations/claude-5-5).
