# Realtime recipes

Realtime transports and the live agent runtime. See the [OpenAI Live guide](../OPENAI_LIVE.md) for provider-specific certification boundaries.

[Documentation index](../README.md)

## Realtime Sessions

The shared realtime session and live-agent lifecycle contracts are **Stable**.
Individual provider model IDs and upstream preview availability remain
provider-scoped, so keep the provider matrix and
[`STABILITY.md`](../../STABILITY.md) in the release review.

The shared realtime contract lets provider adapters expose low-latency audio/text sessions without changing the rest of your app architecture.

```ts
import { tool } from "@zhivex-ai/sdk";
import { createOpenAI } from "@zhivex-ai/openai";
import { z } from "zod";

const openai = createOpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

const session = await openai.realtimeModel!("gpt-realtime").connect({
  instructions: "Keep answers short.",
  tools: {
    weather: tool({
      name: "weather",
      schema: z.object({ city: z.string() }),
      execute: async ({ city }) => ({ city, forecast: "sunny" })
    })
  }
});

await session.sendText("How is Madrid today?");

for await (const event of session.eventStream()) {
  if (event.type === "realtime-text-delta") {
    process.stdout.write(event.textDelta);
  }
}
```

OpenAI's current realtime audio models use the same shared contract:

```ts
const voiceAgent = await openai.realtimeModel!("gpt-realtime-2.1").connect({
  instructions: "Resolve the user's request while keeping latency low.",
  reasoning: { effort: "high" },
  outputAudioMediaType: "audio/pcm",
  voice: "marin",
  providerOptions: {
    safety_identifier: "user_8f2a"
  }
});
```

Named voices such as `"marin"` stay strings. A saved OpenAI custom voice is `{ id: "voice_123" }` on Realtime and GPT-Live `session.audio.output.voice`. Omitting `voice` still selects `"marin"` for GPT-Live.

```ts
const translation = await openai.realtimeModel!("gpt-realtime-translate").connect({
  translation: {
    sourceLanguage: "en",
    targetLanguage: "es"
  },
  outputAudioMediaType: "audio/pcm"
});

const transcription = await openai.realtimeModel!("gpt-realtime-whisper").connect({
  inputTranscription: {
    language: "es",
    includeLogprobs: true,
    delay: "low"
  },
  inputAudioMediaType: "audio/pcm",
  inputSampleRateHz: 24_000,
  noiseReduction: { type: "near_field" }
});
```

Gemini 3.5 Live Translate uses the same shared translation shape for low-latency speech-to-speech translation:

```ts
const liveTranslate = await gemini.realtimeModel!("gemini-3.5-live-translate-preview").connect({
  mode: "translation",
  translation: {
    sourceLanguage: "en",
    targetLanguage: "pl"
  },
  inputAudioTranscription: true,
  outputAudioTranscription: true,
  outputAudioMediaType: "audio/pcm",
  providerOptions: {
    apiVersion: "v1alpha",
    translationConfig: {
      echoTargetLanguage: true
    }
  }
});
```

Gemini 4 Live defaults to fast responses. Use `reasoning.effort: "minimal"` for
explicit fast reasoning, or `"low"`, `"medium"`, or `"high"` for background
reasoning. Background sessions declare callable tools as non-blocking and report
response completion only when the interaction returns to `IDLE`. Thinking
budgets are not supported; `includeThoughts` requires background reasoning.

```ts
import { createGemini } from "@zhivex-ai/gemini";

const gemini = createGemini({ apiKey: process.env.GEMINI_API_KEY });

const fastLive = await gemini.realtimeModel!("gemini-4-live").connect({
  outputAudioMediaType: "audio/pcm"
});

const backgroundLive = await gemini.realtimeModel!("gemini-4-live").connect({
  reasoning: { effort: "high", includeThoughts: true },
  outputAudioMediaType: "audio/pcm"
});
```

Gemini Live and Vertex Live report text thoughts as `realtime-provider-data`
events with `data: { thought }` and drop thought media. Live agents keep these
events out of the conversation text.

