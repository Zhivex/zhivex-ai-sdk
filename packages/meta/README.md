# @zhivex-ai/meta

Meta Model API adapter for Zhivex AI SDK. Use `muse-spark-1.3` or `muse-ember-1.1` in Standard mode.

## Install

```bash
bun add @zhivex-ai/core @zhivex-ai/meta
```

## Usage

```ts
import { generateText } from "@zhivex-ai/core";
import { createMeta } from "@zhivex-ai/meta";

const meta = createMeta({
  apiKey: process.env.MODEL_API_KEY
});

const result = await generateText({
  model: meta("muse-spark-1.3"),
  prompt: "Explain tool calling in one sentence."
});

console.log(result.text);
```

The adapter defaults to `https://api.meta.ai/v1` and reads `MODEL_API_KEY` when no key is passed explicitly.

## API modes and provider features

Chat Completions is used for ordinary text, vision, callable tools, and structured output. Set `providerOptions.apiMode` to `"responses"`, or use files or Meta hosted tools, to use the Responses API:

```ts
import { generateText } from "@zhivex-ai/core";
import { createMeta, metaToolSearchTool, metaWebSearchTool } from "@zhivex-ai/meta";

const meta = createMeta({ apiKey: process.env.MODEL_API_KEY });

const result = await generateText({
  model: meta("muse-spark-1.3"),
  prompt: "Find the current primary source and summarize it.",
  tools: {
    webSearch: metaWebSearchTool(),
    toolSearch: metaToolSearchTool({
      execution: "client",
      description: "Find a tool by name.",
      parameters: { type: "object", properties: { query: { type: "string" } } }
    })
  },
  providerOptions: {
    prompt_cache_key: "research-prefix-v1",
    prompt_cache_retention: "24h"
  }
});
```

Responses streaming supports text deltas, fragmented function-call arguments, and continuation through `previous_response_id`. Retryable HTTP statuses (`408`, `429`, and `5xx`) are retried when `maxRetries` is configured, before a JSON body or SSE stream is consumed. HTTP errors record `Retry-After` as `ProviderHTTPError.retryAfterMs`, and retry waits honor it up to 60 seconds.

Chat Completions and Responses preserve Meta's reported reasoning count in `usage.reasoningTokens`, including Responses streaming and grounded generation. Reasoning tokens are already included in `usage.outputTokens`; do not add them again to output or total tokens. A reported zero remains `0`, while an unreported reasoning count remains `undefined`.

A Chat Completions stream emits `finish` only when Meta sends a `finish_reason`. If the stream ends before that, even after a `usage` chunk, the adapter omits `finish`. Set `missingFinishMode: "error"` on `streamText()` or `streamObject()` to fail in that case.

Meta Model API accepts only `toolChoice: "auto"` (which is also the default). The adapter rejects `"none"`, `"required"`, and named-tool choices before sending a request.

The shared Zhivex `audio` part is supported for MP3 and WAV input. Chat Completions sends inline base64 audio; Responses additionally accepts base64 data URLs and uploaded Meta file IDs. Audio output is not supported.

Meta Model API has a native `computer` tool on Responses. The current Zhivex Meta adapter does not yet map native `computer_call` and `computer_call_output` items, so its native `computerUse` capability remains `false`. Use `runComputerUse()` for the SDK's portable function-and-screenshot path.

## Unknown models

Unrecognized model IDs keep their historical capabilities by default. Pass `unknownModelCapabilities: "conservative"` to limit them to text and streaming, `modelCapabilities` to declare verified features by model ID, and `warnOnUnknownModel: true` to log unrecognized IDs. See [Unknown models](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/reference/PROVIDERS.md#unknown-models).

Repository and full documentation:

- <https://github.com/Zhivex/zhivex-ai-sdk>
- <https://developer.meta.com/ai/models/muse-spark/>
- <https://dev.meta.ai/docs/protocols/responses>
- <https://dev.meta.ai/docs/video-understanding>
- <https://dev.meta.ai/docs/computer-use>

## Muse Spark 1.3

Use `muse-spark-1.3` for Chat or Responses, including structured output, tools, streaming and reasoning. Meta [retired Contributor mode](https://dev.meta.ai/help/policies-and-privacy/contributor-tier) on December 16, 2026. Replace `muse-spark-1.3-contributor` and `muse-spark-1.2-contributor` with the corresponding Standard IDs. The SDK retains their historical pricing for past usage.

See [Meta's release announcement](https://research.meta.ai/blog/introducing-muse-spark-1-3).

File uploads preserve the exact bytes of a supplied `Uint8Array` or `Buffer` view, including slices with nonzero offsets.

## Native computer tool

`metaComputerTool()` selects the Responses API and sends `{ type: "computer" }`.
Native `computer_call` items, including actions, safety checks, and replay
receipts, are preserved as Meta `provider-data` in generate and stream results.
The SDK does not execute actions or acknowledge checks. Applications must supply
the driver and review every pending safety check before accepting its actions.
The durable agent `computerUse` capability remains false because this adapter
has no automatic driver or approval loop.

Return screenshots using `metaComputerCallOutput({ callId, imageUrl,
acknowledgedSafetyChecks })` inside a user message's `parts`. The helper requires
a base64 PNG/JPEG data URL (at most 25 MiB), and acknowledgements default to an
empty list. Match the MIME type to the actual bytes and keep screenshot geometry
consistent. With `providerOptions: { apiMode: "responses", store: false }`, replay
the complete local history: the adapter preserves each native call/output and
its opaque `meta_safety_replay_receipt` unchanged, without attaching a previous
response ID. For server-managed state, explicitly opt in with `store: true`.
See [Meta computer use](https://dev.meta.ai/docs/computer-use).

## Ember and media generation

Use `meta("muse-ember-1.1")` for high-volume tasks or `meta("muse-ember-1.0")` for existing workloads. Both use standard mode and support reasoning from minimal through max. [Muse Ember reference](https://dev.meta.ai/docs/muse-ember).

```ts
import { generateImage, generateVideo } from "@zhivex-ai/core";
import { createMeta } from "@zhivex-ai/meta";

const meta = createMeta({ apiKey: process.env.MODEL_API_KEY });
const image = await generateImage({
  model: meta.imageGenerationModel!("muse-image-2.0"),
  prompt: "A sailboat crossing a blue lake",
  size: "1280x720",
  outputMimeType: "image/png"
});
const clip = await generateVideo({
  model: meta.videoGenerationModel!("muse-video-2.0"),
  prompt: "The sailboat in @Image1 turns into the wind.",
  image: image.images[0],
  durationSeconds: 6
});
console.log(clip.operationName);
```

[Image edits](https://dev.meta.ai/docs/muse-image) use up to ten reference images. [Video generation](https://dev.meta.ai/docs/muse-video) creates one job for 4–30 seconds of footage, polls it, then downloads the MP4. Pass `abortSignal` to stop waiting locally. A job already accepted by Meta can continue to incur charges.
