# Qwen Cloud audio and realtime

The Qwen provider separates three WebSocket protocols instead of sending every audio ID to the chat endpoint. Use the Qwen Cloud compatible base URL (`https://maas.qwencloudapi.com/compatible-mode/v1`); realtime and inference URLs follow the same host.

## Qwen Audio 4

Use a regional QwenCloud API key. This example uses Singapore and generates a WAV file for both transcription routes.

```ts
import { createQwen } from "@zhivex-ai/qwen";

const qwen = createQwen({
  baseURL: "https://ap-southeast-1.maas.qwencloudapi.com/compatible-mode/v1"
});
const clip = await qwen.speechModel!("qwen-audio-4-tts").generateSpeech({
  input: "Hola, ¿cuánto es dos más tres?",
  providerOptions: { format: "wav", sample_rate: 16000, language_hints: ["es"] }
});
const audio = { data: clip.audio, mediaType: clip.mediaType };
const recorded = await qwen.transcriptionModel!("qwen-audio-4-asr").transcribe({
  audio, language: "es", providerOptions: { diarization_enabled: true }
});
const streamed = await qwen.streamingASRModel("qwen-audio-4-asr-streaming").transcribe({
  audio, language: "es"
});
console.log(recorded.text, streamed.text);
```

- [TTS](https://docs.qwencloud.com/api-reference/speech-synthesis/qwen-audio-tts/client-events) uses the binary inference WebSocket for both `generateSpeech` and `streamSpeech`. It defaults to `longanhuan_v4` and MP3. For a seekable WAV file use `generateSpeech`, which finalizes the provisional length fields after synthesis. `streamSpeech` preserves the original streaming header. Use `duration` (0 to 60 seconds, 0 leaves it unspecified) and `speech_mode` (default `prosody`). The `similarity` mode and separate `speaker_timbre` and `speaker_prosody` controls require cloned voices.
- [Recorded ASR](https://docs.qwencloud.com/api-reference/speech-recognition/qwen-audio-asr/http-api) sends one native HTTP request. The result uses the accumulated top-level text. With diarization, read speaker IDs and timestamps from `rawResponse.sentences`. Use either `language` or up to four `providerOptions.language_hints`.
- [Streaming ASR](https://docs.qwencloud.com/api-reference/speech-recognition/qwen-audio-asr-streaming/client-events) accepts an async iterable through `streamTranscription`. Heartbeats are skipped. The optional `speakerId` requires the service to return a label. `speaker_diarization_enabled` is invitation-only and incompatible with disfluency removal.

### Audio 4 Live

```ts
const session = await qwen.realtimeModel("qwen-audio-4-live").connect({
  instructions: "Answer briefly in Spanish."
});
try {
  // Subscribe to session.eventStream() concurrently with the microphone loop.
  for await (const data of microphoneFrames) {
    await session.sendAudio({ data, mediaType: "audio/pcm", sampleRateHz: 16000, channels: 1 });
  }
} finally {
  await session.close();
}
```

[Live](https://docs.qwencloud.com/api-reference/qwen-audio-live/websocket-access) uses the `/api-ws/v1/live` sibling of the default realtime URL and waits for `session.updated`. A custom URL ending in `/realtime` is mapped to `/live`. Other custom paths are used unchanged. The session defaults to beta, Zhixia, text and audio output, and delegation disabled. It uses automatic turn detection. Send continuous mono PCM16LE at 16 kHz, including silence during pauses and after text input. A 20 ms frame is 640 bytes. `isFinal` does not force a turn. Start consuming events before sending input. Only active subscribers receive audio frames. Late readers can replay transcripts and lifecycle events. Consume 24 kHz PCM output and incremental `realtime-transcript` events with session timestamps. Keep reading through `realtime-end` for `providerMetadata.usage` after acknowledged closure.

Callable tools use automatic selection or `toolChoice: "none"`. Return each function result once with `sendToolResult`. For client delegation, set `delegation: { type: "client" }` and use `runRealtimeDelegations(session, { onDelegation })` for full-duplex operation. Inspect `realtime-delegation.providerMetadata` for the operation and targets. Use the **operation's own ID** with `appendContext({ kind: "commentary", delegationId, content })` for results. Use `context` for progress and `instructions` for follow-up questions. A cancellation reply means all targets stopped. Never send a success reply if cancellation was partial or uncertain. The adapter does not implement cancellation error replies, managed Responses delegation, manual interruption, session reconfiguration or WebRTC for this model.

### Verification and billing

Run the opt-in test with `QWEN_API_KEY` configured. It spends quota on one synthetic question and uses no microphone or voice enrollment.

```bash
QWEN_AUDIO4_INTEGRATION=1 bun run test:integration packages/qwen/tests/audio4.integration.test.ts
```

On 2026-12-31 the Singapore endpoint returned Spanish speech, recorded and streamed transcripts, recorded speaker labels, a spoken answer and final Live usage. Separate Live calls completed a function round trip and client task delegation. Streaming returned text without a speaker ID even with diarization enabled. This exercise does not assess multi-speaker accuracy or voice cloning.

[QwenCloud pricing](https://docs.qwencloud.com/developer-guides/getting-started/model-prices) bills TTS by character, ASR by duration and Live by active and standby seconds. The SDK leaves token rates unset for these IDs.

## Speech synthesis and recognition

```ts
import { createQwen } from "@zhivex-ai/qwen";

const qwen = createQwen({
  baseURL: "https://maas.qwencloudapi.com/compatible-mode/v1",
});
const speech = await qwen.speechModel!("qwen-audio-3.0-tts-flash").generateSpeech({
  input: "Hello.",
  voice: "longanhuan_v3.6",
  providerOptions: { format: "pcm", sample_rate: 16000 },
  timeoutMs: 20_000,
});
const transcript = await qwen.streamingASRModel("qwen-audio-3.0-asr-flash-streaming").transcribe({
  audio: { data: speech.audio, mediaType: "audio/pcm" },
  language: "en",
  timeoutMs: 20_000,
});
```

Audio 3.0 TTS uses `run-task`, waits for `task-started`, then sends text and `finish-task`. `streamSpeech` yields binary audio chunks and `generateSpeech` combines them. The default format is MP3 and default voice is `longanhuan_v3.6`. Provider options include rate, pitch, volume, sample rate, instructions and SSML. A connection closes on completion, failure, cancellation or early stream return. Tasks are not automatically retried, avoiding duplicate synthesis charges.

Streaming ASR accepts an `AsyncIterable<Uint8Array>` with `streamTranscription` for incremental results. Recorded audio can use `transcribe`. The inference transport sends binary audio only after the task acknowledgement. Transcript events preserve partial/final state, timestamps and native metadata. Hotwords, context and language hints are available through typed provider options. Default sample rate is 16 kHz. The adapter bounds a task to 32 MiB input/output and a default 60-second timeout; choose an explicit timeout for longer recordings. For asynchronous files and synchronous HTTP requests, see [native ASR](./QWEN_CLOUD_ASR.md).

Custom `realtimeConnectionFactory` implementations for inference audio must implement the optional `recvFrame()` and `sendBinary()` methods. The standard Bun/Node authenticated transport implements both, preserves JSON receive semantics, disables redirects, and bounds frames plus its receive queue. API keys remain server-side; browser bearer-authenticated WebSockets are unsupported.

## Realtime speech and Omni

```ts
const session = await qwen.realtimeModel("qwen3.8-omni-flash-realtime").connect({
  voice: "Tina",
  outputAudioMediaType: "audio/pcm",
  turnDetection: null,
  providerOptions: { video: { input: { representation_compact: "normal" } } },
});
await session.sendText("Say hello.");
// Consume session.eventStream(), then close when the conversation ends.
```

Audio 3.0 Flash/Plus, 3.1 Plus, and 3.1 Flash use the speech conversation protocol. Inputs are mono PCM16 at 16 kHz; outputs are PCM16 at 24 kHz. Image frames are rejected. Manual mode (`turnDetection: null`) commits final audio and optionally requests a response. Client events list `server_vad`, `smart_turn`, and `smart_turn_v2` for all four ids, so each of them accepts `smart_turn_v2`. `voiceprint_audio_list.*` events from those four models are provider data and do not close the session. Other Qwen realtime models still treat `voiceprint_audio_list.failed` as a session error. Audio 3.1 additionally accepts `output_audio.language`. Voice is fixed by the first session update; format and turn-detection updates are rejected after audio starts. The SDK does not inject a default voice. The documented 3.1 default is `longanqian_v3.1`; pass it explicitly.

`qwen-audio-3.1-realtime-flash` may enable callable tools and `providerOptions.enable_search` in the same session. Only that id checks `turnDetection.voiceprint_audio_urls` (one to five public HTTPS URLs, and only with `smart_turn` or `smart_turn_v2`) and requires `search_options.enable_source` to be a boolean when `search_options` is set. 3.0 Flash, 3.0 Plus, and 3.1 Plus still forward those fields unchanged and still reject tools together with web search. Flash also rejects `enable_thinking`. The catalog records a combined 262,144-token window, with 245,760 max input tokens and 16,384 max output tokens. It does not store one token price: text and audio rates differ, and Singapore differs from Beijing. The model page does not publish a cached-token rate or a separate web-search unit price.

International (Singapore) rates for `qwen-audio-3.1-realtime-flash`, USD per million tokens:

| Text input | Audio input | Text output | Audio output |
| --- | --- | --- | --- |
| $0.23 | $0.93 | $0.7 | $1.87 |

China (Beijing) rates on the same page are $0.212 text input, $0.848 audio input, $0.636 text output, and $1.696 audio output. Text-only responses use the text output rate. When a response contains both text and audio, only audio output is billed. Browser WebRTC remains limited to Omni realtime model IDs; Audio realtime, including 3.1 Flash, uses `realtimeModel()` over WebSocket.

Omni 3.8 accepts PCM16 input with 1, 2 or 4 interleaved channels. Layout must match (`mono`, `raw_mic_array`, `foa_ambix`). Output can be PCM or WAV at 8/16/24/48 kHz and event metadata reports the configured format. The default voice is Tina. Compact video (`normal`) reduces video tokens when fine detail is unnecessary; multichannel audio increases audio token cost. Set audio/video configuration before sending audio.

MCP servers use `providerOptions.mcpServers`, with HTTPS endpoints, unique labels, optional allowed tools and credentials. Approval defaults to `always`. Function and MCP tools can coexist; tools cannot coexist with web search. MCP discovery, approval and result events remain available as `realtime-provider-data`. Wait for tool discovery before requesting a response that needs those tools. On a pending `mcp_approval_request`, call `session.respondToMcpApproval(item.id, boolean)`. Unknown/duplicate approvals are rejected. After the parent `response.done`, call `session.createResponse()` once to continue from server-executed MCP results. MCP configuration cannot change during an active response.

## Validation evidence (2026-09-26)

Authenticated, bounded smoke tests used the existing key and short generated content:

| Route | Result |
| --- | --- |
| Audio 3.0 TTS Flash | `Hi.` produced 18,811 MP3 bytes |
| Audio 3.0 ASR Flash Streaming | Generated `Hello.` (28,160 PCM bytes) produced 7 transcript characters |
| Audio 3.0 Realtime Flash | Text request produced 38,400 PCM bytes, transcript and completed response |
| Omni 3.8 Realtime | Text request produced 46,080 PCM bytes, transcript and completed response |

An initial Omni request using legacy `Cherry` was rejected; the documented `Tina` voice succeeded. These tests validate the listed routes, not every language, premium model, multichannel device, MCP service, or transport. MCP, format validation, cancellation, binary framing and task failure handling are covered by deterministic tests. Browser WebRTC and an optional official-native AOQ bridge are described in [realtime transports](QWEN_REALTIME_TRANSPORTS.md); their live certification is separate.

The reusable smoke suite is opt-in (three tests exercising all four routes). It generates `Hello.` once as PCM and reuses those bytes for ASR; each test has a 30-second abort deadline and no paid retries:

```bash
QWEN_CLOUD_AUDIO_INTEGRATION=1 bunx vitest run --config vitest.integration.config.ts packages/qwen/tests/cloud-audio.integration.test.ts
```

The integration configuration reads `.env`; keep credentials there or in environment variables. The suite asserts results without logging audio, transcripts or secrets.

References: [TTS](https://docs.qwencloud.com/developer-guides/speech/realtime-streaming), [ASR client events](https://docs.qwencloud.com/api-reference/speech-recognition/fun-asr-realtime/client-events), [Audio realtime](https://docs.qwencloud.com/api-reference/qwen-audio-realtime/client-events), [Omni client events](https://docs.qwencloud.com/api-reference/real-time-multimodal/client-events), [MCP lifecycle](https://docs.qwencloud.com/api-reference/real-time-multimodal/interaction-process).
