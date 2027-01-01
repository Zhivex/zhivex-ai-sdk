# Qwen Cloud image, video and world APIs

Reviewed against the official Qwen Cloud and Alibaba Model Studio references on 2026-09-26.
Use the API host assigned to the key. A model published in another region or a Vidu model that has not been activated can still reject a correctly formed request.

## Images

### Qwen Image 3.5

Reviewed on 2026-12-30 against the [QwenCloud API](https://docs.qwencloud.com/api-reference/image-generation/qwen-image-editing) and [Model Studio synchronous and asynchronous protocols](https://help.aliyun.com/en/model-studio/qwen-image-generation-and-editing-api-reference). Configure the endpoint for your key. The example uses a Singapore Model Studio workspace.

```ts
import { createQwen } from "@zhivex-ai/qwen";
import { generateImage } from "@zhivex-ai/sdk";

const qwen = createQwen({
  apiKey: process.env.DASHSCOPE_API_KEY,
  workspaceId: process.env.QWEN_WORKSPACE_ID,
  region: "singapore"
});
const model = qwen.imageGenerationModel("qwen-image-3.5");
const first = await generateImage({
  model, prompt: "A red mug on an opaque white table", size: "1024*1024"
});
const edit = await generateImage({
  model, images: [first.images[0]!], prompt: "Make only the mug blue",
  providerOptions: { parameters: { consistent_edit: true, prompt_extend_mode: "agent" } }
});
const cutout = await generateImage({
  model, images: [edit.images[0]!], prompt: "Keep the mug and make the background transparent",
  providerOptions: { force_rgba: true, response_format: "b64_json" }
});
const png = cutout.images[0]!.data;
```

Each synchronous call sends one user message to `/services/aigc/multimodal-generation/generation`. For another edit, send the previous RGB result with the new instruction. Use one reference to control the base image. `consistent_edit` requires a reference and cannot be enabled with `force_rgba`. For RGBA output, describe the transparent regions explicitly.

- Supply up to ten references in order as HTTP(S) URLs or inline data. Use JPEG, PNG, BMP, TIFF, WebP or GIF up to 10 MB each. The service checks the actual image, including RGB channels, dimensions (1–8000 pixels per side) and aspect ratio (up to 10:1). The SDK does not download remote references.
- Set `count` to 1–6. Omit `size` for automatic resolution or use `width*height` with 512²–2048² total pixels and a ratio between 1:8 and 8:1. The `aspectRatio` presets are 1:1, 16:9, 9:16, 4:3 and 3:4. Omit `negativePrompt`.
- Pass native options directly or in `providerOptions.parameters`. Nested options override flat ones. Shared `count` and `size` override native `n` and `size`. Prompt rewriting defaults to `agent` for both generation and edits. Choose `direct` or set `prompt_extend: false` to disable rewriting. `enable_thinking` applies during rewriting. Other controls include `watermark` and integer `seed` from 0 through 2147483647.
- Save default PNG URLs from `images[].uri` within 24 hours. For one synchronous image, `response_format: "b64_json"` returns decoded bytes in `images[0].data` and the actual MIME type in `mediaType`. The original response includes usage and can contain signed URLs or inline data. Avoid logging it.

For an asynchronous URL job, call `model.submit()` with the same inputs. The adapter uses `/services/aigc/image-generation/generation` with the DashScope async header. The application controls polling and deadlines. This example checks once.

```ts
const job = await model.submit({ prompt: "A ceramic mug", count: 2 });
const status = await qwen.tasks.get({ name: job.name });
if (status.error) throw new Error("Image job failed");
if (status.done) {
  // Read the native task output from status.response.
}
```

[Singapore International list prices](https://docs.qwencloud.com/developer-guides/getting-started/model-prices) on 2026-12-30 were $0.008 per input image and $0.012 (1K) or $0.024 (2K) per output image. Other regions and scopes vary. The catalog leaves token rates unset.

#### Live verification

On 2026-12-30, the SDK generated a blue circle on white through the default international endpoint (`dashscope-intl.aliyuncs.com`). It passed the returned URL back with `consistent_edit: true` and requested `b64_json`. Both requests returned HTTP 200. Visual inspection of the two 512 × 512 PNGs confirmed the circle turned green and the background stayed white. This check covered synchronous generation and editing only.

To repeat the two-request integration test, set `QWEN_API_KEY` or `DASHSCOPE_API_KEY` for the selected endpoint. The test checks input and output counts, resolution, URL delivery and the decoded PNG header. It incurs generation and editing charges.

```bash
QWEN_EXTENDED_INTEGRATION=1 QWEN_IMAGE_35_EDIT=1 bun run test:integration packages/qwen/tests/qwen.integration.test.ts -t "edits a previous Qwen Image 3.5 result"
```

### Qwen Image 2.1 and 3.0

`qwen-image-2.1-pro` and `qwen-image-2.1-turbo` use the same synchronous multimodal generation endpoint as Image 3.0: `POST {taskBaseURL}/services/aigc/multimodal-generation/generation`. Generation and editing share that call. Pass up to ten reference images, `count` from 1 to 6, and `size` as DashScope `width*height` (512²–2048² total pixels, ratio 1:8–8:1). Omit size to let the service choose it. The current [image generation and editing API reference](https://www.alibabacloud.com/help/en/model-studio/qwen-image-generation-and-editing-api-reference) says only the `qwen-image-3.0` series accepts `negative_prompt`, so the adapter rejects it for both 2.1 ids before the request. `prompt_extend_mode: "agent"` is text-to-image only. Transparency has no parameter; the model decides from the prompt whether the PNG includes an alpha channel. Async image submission stays out of this path.

Published per-image rates are not token prices, so the catalog leaves the cost fields empty. [Qwen Image 2.1 Turbo](https://www.alibabacloud.com/help/en/model-studio/qwen-image-2-1-turbo) lists $0.016 per image in Singapore and $0.014133 in Beijing, Virginia, Frankfurt, Tokyo, and Hong Kong, at 120 RPM. [QwenCloud's Pro page](https://www.qwencloud.com/models/qwen-image-2.1-pro) lists $0.04 per image for the Singapore (`ap-southeast-1`) sample, 20 RPM, 10 concurrent requests, and an async queue of 200. A Model Studio regional price table for Pro was not on the pages reviewed on 2026-10-13, and Beijing availability of these two ids was not confirmed.

`qwen.imageGenerationModel("qwen-image-3.0")` and `qwen-image-3.0-pro` use that same synchronous endpoint. Pass up to three reference images, `count` from 1 to 6, and `size` as `width*height` (512²–2048² total pixels, ratio 1:8–8:1). Omit size to allow the service to choose it. `providerOptions.parameters` carries `prompt_extend`, `prompt_extend_mode`, `enable_thinking`, `watermark` and `seed`. Agent prompt enhancement is text-to-image only. Image 3.0 is the series that accepts `negative_prompt`.

```ts
const result = await qwen.imageGenerationModel("qwen-image-3.0").generateImage({
  prompt: "A blue circle on a white background.",
  count: 1,
  size: "512*512",
  maxRetries: 0,
  providerOptions: { prompt_extend: false, enable_thinking: false }
});
```

Vidu `vidu/vidu-image_reference2image` uses the asynchronous image-generation endpoint, returns an operation name, and accepts up to fourteen reference images. It produces exactly one PNG, with an explicit set of 1K/2K/4K sizes. Poll the returned operation with `qwen.tasks`; task completion exposes the image in `output.choices[].message.content[].image`.

## Image translation

```ts
const result = await qwen.imageTranslationModel("qwen-mt-image-2.0").translate({
  imageUrl: "https://example.com/product-label.png",
  sourceLanguage: "auto",
  targetLanguage: "es",
  imageSegment: true,
  terminologies: [{ src: "AI", tgt: "IA" }]
});
```

Version 2.0 defaults to synchronous output (`imageUrl`). Set `async: true` to receive `operationName` for task polling. The legacy `qwen-mt-image` model only supports asynchronous calls and has narrower language coverage. Translation accepts a public image URL; the client does not download it. Terminology, sensitive words and domain hints are sent as native `input.ext` fields. Translation and world mutations are never automatically retried.

## Video dialects

| Family | Image input | Controls |
| --- | --- | --- |
| Wan 3.0 / Prime | `input.media`: `first_frame`, `last_frame`, `reference_image`, `reference_video`, `reference_audio`, `file`, `link` | 2–30 seconds or `-1`, 480P/720P/1080P, adaptive ratio, audio toggle |
| HappyHorse 1.x I2V | Exactly one `first_frame` | 3–15 seconds, 480P/720P/1080P |
| HappyHorse 1.x R2V | 1–9 `reference_image` | Same duration/resolution, reference ordering preserved |
| HappyHorse video-edit | One `video` and up to five `reference_image` assets | Source duration/ratio retained, 720P/1080P, `audio_setting`: `auto` or `origin` |
| Vidu Q3 mix/ad/drama | 1–7 `image` | Model-specific duration and ratio converted to `size` |
| Vidu Q2 pro fast I2V | Exactly one `image` | 1–10 seconds, 720P/1080P; output follows source image ratio |
| PixVerse V6 t2v | No images | `size` as `width*height`, 1–15 seconds, optional `shot_type` `single` or `multi`, audio |
| PixVerse V6 it2v | Exactly one `image_url` | `resolution` `360P`–`1080P`, 1–15 seconds, optional `shot_type` |
| PixVerse V6 kf2v | One `first_frame` and one `last_frame` | `resolution` `360P`–`1080P`, 1–15 seconds; no `shot_type` |
| PixVerse V6 r2v | 1–7 `image_url` items, optional unique `ref_name` | `size` as `width*height`, prompt up to 2048 characters, 1–15 seconds |

Use `providerOptions.input.media` for multiple media assets and `providerOptions.parameters` for native parameters. The ordinary `image` argument maps to the correct first-image dialect. Wan first/last frames cannot be combined with reference assets; file and link are mutually exclusive and require prompt enhancement. Vidu drama supports 16:9/9:16 and may adjust duration to fit its story; billing follows actual duration.

PixVerse V6 (`pixverse/pixverse-v6-t2v`, `-it2v`, `-kf2v`, `-r2v`) is available only in Singapore. Point `baseURL` and `taskBaseURL` at `ap-southeast-1.maas.qwencloudapi.com`; a known Beijing, Hong Kong, Tokyo, Frankfurt, or Virginia host is rejected before the request. it2v sends `image_url`, not `first_frame`. kf2v needs both frames in `providerOptions.input.media`. t2v and r2v take `size` (`1280*720` and the other published `width*height` values), while it2v and kf2v take `resolution`. Duration is an integer from 1 to 15. r2v accepts 1 to 7 reference images. The model changelog describes r2v as 2 to 7; the create-task reference and the video-model table say 1 to 7, and the schema does not set a minimum of 2, so 1 is accepted and 0 or 8 is rejected. Optional `ref_name` values are unique, 1–30 characters, and referenced in the prompt as `@ref_name`. Images must be public HTTP(S) JPG, PNG, or WEBP URLs. `audio`, `watermark`, and `seed` (0 through 2147483647) are optional. `shot_type` is only valid for t2v and it2v.

```ts
const operation = await qwen.videoGenerationModel("wan3.0-video").generateVideo({
  prompt: "A blue circle gently moving on white.",
  durationSeconds: 2,
  aspectRatio: "1:1",
  maxRetries: 0,
  providerOptions: { resolution: "480P", audio: false, prompt_extend: false }
});
```

## HappyOyster REST lifecycle

`qwen.worlds(modelId)` supports `happyoyster-1.0-adventure`, `happyoyster-1.0-directing` and the invitation-only `happyoyster-1.0-acting`.

The client exposes create/buildStatus/get/list/delete, getTravelCredential, enterTravel/endTravel, travelStatus/listTravels/travelArtifacts, pauseTravel/resumeTravel, instructTravel, rewindTravel and updateScript. Adventure requires a first-frame image and perspective. Acting requires a first-frame image; portrait is the service default. Directing requires resolution and supports prompt-driven or structured ScriptList creation. Full script updates require exactly 45 uniquely numbered acts. Model-inapplicable control operations fail before sending a request. Server lifecycle/status remains authoritative: wait for the paused state before resume or rewind.

The endpoint uses `/api/v2/apps/{model}/openapi/v1`, derived from `taskBaseURL` ending in `/api/v1`. Both bare Open API response envelopes and public-gateway `output` envelopes are supported. Nonzero business codes are errors even with HTTP 200.

```ts
const worlds = qwen.worlds("happyoyster-1.0-directing");
const world = await worlds.create({
  resolution: "480p",
  creationModel: "scriptlist",
  scriptList: {
    synopsis: "A friendly robot waves.",
    acts: [{ turn: 1, content: "The robot waves at the viewer." }]
  }
});
// Poll worlds.buildStatus(world.encryptedWorldId) until ready before credential exchange.
```

## Browser RTC bridge

The optional `createQwenWorldRTC` bridge accepts a factory for the official `@happy-oyster/js-sdk` engine. The application installs that browser dependency separately; it is not bundled into the provider. Native Travel methods and events retain their original types, including `sendCommand`, `sendInstruct`, `can`, `on`, `onError`, pause/resume/rewind and end. The official SDK implements RTC playback and Adventure command transport. Our bridge configures the host/model/token, starts the session, and attempts cleanup if startup fails.

```ts
import { createQwenWorldRTC } from "@zhivex-ai/qwen";
import { HappyOysterEngine } from "@happy-oyster/js-sdk";

const rtc = createQwenWorldRTC(config => new HappyOysterEngine(config), {
  APIHost: "maas.qwencloudapi.com",
  model: "happyoyster-1.0-adventure",
  token: temporaryApiKey // st-..., issued by your authenticated backend
});
const travel = await rtc.startTravel({ ticket, videoElement, maxExperienceTimeSec: 60 });
try {
  // Subscribe to official SDK events and use travel.can(action) before controls.
} finally {
  await travel.end();
}
```

Never send the primary API key to the browser. A travel ticket is single-use; do not call REST `enterTravel` before `startTravel`, because the official SDK consumes the ticket itself. Creating a world does not start billable RTC playback. REST and mock bridge tests do not certify browser RTC playback.

## References

- [Qwen image generation](https://docs.qwencloud.com/api-reference/image-generation/qwen-text-to-image)
- [Qwen image editing](https://docs.qwencloud.com/api-reference/image-generation/qwen-image-editing)
- [Image translation](https://docs.qwencloud.com/api-reference/image-translation/qwen-mt-image/synchronous)
- [Wan 3.0](https://docs.qwencloud.com/api-reference/video-generation/wan30-video/create-task)
- [HappyHorse image-to-video](https://docs.qwencloud.com/api-reference/video-generation/happyhorse-image-to-video/create-task)
- [HappyHorse video editing](https://docs.qwencloud.com/api-reference/video-generation/happyhorse-video-editing/create-task)
- [HappyHorse reference-to-video](https://docs.qwencloud.com/api-reference/video-generation/happyhorse-reference-to-video/create-task)
- [Vidu image API](https://docs.modelstudio.console.alibabacloud.com/en/model-studio/vidu-image-generation-api-reference)
- [Vidu reference video API](https://docs.modelstudio.console.alibabacloud.com/en/model-studio/vidu-reference-to-video-api-reference)
- [Vidu first-frame API](https://docs.modelstudio.console.alibabacloud.com/en/model-studio/vidu-image-to-video-api-reference)
- [PixVerse V6 text-to-video](https://docs.qwencloud.com/api-reference/video-generation/pixverse-text-to-video/create-task)
- [PixVerse V6 image-to-video](https://docs.qwencloud.com/api-reference/video-generation/pixverse-image-to-video/create-task)
- [PixVerse V6 first and last frames](https://docs.qwencloud.com/api-reference/video-generation/pixverse-image-to-video-first-last/create-task)
- [PixVerse V6 reference-to-video](https://docs.qwencloud.com/api-reference/video-generation/pixverse-reference-to-video/create-task)
- [HappyOyster integration](https://docs.qwencloud.com/api-reference/world-model/happyoyster-integration-flow)
- [HappyOyster Web SDK](https://docs.qwencloud.com/api-reference/world-model/happyoyster-web-sdk-api-reference)

## Live evidence and reproducible checks

On 2026-09-26, using the available key on `maas.qwencloudapi.com`:

| Check | Result | Billable dimensions requested / returned |
| --- | --- | --- |
| Image3 generation | One image returned | One 512×512 image; prompt enhancement and thinking disabled |
| Image3 editing | One image returned using the previous result as reference | One 512×512 output, one input image |
| Wan3 generation | Task SUCCEEDED, video URL returned | Requested 2 seconds, 480P, silent; usage returned duration=2, output_video_duration=2, video_count=1, fps=30, SR=480 |
| MT image 2.0 | Synchronous image URL returned | One official Chinese-text sample translated to English; semantic quality not evaluated |
| HappyHorse 1.1 I2V | Task SUCCEEDED, video URL returned | One 3-second 480P output; usage duration=3, output_video_duration=3, video_count=1, SR=480 |
| Vidu image | Task FAILED: InvalidParameter | Product not activated for this account; no output returned |
| HappyOyster Directing | List, create, build-status, delete succeeded | Resolution 480p; status generating; deletion confirmed; no Travel started |

Full HappyOyster world build, script execution and actual browser RTC playback have contract tests and documentary evidence, not successful authenticated generation evidence in this run. Image translation completed on the official Chinese-text sample with English as target; the returned image was not inspected for semantic quality. No monetary total is inferred from dimensions or account promotions.

Reproduction is opt-in and incurs service usage. Normal `bun run test` skips these tests:

```bash
QWEN_CLOUD_MEDIA_INTEGRATION=1 bun --env-file=.env x vitest run --config vitest.integration.config.ts packages/qwen/tests/cloud-media.integration.test.ts
QWEN_CLOUD_WORLDS_INTEGRATION=1 bun --env-file=.env x vitest run --config vitest.integration.config.ts packages/qwen/tests/cloud-media.integration.test.ts
```

Media opt-in creates exactly one Image3 generation, one edit, and one Wan3 task. World opt-in creates and deletes one Directing world without entering an RTC travel. Neither path automatically retries a creation request. Video polling has a fixed deadline and never resubmits the task.

To reproduce the distinct MT-image, Vidu-image and HappyHorse first-frame routes, a third independent opt-in runs one of each (one image translation, one 1K image and one 3-second 480P video):

```bash
QWEN_CLOUD_EXTENDED_MEDIA_INTEGRATION=1 bun --env-file=.env x vitest run --config vitest.integration.config.ts packages/qwen/tests/cloud-media.integration.test.ts
```

An unavailable/unauthorized model fails an opted-in test; it is never counted as successful certification. The source dimensions, file size and media duration behind public URLs are verified by the service, since the SDK does not fetch reference URLs locally.
