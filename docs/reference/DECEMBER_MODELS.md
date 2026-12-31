# December 2026 model support

The December 30 SDK catalog includes 364 entries across 15 providers. Some entries retain historical lifecycle data. A model ID identifies a deployment on a particular host. Its capabilities, prices and account requirements can differ on another host.

## Choosing a route

| Host | Model IDs | SDK entry point and limits |
| --- | --- | --- |
| [Anthropic](../../packages/anthropic/README.md#claude-opus-56-and-sonnet-56) and [Vertex](../../packages/vertex/README.md#claude-on-vertex) | `claude-opus-5-6`, `claude-sonnet-5-6` | Always-on adaptive thinking, default effort `medium`. Keep signed history intact. Only Vertex exposes Opus 5.6 fast mode here. |
| [Bedrock](../../packages/bedrock/README.md) | `global.anthropic.claude-opus-5-6`, `global.anthropic.claude-sonnet-5-6` | Use Converse with adaptive reasoning and automatic tool choice. |
| [MiniMax](../../packages/minimax/README.md) | `MiniMax-M4`, `MiniMax-M4-Highspeed` | `createMiniMax()` uses Chat Completions. Text, images, callable tools, streaming and reasoning. |
| [Meta](../../packages/meta/README.md) | `muse-ember-1.1`, `muse-ember-1.0` | Standard mode through Chat Completions and Responses. Choose 1.1 for new work. |
| Meta | `muse-image-2.0`, `muse-video-2.0` | `imageGenerationModel` and `videoGenerationModel`. Image edits use references. Video jobs are polled and downloaded as MP4. |
| [Gemini](../../packages/gemini/README.md) | `gemini-decision-2` | Pass the ID to `decisionModel`. Predicate probabilities may include 0 and 1. Recalibrate application thresholds when migrating. |
| Gemini | `gemini-transcribe-1`, `gemini-transcribe-live-1` | `transcriptionModel` for uploaded audio. Use `realtimeModel` with transcription mode for live captions. |
| Gemini | `gemini-live-1`, `gemini-live-duplex-1` | WebSocket sessions. Live 1 uses BidiGenerateContent. Duplex uses Live Interactions and requires continuous audio. |
| Gemini | `lyria-4` | `musicGenerationModel` through Interactions with optional instrumental audio and edit history. |
| [Gemini](../../packages/gemini/README.md#gemini-helium) and [Vertex](../../packages/vertex/README.md#gemini-helium) | `gemini-helium` | Use `generateText` or `streamText` with `minimal`, `low`, `medium`, `high` (default) or `xhigh` reasoning. Vertex supports `global` and `us`. |
| Gemini and Vertex | `gemini-nano-banana-3` | `imageGenerationModel` supports text prompts and reference images. On Vertex use the global endpoint. Set `providerOptions.generationConfig.imageConfig.background` to `"TRANSPARENT"` for PNG output. |
| [Vertex](../../packages/vertex/README.md) | `gemini-4-carbon` | Low, medium or high thinking. Omit sampling overrides and explicit cache references. |
| [Qwen](../../packages/qwen/README.md) | `qwen4-35b-a3b`, `qwen-audio-3.1-understanding`, `qwen-image-3.5` | [Image 3.5](../providers/qwen/QWEN_CLOUD_MEDIA.md#qwen-image-35) supports generation, iterative editing and transparent output. Qwen4 uses Chat or Responses. Audio Understanding uses the native international endpoint by default or an explicit workspace. |
| [Azure OpenAI](../../packages/azure-openai/README.md) | `gpt-6.2-astra` | Pass the deployment ID. For a custom deployment name specify the base model and API mode explicitly. |
| [Bedrock](../../packages/bedrock/README.md) | `us.zai.glm-5.4`, `global.zai.glm-5.4` | Converse maps low, high or max effort to additional request fields. |
| [Ollama](../../packages/ollama/README.md) | `qwen4`, `qwen4:35b-a3b`, `deepseek-v4.1-flash:cloud`, `deepseek-v4.1-flash:1214-cloud` | Use the exact local or cloud tag. Account access is required for cloud inference. |
| [DeepSeek](https://api-docs.deepseek.com/updates/) | `deepseek-flash` | The direct API moved this ID to V4.1 Flash 1214. Existing clients keep the same ID. |

### OpenRouter

The following [OpenRouter](../../packages/openrouter/README.md) routes have explicit profiles for image input, callable tools and reasoning. The SDK keeps its conservative policy for other unknown IDs.

| Route | Reasoning control | Native JSON schema |
| --- | --- | --- |
| `anthropic/claude-opus-5.6`, `anthropic/claude-sonnet-5.6` | low, medium, high, xhigh, max | Yes |
| `openai/gpt-6.3-astra` | low, medium, high, xhigh, max | Yes |
| `minimax/minimax-m4` | low, medium, high, xhigh, max | No |
| `deepseek/deepseek-v4.1-flash-1214` | none, low, high, max | Yes |
| `meta/muse-ember-1.1` | minimal, low, medium, high, xhigh, max | Yes |
| `qwen/qwen4-35b-a3b` | none, low, high, xhigh | Yes |
| `qwen/qwen3.8-flash-next` | `budgetTokens` | Yes |

Use `imageGenerationModel("google/gemini-nano-banana-3")` or `musicGenerationModel("google/lyria-4")` for media. The music adapter collects the Chat Completions audio stream into a single result. OpenRouter prices reflect a snapshot of default routes. Verify provider selection and charges before relying on estimates.

## Migration

- [Meta](https://dev.meta.ai/help/policies-and-privacy/contributor-tier) retired both Spark Contributor IDs on December 16. Switch to `muse-spark-1.3` or `muse-spark-1.2` in Standard mode.
- [xAI](https://docs.x.ai/developers/release-notes) retired `grok-build-0.1` on November 19. Use `grok-4.7` for coding and tool workflows.
- [Google](https://aistudio.google.com/docs/changelog) shut down `lyria-realtime-exp` on December 15. Lyria 4 generates songs asynchronously from the application's perspective and cannot replace an interactive music stream.
- Use `gemini-4-carbon` and `gemini-omni-1.2-flash` for new Gemini API requests. Argon and Omni 1.1 now redirect for existing projects.
- Replace Gemini API `gemini-3.1-flash-tts-preview` by December 18 with `gemini-3.8-flash-tts` or `gemini-3.8-flash-lite-tts`. [Vertex](https://docs.cloud.google.com/gemini/platform/models/model-versions) lists March 31, 2027 for `gemini-live-2.5-flash-native-audio`.

## Live checks on December 16, 2026

The [opt-in smoke script](../../scripts/smoke/december-models-live.ts) passed 41 distinct cases with local credentials. This covered 15 of the 30 new catalog entries and two existing direct routes. A passing case confirms the response contract for the named operation on the tested account. It does not establish account availability, media quality, all model features or release certification.

| Host | Passed | Checks |
| --- | ---: | --- |
| Gemini | 8 | Decision 2 predicate, Transcribe 1, Transcribe Live 1, Live 1 and Duplex PCM, Nano Banana 3 transparent PNG and opaque JPEG, Lyria 4 MP3 |
| Meta | 14 | Ember 1.0 and 1.1 generation and streaming via Chat and Responses, one tool loop and one native schema per model, Muse Image PNG, Muse Video four-second job and MP4 download |
| Qwen | 10 | Qwen4 35B generation, streaming, tool loop and structured output on both routes, Audio Understanding synchronous and incremental transcription using the default international endpoint. Native schema uses Chat. Responses uses prompted JSON and local validation. |
| Vertex | 5 | Carbon generation, streaming, tool loop and native JSON, Nano Banana 3 PNG on the global endpoint |
| OpenAI and DeepSeek | 4 | Direct GPT-6.3 Astra and DeepSeek Flash generation and streaming. OpenRouter and Azure require independent checks. |

Ollama returned HTTP 404 for the absent local Qwen4 model and HTTP 401 for the DeepSeek cloud tag. No new weights were installed. MiniMax, Azure OpenAI, Bedrock and OpenRouter had no configured credentials for this run. Offline tests cover these adapters.

Build first. The script requires explicit case names, runs them sequentially with no request retries, and returns a nonzero exit code for missing credentials or failed checks. Running without arguments lists cases without making calls. Each selected operation can incur charges. Audio input uses the repository's short hello-world fixture. For Vertex, configure ADC, `GOOGLE_CLOUD_PROJECT` and `VERTEX_INTEGRATION_USE_ADC=1`.

```bash
bun run build
bun run scripts/smoke/december-models-live.ts decision transcribe gemini-transcribe-live-1 gemini-live-1 gemini-live-duplex-1
bun run scripts/smoke/december-models-live.ts qwen4-chat qwen4-chat-stream qwen4-chat-tools qwen4-chat-json qwen4-responses qwen4-responses-stream qwen4-responses-tools qwen4-responses-json qwen-audio qwen-audio-stream
bun run scripts/smoke/december-models-live.ts muse-ember-1.0-chat muse-ember-1.0-chat-stream muse-ember-1.0-chat-tools muse-ember-1.0-responses muse-ember-1.0-responses-stream muse-ember-1.0-responses-json
bun run scripts/smoke/december-models-live.ts muse-ember-1.1-chat muse-ember-1.1-chat-stream muse-ember-1.1-chat-json muse-ember-1.1-responses muse-ember-1.1-responses-stream muse-ember-1.1-responses-tools
bun run scripts/smoke/december-models-live.ts carbon carbon-stream carbon-tools carbon-json astra astra-stream deepseek deepseek-stream
bun run scripts/smoke/december-models-live.ts gemini-image gemini-jpeg vertex-image meta-image lyria meta-video
```
