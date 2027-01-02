# @zhivex-ai/openai

OpenAI adapter for Zhivex AI SDK.

## GPT-6.3 Astra

Use `createOpenAI()("gpt-6.3-astra")` for [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra). Responses is the default for generation, streaming, native structured output and tools. For text without tools, `providerOptions.apiMode: "chat"` selects Chat Completions. The adapter sends `maxTokens` as `max_completion_tokens` in Chat.

Choose `low`, `medium`, `high`, `xhigh` or `max` for `reasoning.effort`, or omit it. When [migrating from 6.2](https://developers.openai.com/api/docs/guides/latest-model?model=gpt-6.3-astra), remove Pro mode and omit the service tier or use `service_tier: "fast"`. The adapter rejects Pro, Ultrafast, temperature, top-p and log probability controls before dispatch.

- For [audio input](https://developers.openai.com/api/docs/guides/audio-understanding), pass `user([audioPart({ data: bytes, mediaType: "audio/wav" }), textPart("Describe the clip.")])` in `messages`. Use a file part with an audio MIME type and an uploaded file ID in `data` for stored audio. For raw mono PCM16, set `providerMetadata.sampleRate` on the audio part to the rate in Hz (8,000–48,000). Output is text.
- For [hosted video](https://developers.openai.com/api/docs/guides/tools-video-understanding), pass a user file part with `mediaType: "video/mp4"` and the uploaded file ID in `data`. Include `hostedTool({ name: "video_read", provider: "openai", type: "video_read", config: { execution: "server" } })` in `tools`. The adapter maps the reference to `input_video_reference`.
- For [persistent reasoning](https://developers.openai.com/api/docs/guides/persistent-reasoning) (beta), pass `providerOptions.reasoning.experimental.persistent.deadline: "24h"`, include `hostedTool({ name: "clock", provider: "openai", type: "clock" })` and omit effort. The adapter forwards these options. Applications manage request timeouts and background polling.

## GPT-6.2 Astra and Sol

Use `createOpenAI()("gpt-6.2-astra")` or `createOpenAI()("gpt-6.2-sol")`. Both models accept text and images and return text. They default to the Responses API for streaming, native structured output, and tools, including hosted web search, computer use, and the Multi-agent beta. Set `providerOptions.apiMode: "chat"` for Chat Completions requests without tool calls.

Both models accept reasoning efforts `low`, `medium`, `high`, `xhigh`, and `max`. Leave the effort unset to use the provider default. OpenAI rejects custom `temperature`, `top_p`, and log probabilities on these models.

Both have a 1,050,000-token context window, with limits of 922,000 input tokens and 128,000 output tokens. The SDK catalog records the following Standard rates in USD per million tokens.

| Model | Input | Cached input | Cache write (30 minutes) | Output |
| --- | ---: | ---: | ---: | ---: |
| GPT-6.2 Astra | $8 | $0.40 | $10 | $40 |
| GPT-6.2 Sol | $2 | $0.10 | $2.50 | $10 |

Above 272,000 input tokens, the input and cache rates double and the output rate increases by 50% for the whole request. Responses also supports 12-hour cache writes and the `ultrafast` service tier. See the [Astra model page](https://developers.openai.com/api/docs/models/gpt-6.2-astra), [Sol model page](https://developers.openai.com/api/docs/models/gpt-6.2-sol), and [pricing](https://developers.openai.com/api/docs/pricing).

## GPT-6.1 Sol, GPT-6.1 Terra, GPT-6 Sol, and GPT-6 Luna

Use `createOpenAI()("gpt-6.1-sol")`, `createOpenAI()("gpt-6.1-terra")`, `createOpenAI()("gpt-6-sol")`, or `createOpenAI()("gpt-6-luna")`. All four default to the Responses API, including streaming, tools, vision, and native structured output.

`gpt-6.1-sol` accepts reasoning efforts `low`, `medium` (the provider default), `high`, `xhigh`, and `max`. It does not accept `none` or `minimal`. Tool calling requires the Responses API. Sampling controls (`temperature`, `top_p`, `top_logprobs`) and logprobs are rejected before the request is sent. The OpenAI model page does not list multi-agent orchestration for this id, so `agentCapabilities.multiAgent` stays false.

`gpt-6.1-terra` accepts `none`, `low`, `medium` (the provider default), `high`, `xhigh`, and `max`. Omitting `reasoning.effort` leaves that provider default in place. Tool calling requires the Responses API even when effort is `none`. Sampling controls and logprobs are accepted only when effort is `none`. Input is text and image; `audioInput` stays false, and a `video/*` file part is rejected before the request. The only published snapshot is `gpt-6.1-terra`. There is no `gpt-6.1` alias. The model page does not list multi-agent orchestration, so `agentCapabilities.multiAgent` stays false. Standard catalog rates are $1 input, $0.05 cached input, $1.25 cache write (30-minute), and $5 output per million tokens. Prompts above 272K input tokens use 2x input and cache rates and 1.5x output. See the [model page](https://developers.openai.com/api/docs/models/gpt-6.1-terra) and the [pricing page](https://developers.openai.com/api/docs/pricing).

`gpt-6-sol` and `gpt-6-luna` accept `none`, `low`, `medium`, `high`, `xhigh`, and `max`. When explicitly selecting `providerOptions.apiMode: "chat"`, function calling requires `reasoning.effort: "none"`. Sampling controls and logprobs also require effort `none`. Astra retains its separate restrictions and does not accept `none`.

See the official [GPT-6 guide](https://developers.openai.com/api/docs/guides/latest-model), [GPT-6.1 Sol](https://developers.openai.com/api/docs/models/gpt-6.1-sol), [GPT-6.1 Terra](https://developers.openai.com/api/docs/models/gpt-6.1-terra), [Sol model](https://developers.openai.com/api/docs/models/gpt-6-sol), and [Luna model](https://developers.openai.com/api/docs/models/gpt-6-luna).

## Install

```bash
bun add @zhivex-ai/openai @zhivex-ai/core zod
```

## Response limits

Transcription and speech responses are bounded before JSON parsing or binary buffering. Responses function-call arguments are also bounded while fragmented SSE events are assembled. Defaults are 16 MiB for speech, 4 MiB for transcription JSON, 64 KiB for error bodies, and 1 MiB of arguments per Responses function call. Override them at provider creation time when your application requires a stricter policy:

```ts
const openai = createOpenAI({
  responseLimits: {
    speechBytes: 16 * 1024 * 1024,
    transcriptionBytes: 1024 * 1024,
    errorBodyBytes: 64 * 1024,
    toolCallArgumentChars: 256 * 1024
  }
});
```

Oversized successful bodies throw `ProviderResponseTooLargeError`. Provider HTTP errors keep their original status and expose only a bounded, possibly truncated `responseBody`.

### Fail-closed Responses tool calls

Streaming Responses function calls and SDK-managed local Shell, Apply Patch, and Computer calls do not cross into schema validation, approval, guardrails, or execution until OpenAI emits a terminal `response.completed`. Malformed, empty, oversized, inconsistent, failed, incomplete, or truncated calls throw a sanitized `ProviderToolCallError` with diagnostic code `OPENAI_RESPONSES_TOOL_CALL_INVALID`.

The error exposes only low-cardinality metadata: `provider`, `transport`, `diagnosticCode`, `reason`, `retryable`, and `effectsPossible`. It never includes raw arguments, prompts, provider bodies, or tool names. A caller may consider a fresh retry only when `retryable` is `true` and `effectsPossible` is `false`; Core forces the error to non-retryable if an earlier local tool step may already have produced effects. Durable Agents persist the same sanitized fields in `state.error`.

## GPT-5.6

The adapter recognizes the three GPT-5.6 model IDs and their shared SDK surface:

- `gpt-5.6-sol`, also available through the `gpt-5.6` alias
- `gpt-5.6-terra`
- `gpt-5.6-luna`

Upstream availability is currently a limited preview for approved organizations; there is no public enrollment or general-availability date. API and Codex access are approved separately. See [OpenAI's GPT-5.6 preview access notes](https://help.openai.com/en/articles/20001325-a-preview-of-gpt-5-6-sol-terra-and-luna).

GPT-5.6 uses the Responses API by default in this adapter. `providerOptions.apiMode` can force either endpoint for compatibility; `"chat"` cannot be combined with Responses-only tools or Multi-agent.

For prompts with more than 272K input tokens, OpenAI charges 2x the input rate and 1.5x the output rate for the entire request, across Sol, Terra, and Luna. See the official [Sol](https://developers.openai.com/api/docs/models/gpt-5.6-sol), [Terra](https://developers.openai.com/api/docs/models/gpt-5.6-terra), and [Luna](https://developers.openai.com/api/docs/models/gpt-5.6-luna) model pages.

```ts
import { generateText } from "@zhivex-ai/core";
import { createOpenAI } from "@zhivex-ai/openai";

const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });

const result = await generateText({
  model: openai("gpt-5.6"),
  prompt: "Design a resilient job queue.",
  reasoning: {
    effort: "max",
    mode: "pro",
    context: "all_turns"
  },
  providerOptions: {
    apiMode: "responses",
    safety_identifier: "user_8f2a"
  }
});

console.log(result.text);
```

`reasoning.mode` (`"standard"` or `"pro"`) and `reasoning.context` (`"auto"`, `"current_turn"`, or `"all_turns"`) are Responses-only controls. Chat Completions continues to accept `reasoning.effort`, including `"max"`, but rejects `mode` and `context` instead of silently dropping them.

Multi-turn Responses normally continue through `previous_response_id`. With `providerOptions.store: false`, the adapter automatically requests `reasoning.encrypted_content` and replays the returned reasoning and output items instead, including across local tool-loop continuations.

Use `providerOptions.safety_identifier` for a stable, non-PII identifier for the end user. It is sent as an OpenAI request field; do not put email addresses, names, or other direct personal data in it.

`providerOptions.service_tier` accepts `auto`, `default`, `flex`, `scale`, `fast`, `priority`, and `ultrafast`. Responses supports `ultrafast` for GPT-6.2 Astra and Sol, GPT-6.1 Sol, and GPT-6 Astra. The adapter forwards the value and still passes through other provider option fields. See the [OpenAI API changelog](https://developers.openai.com/api/docs/changelog) and [Ultrafast mode](https://developers.openai.com/api/docs/guides/ultrafast-mode).

## GPT Image 2 and hosted image generation

Use the shared image contract for direct Image API generations. `gpt-image-2`, `gpt-image-2.5-flare`, and `gpt-image-2.5-sunburst` map `16:9` to `1536x864` and `9:16` to `864x1536`. Those 2.5 sizes match the custom `WIDTHxHEIGHT` limits in the image generation guide: edges are multiples of 16, the ratio stays within 1:3–3:1, and the pixel count stays inside 655,360–8,294,400. `gpt-image-2.5-flare` and `gpt-image-2.5-sunburst`, including the `2026-09-08` snapshots, and `gpt-image-2.6-flare` and `gpt-image-2.6-sunburst` accept image qualities `low`, `medium`, `high`, `xhigh`, `max`, and `auto`. Earlier GPT Image models stop at `high`; the adapter rejects `xhigh` and `max` for those ids and for a hosted image tool that omits a 2.5 or 2.6 model. A hosted Responses image tool cannot select a 2.6 model. See the official [GPT Image 2 model page](https://developers.openai.com/api/docs/models/gpt-image-2), [GPT Image 2.5 Flare](https://developers.openai.com/api/docs/models/gpt-image-2.5-flare), [GPT Image 2.5 Sunburst](https://developers.openai.com/api/docs/models/gpt-image-2.5-sunburst), and [image generation guide](https://developers.openai.com/api/docs/guides/image-generation).

```ts
import { generateImage } from "@zhivex-ai/core";
import { createOpenAI } from "@zhivex-ai/openai";

const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });

const result = await generateImage({
  model: openai.imageGenerationModel!("gpt-image-2"),
  prompt: "A clean editorial illustration of a distributed system",
  aspectRatio: "16:9",
  outputMimeType: "image/webp",
  providerOptions: {
    quality: "high"
  }
});

console.log(result.images[0]?.mediaType);
```

## GPT Image 2.6

`gpt-image-2.6-flare` and `gpt-image-2.6-sunburst` accept text and image input and return images through `POST /v1/images/generations` and `POST /v1/images/edits`. Chat Completions and Responses are not supported, so the hosted Responses image tool rejects these ids. No dated snapshots are published. Azure documentation does not list these ids.

`complexity` accepts `low`, `medium`, or `high`. Omitting it leaves the API default, which is `high`. `16:9` maps to `1536x864`, the landscape size in the prompting guide, and `9:16` maps to `864x1536`. Other custom sizes are forwarded. The prompting guide requires both edges to be multiples of 16 and an aspect ratio from 1:3 to 3:1. It does not publish the GPT Image 2.5 pixel floor, so a documented GIF size such as `512x512` is not rejected locally.

Generations accept `png`, `jpeg`, `webp`, `svg`, and `gif`. Edits accept those raster formats and `gif`, not `svg`. SVG requires count 1 and rejects `output_compression`. GIF output accepts `frame_count` from 2 through 16 and `frame_duration_ms` from 20 through 2000, and those fields are sent only when set. The API defaults are 9 frames and 200 ms, and the service rounds duration to 10 ms. JPEG and WebP still use `output_compression`.

Input images on GPT Image 2.5 and 2.6 call the edits endpoint with a JSON `images` array of `{ image_url }` or `{ file_id }` objects. `providerOptions.markup` uses that same object and is edits-only. Markup and `mask` cannot be combined. A markup data URL must be `image/png` and no larger than 50 MB. The adapter does not decode the PNG, so it does not check transparency, equal dimensions, or the 16,777,216 pixel cap. GPT Image 2.6 rejects `input_fidelity` and `reasoning`. Older image models still reject input images.

Published rates match GPT Image 2.5: text input $5 and cached text $1.25 per 1M tokens; image input $8, cached image input $2, and image output $30 per 1M tokens. The catalog keeps those rates in `pricingTerms` instead of one text-token price. Complexity and markup have no extra fee. SVG also bills the reference image and the tokens used to author the SVG; the guide does not publish a separate authoring price. The cached-input note for direct Images API calls names GPT Image 2 and 2.5, not 2.6.

```ts
const edited = await generateImage({
  model: openai.imageGenerationModel!("gpt-image-2.6-sunburst"),
  prompt: "Recolor the circled vase cobalt blue and remove the circle.",
  images: [{ uri: "https://example.com/kitchen.webp", mediaType: "image/webp" }],
  providerOptions: {
    quality: "medium",
    complexity: "low",
    markup: { image_url: "https://example.com/overlay.png" }
  }
});
```

See [GPT Image 2.6 Flare](https://developers.openai.com/api/docs/models/gpt-image-2.6-flare), [GPT Image 2.6 Sunburst](https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst), the [image generation guide](https://developers.openai.com/api/docs/guides/image-generation), and the [image prompting guide](https://developers.openai.com/api/docs/guides/image-prompting).

For conversational generation, edits, reference images, or progressive previews, use the provider-hosted Responses tool. Buffered and collected text calls expose final media on `result.steps.at(-1)?.response.images`; streaming calls emit typed `image-generation` events:

```ts
import { streamText } from "@zhivex-ai/core";
import {
  openAIImageGenerationTool,
  openAIImageGenerationToolChoice
} from "@zhivex-ai/openai";

const stream = await streamText({
  model: openai("gpt-5.6"),
  prompt: "Generate a wide product concept, then refine its lighting.",
  tools: {
    image: openAIImageGenerationTool({
      action: "auto",
      output_format: "webp",
      partial_images: 2,
      size: "1536x864"
    })
  },
  providerOptions: {
    tool_choice: openAIImageGenerationToolChoice()
  }
});

for await (const event of stream) {
  if (event.type === "image-generation") {
    console.log(event.partial, event.image.mediaType, event.image.data?.byteLength);
  }
}
```

Partial images are transient live stream events: they are not copied into collected messages or replayed to consumers that subscribe after generation. The shared `ImageGenerationModel` path is buffered; use the Responses tool when you need partial-image streaming or image edits.

## Realtime 2.1 and remote MCP

For `gpt-live-1.2`, `gpt-live-1.1` or `gpt-live-1`, use `realtimeModel().connect()` with client delegation and
`runRealtimeDelegations()` from core/SDK. The dedicated Live WebSocket adapter
supports continuous PCM/G.711 audio, timestamped transcripts, verified context
appends, input muting and graceful close with final usage. At startup, pass
`voice: "senda"` or `"lino"` for Spanish (Spain) and set
`providerOptions.speech_eagerness` to `"low"`, `"medium"` (default) or `"high"` to
control when replies begin. Node uses the built-in authenticated WebSocket
transport. Supply `realtimeConnectionFactory` for a custom server transport.
This adapter uses client delegation. See the experimental entrypoints below for WebRTC.
See the [GPT-Live guide](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/OPENAI_LIVE.md) and
[Zhivex backend recipe](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/examples/providers/openai-live-agent.ts). Existing Realtime
models retain their turn-based protocol.

`gpt-realtime-2.1` and `gpt-realtime-2.1-mini` use the GA Realtime tool shape and support image input. A stable `providerOptions.safety_identifier` is sent as the `OpenAI-Safety-Identifier` header for both server WebSocket sessions and browser client-secret creation.

Remote MCP lifecycle, calls, failures, and approval requests arrive as `realtime-provider-data` events so provider-executed MCP is not confused with an app-executed function tool. Return an approval with `openAIRealtimeMcpApprovalResult()` through `session.sendToolResult()`. See OpenAI's [Realtime MCP guide](https://developers.openai.com/api/docs/guides/realtime-mcp).

## Prompt caching

OpenAI prompt cache controls pass through `providerOptions`. Explicit breakpoints can be attached directly to a cacheable text, image, or file part through `providerMetadata`, or inserted immediately after a cacheable part with `openAIPromptCacheBreakpoint()`.

```ts
import { generateText, user } from "@zhivex-ai/core";
import { createOpenAI, openAIPromptCacheBreakpoint } from "@zhivex-ai/openai";

const openai = createOpenAI();

await generateText({
  model: openai("gpt-5.6-terra"),
  messages: [
    user([
      {
        type: "text",
        text: "Reusable project context",
        providerMetadata: {
          openai: { prompt_cache_breakpoint: { mode: "explicit" } }
        }
      },
      { type: "text", text: "Answer the current question." },
      openAIPromptCacheBreakpoint()
    ])
  ],
  providerOptions: {
    prompt_cache_key: "project-docs-v1",
    prompt_cache_options: { mode: "explicit", ttl: "30m" }
  }
});
```

The helper marks the content block immediately before it. Placing it before any cacheable content throws `ConfigurationError`. `prompt_cache_retention` remains available for older model families, but it is a legacy alternative to `prompt_cache_options` and should not be combined with it for GPT-5.6.

`prompt_cache_options.ttl` accepts `"30m"` or `"12h"` on the Responses API for GPT-5.6 and later. Omitting `ttl` leaves the provider default (`"30m"`) and does not add a lifetime to the request. An explicit breakpoint may carry the same `ttl`; omitting it still sends `{ mode: "explicit" }`. Any other breakpoint `ttl` fails locally. `"12h"` is documented for Responses. Chat Completions ignore `prompt_cache_options.ttl: "12h"` and warn once; the provider default remains 30 minutes. `"30m"` is still sent on Chat Completions. Explicit breakpoint `ttl` values are unchanged.

Cache reads stay at the cached input rate. 30-minute writes use the catalog cache-write rate, which is 1.25× the uncached input rate for GPT-5.6. 12-hour writes are 2.5× the uncached input rate. When the response includes `input_tokens_details.cache_write_tokens_details`, normalized usage exposes `cacheWriteTokensDetails.ttl30mTokens` and `ttl12hTokens`, and cost uses those rates. Usage without that split stays on the single catalog write rate. See [OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching).

## Programmatic Tool Calling

GPT-5.6 supports Programmatic Tool Calling through `openAIProgrammaticToolCallingTool()`. Wrap callable tools with `openAIProgrammaticTool()` to declare `allowed_callers` and an optional provider output schema. The adapter preserves the provider `caller` metadata across tool execution and continuation requests.

PTC may issue up to eight Responses requests within one model step. `maxTokens` is a cumulative output allowance for that sequence; each continuation receives only the reported remaining allowance. Each dispatched PTC request runs once, without automatic HTTP retry. Missing/invalid usage, exhausted output allowance, continuation exhaustion, or a request failure stops the sequence with a nonretryable `ProviderToolCallError` and possible-effects metadata. `providerRequestCount` reports actual dispatches. `confirmedUsage` retains validated consumption; when `usageComplete` is false it is only a lower bound and `usage` is absent. Streaming PTC releases request timeout resources before returning its materialized event iterator, including on failure.

Gateway charges internal requests to `maxTotalAttempts`. With Gateway admission/spend reservations or Core token budgets/shared budget coordination, the adapter admits one PTC request per model step and fails before a required internal continuation. Independent reservations for internal inputs need a future per-request adapter lifecycle contract. Durable failures retain confirmed usage and block automatic resume after possible program effects; unknown allocations remain held for reconciliation. These bounds do not guarantee a monetary ceiling: provider-reported input/hosted-tool charges and uncertain requests may add consumption, and providers must enforce their own output limits.

If PTC failure races cancellation, a proven cancellation-only checkpoint transition retains its confirmed/uncertain receipt without changing the cancellation status or reason. Finalizing requested cancellation also preserves that receipt. Complete shared-budget receipts settle once; uncertain requests keep their allocation. A competing checkpoint is never overwritten to attach the receipt: the call and stream events fail with the provider error so the caller retains the unsaved accounting evidence. Persistence failures likewise return that error; durable recovery of every receipt is not guaranteed.


```ts
import { generateText, tool } from "@zhivex-ai/core";
import {
  createOpenAI,
  openAIProgrammaticTool,
  openAIProgrammaticToolCallingTool
} from "@zhivex-ai/openai";
import { z } from "zod";

const openai = createOpenAI();
const inventory = openAIProgrammaticTool(
  tool({
    name: "inventory",
    schema: z.object({ sku: z.string() }),
    execute: ({ sku }) => ({ sku, available: 12 })
  }),
  {
    allowedCallers: ["programmatic"],
    outputSchema: z.object({ sku: z.string(), available: z.number() })
  }
);

await generateText({
  model: openai("gpt-5.6-luna"),
  prompt: "Check the requested SKUs efficiently.",
  maxSteps: 4,
  tools: {
    program: openAIProgrammaticToolCallingTool(),
    inventory
  }
});
```

Hosted Code Interpreter and remote MCP accept `allowed_callers`; `openAIHostedShellTool()`, `openAIShellTool()`, and `openAIApplyPatchTool()` expose the equivalent `allowedCallers` option.

## Multi-agent beta

Enable the GPT-5.6 Multi-agent beta with `providerOptions.multi_agent`. The adapter adds the `responses_multi_agent=v1` beta header automatically and returns the root agent's final answer from provider output.

```ts
const result = await generateText({
  model: openai("gpt-5.6-sol"),
  prompt: "Delegate research and implementation planning, then return one final plan.",
  providerOptions: {
    multi_agent: {
      enabled: true,
      max_concurrent_subagents: 3
    }
  }
});
```

## Agent tools and capabilities

GPT-5.6 supports Tool Search, Computer Use GA, hosted and local shell, apply patch, and skills. The adapter validates model/tool combinations before a request is sent. `openAIComputerTool()` exposes GA Computer Use with batched actions and app-owned screenshot execution; `openAIComputerUseTool()` remains available for the legacy preview shape. `openAIShellTool()` and `openAIApplyPatchTool()` are SDK-managed harnesses that require approval by default.

Current family gates are:

| Capability | Supported OpenAI model families |
| --- | --- |
| Tool Search | GPT-5.6; GPT-5.5 base; GPT-5.4 base and mini |
| Computer Use | GPT-5.6; GPT-5.5 base; GPT-5.4 base and mini |
| Shell | GPT-5.6; GPT-5.5 base and pro; GPT-5.4 base, mini, nano, and pro |
| Apply patch and skills | GPT-5.6; GPT-5.5 base; GPT-5.4 base, mini, and nano |
| Programmatic Tool Calling and Multi-agent | GPT-5.6 |

```ts
import { getAgentCapabilities } from "@zhivex-ai/core";
import {
  openAIComputerTool,
  openAIShellTool,
  openAIToolSearchTool
} from "@zhivex-ai/openai";

const model = openai("gpt-5.6-sol");
console.log(getAgentCapabilities(model));

declare const computerHarness: {
  execute(actions: unknown[]): Promise<void>;
  screenshot(): Promise<string>;
};

await generateText({
  model,
  prompt: "Inspect the project and the current browser state.",
  maxSteps: 4,
  toolApprovalPolicy: () => ({ approved: true }),
  tools: {
    search: openAIToolSearchTool(),
    computer: openAIComputerTool({
      async execute({ actions }) {
        await computerHarness.execute(actions);
        return {
          type: "computer_screenshot",
          image_url: await computerHarness.screenshot()
        };
      }
    }),
    shell: openAIShellTool({
      rootDir: process.cwd(),
      timeoutMs: 10_000,
      environment: {
        type: "local",
        skills: [
          {
            name: "repo-conventions",
            description: "Repository-specific implementation rules",
            path: ".agents/skills/repo-conventions"
          }
        ]
      }
    })
  }
});
```

Local and hosted shell are deliberately separate:

- `openAIShellTool()` runs commands through an app-owned local callback or process and accepts only `environment.type: "local"`.
- `openAIHostedShellTool()` sends `container_auto` or `container_reference` to OpenAI. It never re-executes hosted commands in the local process.

Hosted containers have no outbound network access by default. Enabling it requires both an organization allowlist and a request-level `network_policy`. The request may only narrow the organization policy:

```ts
import { openAIHostedShellTool } from "@zhivex-ai/openai";

const hostedShell = openAIHostedShellTool({
  allowedCallers: ["direct", "programmatic"],
  environment: {
    type: "container_auto",
    skills: [
      { type: "skill_reference", skill_id: "skill_123", version: "latest" }
    ],
    network_policy: {
      type: "allowlist",
      allowed_domains: ["api.example.com"],
      domain_secrets: [
        {
          domain: "api.example.com",
          name: "API_TOKEN",
          value: process.env.EXAMPLE_API_TOKEN!
        }
      ]
    }
  }
});
```

Treat every allowlisted domain as an exfiltration boundary. Prompt injection can cause a shell workflow to send data or injected domain secrets outward, so allow only domains you trust and that an attacker cannot use as a data receiver. See OpenAI's [Hosted Shell network and safety guidance](https://developers.openai.com/api/docs/guides/tools-shell#network-access).

Repository and full documentation:

- <https://github.com/Zhivex/zhivex-ai-sdk>

## GPT-6-Cyber

`openai("gpt-6-cyber")` is the Daybreak Red cybersecurity model. Calling it requires organization Daybreak Red access, separate GPT-6-Cyber approval, project enablement, and API IP allowlisting. Zero Data Retention projects also need Private Safety Processing. The adapter does not grant that access.

The published contract is text and image input, text output, a 1,050,000 token context window, 922,000 maximum input tokens, and 128,000 maximum output tokens. Chat Completions and Responses are both supported. The adapter selects Responses by default. Streaming, native structured output, function calling, vision, web search, and prompt caching are enabled. The Responses tool list on the model page is enabled: function calling, web search, file search, tool search, image generation, code interpreter, hosted shell, apply patch, skills, computer use, and MCP. Programmatic tool calling and multi-agent are not listed and stay off. Embeddings stay off, including `embeddingModel("gpt-6-cyber")`. JSON mode and parallel tool calls are not listed, so those explicit requests are rejected. The only published snapshot is `gpt-6-cyber`; a dated suffix stays an unknown model.

The model page says reasoning tokens are supported and does not publish an effort enum. The adapter forwards `reasoning.effort` without advertising `reasoningEfforts`. It rejects `reasoning.mode`, `reasoning.context`, and `includeThoughts` (`reasoning.summary`). Shared `generateText` still rejects effort `max` when a model does not advertise it.

Short-context prices are $20 input, $2 cached input, and $100 output per 1M tokens. Cache writes are $25 per 1M tokens for 30 minutes and $50 per 1M tokens for 12 hours. The catalog stores the 30-minute write rate; the existing 2.5× input calculation prices 12-hour writes. Long-context prices are unpublished, so there is no long-context multiplier. Chat Completions still ignores a 12-hour `prompt_cache_options.ttl` because that lifetime is documented for Responses.

The Daybreak example sets `access_programs.cyber` to `daybreak_red` on Responses, with `safety_identifier`. The adapter forwards that object and rejects any other `cyber` value or undocumented `access_programs` field. It does not fill the field when you omit it: the guide gives an omission default for red models such as `gpt-5.6-cyber`, and does not state one for `gpt-6-cyber`. `access_programs` on Chat Completions is rejected. `providerOptions.apiMode: "chat"` still sends text. Function tools on Chat are rejected unless `reasoning.effort` is explicitly `"none"`. That gate follows the [migration guide](https://developers.openai.com/api/docs/guides/migrate-to-responses): from GPT-5.4 on, Chat tool calling is documented only with `reasoning_effort: "none"`. The Cyber model page does not publish an effort enum, so `"none"` is forwarded and is not a verified Cyber effort. Use Responses for verified tool calling. Hosted Responses tools still require Responses.

```ts
const result = await generateText({
  model: openai("gpt-6-cyber"),
  prompt: "Suggest a regression test for a path traversal fix.",
  providerOptions: {
    access_programs: { cyber: "daybreak_red" },
    safety_identifier: "user_a17f"
  }
});
```

See the [GPT-6-Cyber model page](https://developers.openai.com/api/docs/models/gpt-6-cyber), the [Daybreak guide](https://developers.openai.com/api/docs/guides/daybreak), and [pricing](https://developers.openai.com/api/docs/pricing). Azure documentation does not list this id.

## GPT-6 Astra

`openai("gpt-6-astra")` uses Responses by default, including callable tools and native structured output. The existing Computer Use, Tool Search, shell/apply-patch, Programmatic Tool Calling, multi-agent, persisted reasoning, and prompt-cache mappings also recognize Astra and dated Astra snapshots. Reasoning accepts `low`, `medium`, `high`, `xhigh`, and `max`; `none` and `minimal` are rejected. Explicit Chat mode remains available for text but rejects tool calling. `temperature`, `providerOptions.top_p`, and shared `topP` fail locally in both Chat and Responses. Shared `seed` and `stopSequences` warn and are omitted in both modes. `providerOptions.seed` and `providerOptions.stop` are still forwarded.

See [OpenAI's current model guide](https://developers.openai.com/api/docs/guides/latest-model). Async tool execution and mid-turn steering are separate upstream protocols and are not exposed by this HTTP adapter.


## Gateway tool history

The language adapter advertises `capabilities.toolHistory: "json"` for compatible
models. Chat Completions and Responses preserve multiple results in a tool message.
When the low-level model input sets `toolResultFormat: "envelope"`, callable tool
outputs use JSON `{ "output": value }` or `{ "error": { "message": "..." } }`,
so error state survives the string-only tool output protocol. Direct SDK calls
retain their existing raw output format by default. See the
[gateway history contract](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/packages/gateway/README.md#continuing-canonical-tool-history)
for routing, exclusions and the isolated-consumer verification command.

### Responses function receipts and native history migration

Function names are not protocol identifiers. Functions named `apply_patch`, `shell`,
`computer`, or any other name produce `function_call_output` with their complete
JSON result. Errors retain the existing raw error object by default; select
`toolResultFormat: "envelope"` to explicitly distinguish output from error.

Native outputs require `providerMetadata.responsesToolType` (`"apply_patch"`,
`"shell"`, or `"computer"`) on the original call or result. The built-in native
helpers and parsed native calls already preserve this metadata. Native outputs
retain their native schema even when envelope formatting is requested.

For manually persisted legacy native histories that relied only on the name,
restore this metadata from the original native call on both the call and result,
and retain OpenAI provider-data items for stateless replay. Do not mark ordinary
functions as native. Without native metadata, results use the lossless function
protocol. Conflicting call/result names or protocol metadata fail locally with a
sanitized configuration error, including when `previous_response_id` omits the
original call from the outgoing request. Serialization never executes a tool.

### Generation retries

Language-model generation and streaming startup validate HTTP failures inside the retry boundary. `maxRetries` applies to HTTP 408, 429 and 5xx responses, with bounded `Retry-After` waits. Other 4xx responses are not retried. Timeout and caller cancellation interrupt retry waits; successful stream bodies remain unread until consumption.

## OpenAI Agents API (native Beta)

`createOpenAI(options).agents` exposes `createSession`, `streamSession`, `getSession`, `deleteSession`, `sendEvents`, `cancelTurn`, `streamEvents`, and `listItems`. It uses `/v1/agents/sessions` with `OpenAI-Beta: agents=v1`. Native event payloads remain intact; this API does not use the local Zhivex agent runtime.

```ts
const sessions = openai.agents;
const session = await sessions.createSession({
  agent: { model: "gpt-6-astra", instructions: "Answer concisely." },
  environment: { type: "none" },
  input: "Hello"
});
const items = await sessions.listItems(session.id, { order: "asc", limit: 100 });
console.log(items);
```

Use `environment: { type: "openai_hosted" }` when a managed sandbox is required, or supply the documented native environment object. Streaming returns a lazy async generator; iteration starts the request, and break/return releases its response reader. Requests support `abortSignal` and `timeoutMs`; no automatic mutation retries or reconnection are performed. Aborting a stream does not cancel remote work: call `cancelTurn` explicitly. Recover disconnected streams by retrieving the session and saved items before resubmitting work.

Events such as idle, subagent completion, turn failure and cancellation are preserved, not treated as root-turn success. The client does not execute local function requests automatically. Pagination uses explicit cursors in `listItems`; preserve provider IDs for continuation. Event submission and cancellation may return `undefined` for the native empty HTTP 202 acknowledgement. Conversation-only sessions (`environment.type: "none"`) require initial input. The [September evidence report](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/maintainers/WEEKLY_PROVIDER_LIVE_2026_09_16.md) covers real conversation sessions; sandbox and remote-tool execution are outside this scope. See [Agents API quickstart](https://developers.openai.com/api/docs/guides/agents-api/quickstart) and [events](https://developers.openai.com/api/docs/guides/agents-api/sessions/events).

### Chat Completions stream contract

Chat streaming shares the Core transport parser with Azure. It assembles fragmented tools by index, retains trailing usage, rejects malformed or prematurely disconnected tool streams, and releases the response body on early exit. Complete tool calls accompanied by a provider `stop` reason are emitted with SDK finish reason `tool-calls`, while `providerFinishReason` remains `stop`. Truncated or content-filtered calls are never emitted for execution.

### Model capability profiles

Unrecognized language model IDs default to text and streaming support. Tools, vision,
native structured output and reasoning require a known provider profile or explicit
per-model declarations. Direct requests reject undeclared advanced features before
sending them to the provider. The model ID remains usable for ordinary text requests.

For a new model or a private deployment, declare only features verified for that route:

```ts
const provider = createOpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  modelCapabilities: {
    "private-model": { tools: true, toolChoice: true, structuredOutput: true },
  },
});
```

`unknownModelCapabilities: "legacy"` explicitly restores the historical optimistic
capabilities for unrecognized IDs during migration. Exact per-ID declarations take
precedence over the selected defaults; nested `agentCapabilities` declarations merge
with the profile. Known profiles keep their existing behavior.

### Computer execution safety

`openAIComputerTool` accepts `approveSafetyChecks(input, context)` in addition to
`execute(input, context)`. Inputs preserve `call_id` and `pending_safety_checks`.
When checks exist, the safety callback must explicitly return true for the frozen
call before execution; generic tool approval alone is insufficient. The result
acknowledges the exact checks and preserves call correlation. Both callbacks
receive `abortSignal` and `deadline`; `callbackTimeoutMs` defaults to 60 seconds.
Native unknown outcomes are not safe to retry without session reconciliation.
Only known, nonempty GA action batches are accepted; the app owns the executor,
origin/session policy, coordinate bounds and screenshots. See the
[computer-use guide](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/COMPUTER_USE.md) for provider and durability limits.
These changes describe this source branch, not previously published packages.

## Decisions

`openai.decisionModel('gpt-6-luna')` implements the portable `DecisionModel`
contract on the GA `/decisions` API, independently of chat. It supports
predicate, typed string/boolean choice, fractional score, text, public image
URLs, inline images, JSON, message and tool history, per-question images,
prompt-cache options, `safetyIdentifier`, score-level descriptions, and cache
usage. `experimentalDecisionModel()` is the same function and remains available
as a deprecated alias. See [portable Decisions](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/DECISIONS.md) for the
contract, explicit gateway fallback and separate Decisions pricing.

## Experimental GPT-Live browser WebRTC

Use `@zhivex-ai/openai/experimental/live-browser` for the application-stream client,
and `@zhivex-ai/openai/experimental/live-server` for server session creation and
sideband delegation. These are experimental entrypoints over Core's existing
RealtimeSession contract. API keys stay on the backend; the app owns microphone
permission and playback. For optional video, select `modelId: "gpt-live-1.2"`
on both sides and pass `negotiateVideo: true` in the browser. The app supplies
a track to the negotiated `session.videoSender` after user consent.
Muting keeps billing active; end with confirmed
`session.closed`. See the [Live guide](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/OPENAI_LIVE.md#experimental-browser-webrtc)
and [Next.js recipe](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/examples/openai-live-webrtc/README.md). Offline tests do
not constitute authenticated WebRTC provider certification.

## Beta protocol transport

`@zhivex-ai/openai/transport` exposes the Responses and Chat Completions wire
mapping that `createOpenAI` uses, for adapters that serve the same protocols on
another host. Applications should keep using `createOpenAI`.

```ts
import { withResponseRetry } from "@zhivex-ai/core/provider";
import { createResponsesModel } from "@zhivex-ai/openai/transport";

const model = createResponsesModel({
  provider: "my-host",
  modelId: "my-model",
  capabilities,
  send: ({ body, signal, headers, retry }) =>
    withResponseRetry(() => fetch("https://example.com/v1/responses", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json", authorization: `Bearer ${token}` },
      signal,
      body: JSON.stringify(body)
    }), retry, "My host")
});
```

The host owns authentication, the endpoint, retries, HTTP error classification,
capabilities and model rules. `send` returns the final response after retries.
The transport encodes input and continuation, decodes responses and streams,
validates tool calls and enforces the capabilities it receives. `provider` names
the host in `provider-data`, events and errors.

`policy` adjusts bounded behavior: accepted provider identities, the tool
metadata namespace, per-request body options, media encoding, usage mapping,
tool call diagnostics, stream failure handling and optional extensions such as
computer calls, hosted images, Programmatic Tool Calling and Multi-agent.
Opt-in options cover hosts with stricter contracts: `assistantTextFormat`,
`normalizeShellOutput`, `inferToolTypeFromName` and `stream.endAtTerminalEvent`.
`encodeResponsesInput` encodes messages for hosts that build their own body.
`createOpenAIChatCompletionsModel` offers the same contract for Chat Completions,
and `requiresResponsesAPI` helps a host choose between them.
