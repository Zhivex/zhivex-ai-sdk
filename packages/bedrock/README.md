# @zhivex-ai/bedrock

AWS Bedrock adapter for Zhivex AI SDK.

## Install

Requires Node.js 20 or newer when running on Node, matching the AWS SDK runtime requirement.

```bash
bun add @zhivex-ai/core @zhivex-ai/bedrock
```

## Runtime modes

The default runtime uses Bedrock Runtime Converse through `@aws-sdk/client-bedrock-runtime`. This keeps existing users on the native AWS path and supports the shared SDK text, streaming, structured output, and callable tool loop.

```ts
import { createBedrock } from "@zhivex-ai/bedrock";

const bedrock = createBedrock({
  region: process.env.AWS_REGION,
  profile: process.env.AWS_PROFILE
});

const model = bedrock("anthropic.claude-haiku-5-5");
```

For production, prefer the standard AWS SDK credential chain: IAM roles, IAM Identity Center / SSO, profiles, or temporary credentials. For exploration and development, Amazon Bedrock API keys are also supported by setting the official `AWS_BEARER_TOKEN_BEDROCK` environment variable before creating the client:

```bash
export AWS_REGION=us-east-1
export AWS_BEARER_TOKEN_BEDROCK=...
```

You can also pass a Bedrock API key explicitly for native Converse:

```ts
const bedrock = createBedrock({
  region: "us-east-1",
  apiKey: process.env.AWS_BEARER_TOKEN_BEDROCK
});
```

Long-term Bedrock API keys are best kept to exploration and development. For production applications, use short-term credentials or IAM-based AWS SDK authentication.

`region` is optional. When it is omitted, the AWS SDK resolves `AWS_REGION`, `AWS_DEFAULT_REGION`, and the shared config profile. Pass `credentials` for a static identity or an AWS credential provider such as `fromTemporaryCredentials()`, and `profile` to select a shared config profile without mutating `AWS_PROFILE`. Clients constructed by this adapter use `maxAttempts: 1` so `maxRetries` is the only retry layer. Inject your own `client` to keep the AWS SDK retry mode.

Converse does not send the Anthropic Messages `anthropic-version` header. API version `2026-10-21` on Bedrock exists only for Claude 4.7 and later, and only on the Messages API. This adapter stays on Converse `inferenceConfig` and does not opt those requests into `2026-10-21`. A custom Messages transport can pass `anthropicVersion: "2026-10-21"` to `createAnthropicMessagesModel` from `@zhivex-ai/anthropic`; see that package for the local sampling and block checks.

Select the deployment with `languageModel(modelId)` or the callable provider. Converse rejects a conflicting `providerOptions.modelId` and unsupported audio or file parts before sending a command. It advertises shared reasoning controls only for families with a request mapper. For example, Nova Lite v1 has no shared reasoning controls.

Use `global.anthropic.claude-opus-5-6` or `global.anthropic.claude-sonnet-5-6` with Converse. Both require adaptive thinking, with effort from `low` to `max`. Omit manual budgets and forced tool choices. Check model access and the Opus retention requirement for your AWS account.

Converse accepts `reasoning` for Claude (adaptive thinking on current Sonnet, Opus, and Haiku 5 models, including effort `max`; `budgetTokens` on older Claude models). On those older models, `reasoning.effort: "none"` omits thinking instead of enabling the default budget. Amazon Nova 2 uses `reasoningConfig` and advertises `none`, `low`, `medium`, and `high`. DeepSeek R1 / gpt-oss round-trip reasoning blocks. The signature is stored as provider data and sent back on the next turn. `toolChoice: "none"` keeps tool definitions when the history already contains tool blocks. That portable tool loop is agent Tier B. It does not emit provider approval requests. `runtime: "openai"` is Tier A because that path exposes Responses hosted tools, remote MCP, and approval requests.

For Bedrock Mantle/OpenAI-compatible endpoints, opt in with `runtime: "openai"`. This mode sends generation requests to `${baseURL}/responses` and is the path for endpoint-dependent Responses features such as server tools or stateful Responses. Shared `reasoning` is sent as Responses `reasoning` (`effort`, `mode`, and `context`, and `summary: "auto"` when thoughts are requested). The runtime advertises those efforts, modes, and contexts, including `max`. `providerOptions.reasoning` still passes through and is merged underneath those fields. A specific `toolChoice` uses the Responses shape `{ "type": "function", "name" }`.

