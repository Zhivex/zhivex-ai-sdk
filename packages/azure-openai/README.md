# @zhivex-ai/azure-openai

Azure OpenAI adapter for Zhivex AI SDK.

## Install

```bash
bun add @zhivex-ai/core @zhivex-ai/azure-openai
```

## Audio response limits

Azure transcription and speech responses are bounded before JSON parsing or binary buffering. Configure application-specific limits through `createAzureOpenAI({ responseLimits })`; defaults are 16 MiB for speech, 4 MiB for transcription JSON, and 64 KiB for error bodies.

Authenticated Azure OpenAI requests reject redirects so a `307` or `308` cannot replay the `api-key` header or request body to another origin. The adapter's explicit `rawFetch` escape hatch remains uncredentialed.

```ts
const azure = createAzureOpenAI({
  endpoint: process.env.AZURE_OPENAI_ENDPOINT,
  responseLimits: {
    speechBytes: 16 * 1024 * 1024,
    transcriptionBytes: 1024 * 1024
  }
});
```

## Capability notes

The adapter exposes model-specific agent capabilities at runtime and validates hosted Responses tools before sending requests. Tools such as `tool_search`, `computer_use_preview`, shell, apply patch, and skills are therefore accepted only for model families the SDK marks as supported.

```ts
import { createAzureOpenAI, azureOpenAIToolSearchTool } from "@zhivex-ai/azure-openai";
import { generateText, getAgentCapabilities } from "@zhivex-ai/core";

const azure = createAzureOpenAI({
  apiKey: process.env.AZURE_OPENAI_API_KEY,
  endpoint: process.env.AZURE_OPENAI_ENDPOINT
});

console.log(getAgentCapabilities(azure("gpt-5.4")).toolSearch);
console.log(getAgentCapabilities(azure("gpt-5.4-nano")).toolSearch);

await generateText({
  model: azure("gpt-5.4"),
  prompt: "Inspect the available project tools.",
  tools: {
    search: azureOpenAIToolSearchTool()
  }
});
```

Repository and full documentation:

- <https://github.com/Zhivex/zhivex-ai-sdk>

## Authentication, deployments, and retries

Pass `apiKey` or a `tokenProvider` function, not both. `tokenProvider` is called on every request and sends `Authorization: Bearer`. It ignores `AZURE_OPENAI_API_KEY`. `azureEntraTokenProvider(credential)` adapts a structural `getToken()` credential, so `@azure/identity` stays optional and is not a dependency. Use scope `https://cognitiveservices.azure.com/.default` for classic Azure OpenAI or `https://ai.azure.com/.default` for Foundry. A 401 becomes `AzureOpenAIAuthenticationError` and is not retried. The caller needs the Cognitive Services OpenAI User role.

Map opaque deployment names with `deployments: { "my-gpt": { model: "gpt-5" } }` or `providerOptions.baseModel`. The deployments map selects capabilities at construction. `baseModel` on a single call overrides that model for token limits and Responses versus Chat. Reasoning validation uses that per-call model when core calls `LanguageModel.resolveCapabilities`. `@zhivex-ai/core` 1.30.1 does not, so keep the base model in `deployments` for model-specific reasoning checks on that release. Reasoning chat models (`gpt-5`, `gpt-6`, `o1`, `o3`, `o4`, `codex-mini`) send `max_completion_tokens` even when `reasoning` is omitted.

### Deployment capabilities

Declare verified features for a deployment in `deployments[name].capabilities` or in `modelCapabilities`, keyed by deployment name or base model. When several apply, the deployment entry wins over the deployment name, which wins over the base model.

```ts
const azure = createAzureOpenAI({
  unknownModelCapabilities: "conservative",
  deployments: {
    production: { model: "gpt-5", capabilities: { vision: false } }
  },
  modelCapabilities: {
    "internal-finetune": { tools: true, toolChoice: true, structuredOutput: true }
  }
});
```

