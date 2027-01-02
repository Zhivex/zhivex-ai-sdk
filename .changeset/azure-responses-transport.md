---
"@zhivex-ai/azure-openai": minor
"@zhivex-ai/openai": minor
---

Run Azure OpenAI Responses on the shared `@zhivex-ai/openai/transport` engine. Streams now continue with `previous_response_id`, `store: false` replays earlier output, and assistant history includes a `responses_output` part. Rebuilt function calls are top-level items. `generate` rejects tool calls from incomplete or failed responses and reports malformed calls as `ProviderToolCallError`. Refusals, `topP`, `reasoning.includeThoughts`, and `providerOptions.text`, `tool_choice` and `headers` are honored. Shell and apply patch calls carry tool metadata and follow the documented wire format. Audio input now fails explicitly. Chat Completions is unchanged.

Add `encodeResponsesInput` and the opt-in `assistantTextFormat`, `normalizeShellOutput` and `stream.endAtTerminalEvent` options to `@zhivex-ai/openai/transport`.