Gemini 4 Live Translate detects the source language automatically. Provide only
`translation.targetLanguage`; unlike the Gemini 3.5 example above, specifying
`translation.sourceLanguage` is rejected. This model accepts audio input and
returns translated audio, with optional transcript events. It does not accept
text or image input, tools, or reasoning. The adapter places the translation
configuration in Google's `generationConfig.translationConfig`.

```ts
const liveTranslate4 = await gemini.realtimeModel!("gemini-4-live-translate").connect({
  mode: "translation",
  translation: { targetLanguage: "pl", instructions: "Keep names unchanged." },
  inputAudioTranscription: true,
  outputAudioTranscription: true,
  outputAudioMediaType: "audio/pcm"
});
```

Gemini 3.5 Transcribe Live is a dedicated speech-to-text session. It accepts audio only and returns transcript events rather than synthesized audio:

```ts
const liveTranscription = await gemini.realtimeModel!("gemini-3.5-transcribe-live").connect({
  mode: "transcription",
  inputAudioTranscription: {
    languageCodes: [],
    customVocabulary: ["Zhivex"]
  }
});
```

Current shared provider coverage for realtime sessions:

OpenAI `gpt-live-1.2`, `gpt-live-1.1` and `gpt-live-1` support server WebSockets and client delegation through
`realtimeModel().connect()` and `runRealtimeDelegations()`. They use continuous
audio and an independent backend agent, with timestamped transcript fragments
and acknowledged close. See [GPT-Live support and the agent recipe](../OPENAI_LIVE.md).
The [experimental WebRTC entrypoints](../OPENAI_LIVE.md#experimental-browser-webrtc)
also support optional video input on `gpt-live-1.2`. Managed Responses delegation and SIP remain unsupported.

- OpenAI
- Azure OpenAI
- Gemini
- Vertex
- Qwen

Notes:

- Providers that require auth headers during the WebSocket handshake, such as OpenAI, Azure OpenAI, and Vertex server-side sessions, should be given a custom `realtimeConnectionFactory` in Node/Bun. Azure API keys are never placed in realtime URLs.
- Credentialed provider endpoints require HTTPS and realtime endpoints require WSS. Per-session realtime overrides stay on the provider's trusted host. Server-side private gateways can opt out explicitly with `allowUnsafeEndpoints: true`; never derive that option or an endpoint URL from untrusted request input.
- Credentialed provider requests do not follow redirects. Anthropic and Azure OpenAI reject redirected authenticated requests before replaying their non-standard API-key headers or request bodies. OpenAI, Gemini, Vertex, Meta, OpenRouter, Qwen, Kimi, DeepSeek, Z.ai, and Bedrock credentialed fetches use `redirect: "manual"` and reject a 3xx response before replaying credentials. A caller that already sets `redirect`, including Qwen speech's bounded revalidation loop, keeps that policy. Explicit `rawFetch` escape hatches remain uncredentialed. Gemini resumable uploads additionally accept `x-goog-upload-url` only on the configured API host or a public `googleapis.com` host before any file bytes are sent.
- The browser-safe default WebSocket connection bounds each incoming frame to 16 MiB before decoding. Use `maxIncomingFrameBytes` when a provider contract needs a different bound.
- Browser-token helpers are currently exposed for OpenAI, Azure OpenAI, and Gemini.
- Gemini, Vertex, and Azure OpenAI sessions support `sendMedia()` for image inputs such as `image/jpeg`.
- OpenAI supports `sendMedia()` for image inputs on `gpt-realtime`, `gpt-realtime-2`, `gpt-realtime-2.1`, `gpt-realtime-mini`, and `gpt-realtime-2.1-mini`, but not on the older `gpt-4o-*-realtime-preview`, `gpt-realtime-translate`, or `gpt-realtime-whisper` models.
- OpenAI Realtime sends `providerOptions.safety_identifier` as the `OpenAI-Safety-Identifier` header. Provider-executed MCP lifecycle and approval requests are emitted as `realtime-provider-data`; use `openAIRealtimeMcpApprovalResult()` with `session.sendToolResult()` to answer an approval request.
- OpenAI `gpt-realtime-translate` uses realtime translation mode and requires `translation.targetLanguage`; OpenAI `gpt-realtime-whisper` uses realtime transcription mode and emits transcript events without model audio output.
- Gemini and Vertex Live sessions request the audio output modality required by the current Google Live models. Enable `outputAudioTranscription` when application code also needs text output. Sessions can opt into typed `inputAudioTranscription`, `mediaResolution`, `affectiveDialog`, `proactiveAudio`, and `reasoning` setup fields where the selected model supports them. Gemini `gemini-3.1-flash-live-preview` rejects `affectiveDialog` and `proactiveAudio` before opening a WebSocket. The Gemini API shuts that preview down on 2026-11-17; the catalog no longer recommends it. Vertex `gemini-live-2.5-flash-native-audio` retires on 2027-03-31. For Gemini API preview-only Live features, pass `providerOptions: { apiVersion: "v1alpha" }`.
- Gemini and Vertex `gemini-3.5-live-translate-preview` sessions map `translation.targetLanguage` to Google Live `translationConfig.targetLanguageCode`, emit translated audio plus assistant transcript events, and reject tools, text input, image input, reasoning, and system instructions before the request is sent. Vertex availability still depends on the selected project, region, and model access.
- Qwen Realtime accepts callable tools with automatic selection; `toolChoice: "none"` is enforced locally by omitting tools. It rejects `"required"` and named-tool selection before opening the WebSocket. It also rejects `providerOptions.enable_search: true` combined with tools, except on `qwen-audio-3.1-realtime-flash`, which allows both. Output defaults to `modalities: ["text"]`; configure `voice` or `outputAudioMediaType` to request `modalities: ["text", "audio"]`. These validations intentionally fail closed against Qwen's current realtime contract.
- Advanced provider-specific session fields can still be passed through `RealtimeSessionConfig.providerOptions`.

For browser-driven interview-style flows, you can send camera frames through the shared contract on providers that support realtime image input:

```ts
import { createGemini } from "@zhivex-ai/gemini";

const gemini = createGemini({
  apiKey: process.env.GEMINI_API_KEY
});

const session = await gemini.realtimeModel!("gemini-3.1-flash-live-preview").connect({
  instructions: "Observe the camera feed and give concise interview feedback.",
  outputAudioMediaType: "audio/pcm",
  inputAudioTranscription: true,
  outputAudioTranscription: true,
  mediaResolution: "MEDIA_RESOLUTION_LOW",
  providerOptions: {
    apiVersion: "v1alpha"
  }
});

await session.sendMedia({
  data: jpegFrameBase64,
  mediaType: "image/jpeg"
});
```

## Live Agent Runtime

`streamLiveAgent()` sits one level above raw realtime sessions. It wires a realtime-capable model to local tools, tool approval policies, guardrails, telemetry, and optional state persistence.

```ts
import { streamLiveAgent, tool } from "@zhivex-ai/sdk";
import { createGemini } from "@zhivex-ai/gemini";
import { z } from "zod";

const gemini = createGemini({
  apiKey: process.env.GEMINI_API_KEY
});

const live = streamLiveAgent(
  {
    id: "voice-weather",
    model: gemini.realtimeModel!("gemini-live-2.5-flash-native-audio"),
    instructions: "Speak briefly and use tools when needed.",
    tools: {
      weather: tool({
        name: "weather",
        schema: z.object({ city: z.string() }),
        execute: async ({ city }) => ({ city, forecast: "sunny" })
      })
    }
  },
  {
    prompt: "How is Madrid today?",
    realtime: {
      outputAudioMediaType: "audio/pcm",
      outputAudioTranscription: true
    }
  }
);

for await (const chunk of live.textStream) {
  process.stdout.write(chunk);
}

const result = await live.collect();
console.log(result.outputText);
```

### Tool execution and checkpoints

`streamLiveAgent()` keeps its own realtime loop and uses the same tool journal, outcome rules, and revisioned checkpoints as `runAgent()`.

- Per-tool `isEnabled`, `inputGuardrails`, `outputGuardrails`, and `onError` run in the same order and with the same results as in `runAgent()`. `isEnabled` and input guardrails run before approval, and `isEnabled` runs again after it. A disabled tool before approval, invalid input for a tool with `isEnabled`, or a triggered guardrail fails the run. `onError` can replace an ordinary tool failure with an output, which output guardrails also check. It is not called for timeouts, cancellations, guardrail decisions, or unknown outcomes. Output guardrails run after the journal commit, as in `runAgent()`.
- With a store, each tool call is journaled under the provider's call id with the idempotency key `<idempotencyKey or runId>:<toolCallId>`. Completed and failed entries are replayed, and an open entry rejects with `ConflictError`.
- If a journaled tool returns and its output cannot be serialized or saved, the run fails with `IndeterminateToolExecutionError` and the journal entry stays open. A tool that returns `undefined` is journaled with `null`. When the store confirms that the completion was saved and only its acknowledgement was lost, the run continues with the persisted output.
- With [`externalEffects: true`](./TOOLS.md#tools-with-external-effects), a tool timeout or an unrecordable output fails the run the same way, with or without a store. Tools from `createMcpToolSet()` do so by default when `toolExecution.timeoutMs` expires after dispatch. A timeout of any other tool still fails the run with `Tool execution timed out after <n>ms.`
- `state.taskOutcome` reports the same projection as `runAgent()`. `needs_reconciliation` lists each unresolved call with its id, tool name, and idempotency key. Without a store, it lists the calls whose outcome was unknown. Checkpoints are written before and after each call, so a healthy in-flight call stays `in_progress`. Live approvals are immediate, so a denied call appears only as a tool error and the outcome is never `denied`.
- When a checkpoint is saved and only its acknowledgement is lost, the runtime recognizes its own revision and can still persist the failure.

### Cancellation and possible effects

Cancellation can leave an external effect unknown when it interrupts a tool with `externalEffects: true` after it started, an MCP call after dispatch, or the journal write that follows any tool. Without a store, this includes an interruption while output guardrails check such a call.

- If `abortSignal`, `connectOptions.signal`, or the run `timeoutMs` interrupts such a call, `collect()` still rejects with the abort or timeout error, and the status is still `cancelled` or `timed_out`. `state.error` keeps that message and adds `effectsPossible: true`, `retryable: false`, and `diagnosticCode: "INDETERMINATE_TOOL_EXECUTION"`. `state.taskOutcome` identifies the call.
- If the provider cancels only that call through `session.toolCallSignal()`, the conversation continues without a tool result. The call is checkpointed in `state.taskOutcome` and is not executed again in the same run.

Read these fields from the store, memory, `run-finish` telemetry, or the `agent-run-finish` event. The rejection of `collect()` does not carry them.

`reconcileAgentToolExecution()` refuses cancelled runs and moves other runs to `queued`, which `streamLiveAgent()` cannot resume. Resolve live operations in your application. See [external effect reconciliation](../AGENTS.md#external-effect-reconciliation-beta).

### Differences from `runAgent()`

Live agents run tools one at a time and use only `toolExecution.timeoutMs`. Unknown tools and invalid input return a tool error, except invalid input for a tool with `isEnabled`. There is no application `context` for tool hooks. Live agents take no worker lease, apply no `maxStateBytes` limit, propagate telemetry and memory hook failures, and also save failed states to memory.

### Compatibility

Public types, entry points, journal ids, and idempotency keys are unchanged, and states saved earlier remain readable. Review code that compared live state or telemetry exactly, because `state.taskOutcome` and the `agentName`, `startedAt`, and `finishedAt` telemetry fields are now present. Tools that declare `isEnabled`, guardrails, or `onError` now enforce them in live agents. Also review code that relied on an `undefined` journaled output failing, on a lost acknowledgement being reported as an error, or on an MCP timeout after dispatch rejecting with the timeout message.

Maintainers certify `streamLiveAgent()` separately from ordinary provider smoke.
The opt-in gate uses real Gemini, Qwen, and OpenAI realtime sessions, requires one
local tool execution, a non-empty post-tool response, and a closed session. See
the [realtime/live certification guide](../maintainers/AGENT_REALTIME_CERTIFICATION.md).

The [September provider certification](../maintainers/WEEKLY_PROVIDER_LIVE_2026_09_16.md)
records installed-package evidence for the new DeepSeek, Gemini, Anthropic, and
OpenAI surfaces, with Qwen-hosted DeepSeek tested separately.