Mantle does not accept OpenAI `code_interpreter`. This runtime reports `codeExecution: false`, and `bedrockCodeExecutionTool()` rejects the tool before a request is sent. The tool types Mantle accepts are `function`, `mcp`, `custom`, `apply_patch`, `namespace`, `tool_search`, and `computer`. HTTP 4xx and 5xx responses, including a stream whose body looks complete, fail the stream with that status.

```ts
import { bedrockServerTool, createBedrock } from "@zhivex-ai/bedrock";
import { generateText } from "@zhivex-ai/core";

const bedrock = createBedrock({
  runtime: "openai",
  apiKey: process.env.BEDROCK_API_KEY,
  baseURL: process.env.BEDROCK_OPENAI_BASE_URL
});

await generateText({
  model: bedrock("openai.gpt-oss-120b-1:0"),
  prompt: "Use the available server tool if useful.",
  tools: {
    notes: bedrockServerTool({
      name: "notes",
      type: "server_tool",
      config: { id: "notes" }
    })
  }
});
```

AWS's Mantle examples use `OPENAI_API_KEY` and `OPENAI_BASE_URL`; pass those values explicitly as `apiKey` and `baseURL` if you use that naming. The adapter does not read them automatically so a real OpenAI configuration is not accidentally reused for Bedrock.

## AgentCore MCP

For AWS-native remote tool runtimes, keep `createBedrock({ runtime: "converse" })` on the native Converse path and expose AgentCore MCP as SDK-managed callable tools:

```ts
import { runAgent } from "@zhivex-ai/core";
import { createBedrock, createBedrockAgentCoreMcpToolSet } from "@zhivex-ai/bedrock";

const bedrock = createBedrock({
  region: process.env.AWS_REGION
});

const tools = await createBedrockAgentCoreMcpToolSet(
  {
    runtimeArn: process.env.AGENTCORE_RUNTIME_ARN,
    region: process.env.AWS_REGION,
    bearerToken: process.env.AGENTCORE_BEARER_TOKEN
  },
  {
    toolNamePrefix: "agentcore_",
    maxListPages: 20,
    maxListedTools: 2_000,
    listToolsTimeoutMs: 10_000,
    callToolTimeoutMs: 30_000
  }
);

const result = await runAgent(
  {
    model: bedrock("anthropic.claude-haiku-5-5"),
    tools,
    maxSteps: 4
  },
  {
    prompt: "Use the AWS AgentCore tools when useful."
  }
);
```

You can pass either `runtimeArn` plus `region` or an explicit AgentCore/Gateway MCP `endpoint`. The client sends JSON-RPC `tools/list` and `tools/call` over HTTP, follows opaque pagination cursors, forwards cancellation to `fetch`, and preserves the `Mcp-Session-Id` returned by AgentCore. Token acquisition is intentionally left to the application; pass `bearerToken` or a full `authorization` header value.

AgentCore tool annotations are untrusted by default, so SDK-managed tools require local approval even when the server advertises `readOnlyHint`. Set `trustServerToolAnnotations: true` only for a server whose annotation integrity you control. Destructive or open-world tools still require approval. Declared MCP `outputSchema` values are checked against `structuredContent`, and listing/calls are bounded by the configured page, tool-count, and timeout limits.

## Unknown models

Unrecognized model IDs keep their historical capabilities by default. Pass `unknownModelCapabilities: "conservative"` to limit them to text and streaming, `modelCapabilities` to declare verified features by model ID, and `warnOnUnknownModel: true` to log unrecognized IDs. Both runtimes apply it. Application inference profile ARNs and other opaque IDs count as unknown. See [Unknown models](https://github.com/Zhivex/zhivex-ai-sdk/blob/main/docs/reference/PROVIDERS.md#unknown-models).

Repository and full documentation:

- <https://github.com/Zhivex/zhivex-ai-sdk>

## GLM 5.4

Use `global.zai.glm-5.4` or `us.zai.glm-5.4` with Converse. The [Bedrock model card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-zai-glm-5-4.html) lists cross-region profiles. Shared reasoning efforts `low`, `high` and `max` map to `additionalModelRequestFields.reasoning_effort`. Omit the effort to use the provider default.