With `unknownModelCapabilities: "conservative"`, a deployment whose base model is not a recognized family supports text and streaming until you declare more. `providerOptions.baseModel` selects the profile for a single call. The default `"legacy"` policy keeps the historical capabilities, and `warnOnUnknownModel: true` logs unrecognized base models. See [Unknown models](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/reference/PROVIDERS.md#unknown-models).

Responses requests always go to `{endpoint}/openai/v1/responses` and include `model`, including when `apiVersion` selects the dated deployment path for Chat Completions. Calls that omit `maxRetries` retry twice. `retry-after-ms` and `x-ms-retry-after-ms` are honored with a small jitter. An HTTP 400 whose error code is `content_filter` is `AzureOpenAIContentFilterError` and is not retried. Usage reports cached input tokens and reasoning tokens when Azure sends them.

## Responses API

Select Responses with `providerOptions: { apiMode: "responses" }`. Hosted Responses tools and GPT-6 Astra select it automatically. The route uses the shared engine from `@zhivex-ai/openai/transport`, which this package installs as a dependency. Authentication, retries, typed HTTP errors, usage mapping and model rules stay in this adapter. Chat Completions is unchanged.

```ts
const result = await generateText({
  model: azure("gpt-5.4"),
  prompt: "Summarize the release notes.",
  reasoning: { effort: "low", includeThoughts: true },
  providerOptions: { apiMode: "responses", store: false, text: { verbosity: "low" } }
});
```

- **Continuation.** Generation and streaming both continue from the last stored response with `previous_response_id`. With `providerOptions.store: false`, the adapter replays the earlier output items, including the encrypted reasoning that Azure returns by default in that mode. Assistant messages keep those items in a `responses_output` `provider-data` part.
- **Rebuilt history.** When a turn has no stored output, function calls go out as top-level `function_call` items and assistant text as a string. History saved by earlier releases is still read. Its reasoning items are replayed only when they carry `encrypted_content`.
- **Options.** `providerOptions.text` and `providerOptions.tool_choice` reach the request when the shared options leave them unset. The nested `{ type: "function", function: { name } }` choice is converted to the flat Responses form. `reasoning.includeThoughts` requests a reasoning summary. `providerOptions.headers` adds request headers, such as `x-ms-oai-image-generation-deployment`, and cannot replace credentials.
- **Sampling.** `topP` is sent as `top_p`. Set `apiMode: "responses"` so core recognizes the option. Microsoft lists `top_p` as unsupported on most reasoning models, and Astra rejects it locally. `seed` and `stopSequences` warn and are omitted.
- **Results.** Refusals appear as text with `finishReason: "refusal"`. Tool calls from incomplete or failed responses, and malformed tool calls, fail with a non-retryable `ProviderToolCallError` (`AZURE_OPENAI_RESPONSE_FAILED` or `AZURE_OPENAI_MALFORMED_TOOL_USE`). A stream without a terminal event fails, with `AZURE_OPENAI_STREAM_INTERRUPTED` when hosted tools may have had effects.
- **Input and extensions.** Direct model calls encode file parts as `input_file`; the adapter does not advertise file input to core. Audio input, Programmatic Tool Calling and Multi-agent requests fail with `UnsupportedFeatureError`. `computer_call` items remain `provider-data`.
- **Shell and apply patch.** `azureOpenAIShellTool` requests the local shell environment. The default executor runs every command in `action.commands`, uses the call's `timeout_ms` when `timeoutMs` is unset, and returns `{ output: [...] }` for several commands. The output repeats the call's `max_output_length`. Calls are identified by `providerMetadata.responsesToolType`, so custom tool names work. Older history is recognized by the names `shell` and `apply_patch` unless an ordinary function declares that name. A shell or apply patch call for an undeclared tool stays `provider-data`.

The grounded model encodes its input the same way and reads text from output items.

See Microsoft's [Responses API guide](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/responses), [reasoning models](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/reasoning) and [shell tool](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/shells) documentation.

## GPT-6 Astra and Responses deployments

`azure("gpt-6-astra")` selects Responses by default for generation, structured output, callable tools, and streaming. For an opaque deployment name, select `providerOptions: { apiMode: "responses", baseModel: "gpt-6-astra" }` when the deployment name is not the model id. Reasoning validation uses that per-call `baseModel` on a core that calls `resolveCapabilities`. On core 1.30.1, put `gpt-6-astra` in `deployments` instead. Responses uses native `reasoning.effort` and flat named-function tool choices. Astra rejects unsupported reasoning efforts, temperature, and `top_p` before fetch. Azure deployment availability, API versions, and quotas remain account-specific.

See [Microsoft's model contracts](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/models-sold-directly-by-azure). Azure pricing is not copied from OpenAI's direct API.

### Chat Completions streaming guarantees

Chat Completions streams assemble parallel tool calls by their stream index and
emit validated calls after the terminal finish reason. The final `finish` event
includes usage even when Azure sends it in a separate trailing chunk. Streams
that end without a finish reason fail explicitly; length-limited or filtered
responses do not emit partial tool calls. Stopping stream iteration releases the
response body.

## GPT-6.2 Astra

Use `gpt-6.2-astra` or a dated deployment ID with the Astra Responses profile. For opaque names configure `deployments: { production: { model: "gpt-6.2-astra" } }` and call `azure("production")`. The wire request preserves the deployment name.
