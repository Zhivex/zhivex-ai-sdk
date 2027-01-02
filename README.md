# Zhivex AI SDK

The TypeScript SDK for governed AI agents. Budgets, redaction, audit records, and signed approvals ship in the same layer as `generateText`, tools, and durable sessions. [Zhivex Harness](https://github.com/Zhivex/zhivex-harness) is the reference implementation.

Use the same TypeScript calls on Bun and Node.js across 15 provider adapters. Install only the adapters you use and check [model and endpoint capabilities](./docs/reference/PROVIDERS.md#provider-compatibility) before switching.

[![npm](https://img.shields.io/npm/v/@zhivex-ai/sdk)](https://www.npmjs.com/package/@zhivex-ai/sdk)
[![CI](https://github.com/Zhivex/zhivex-ai-sdk/actions/workflows/ci.yml/badge.svg)](https://github.com/Zhivex/zhivex-ai-sdk/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/Zhivex/zhivex-ai-sdk)](./LICENSE)
[![SLSA provenance](https://img.shields.io/badge/provenance-SLSA-blue)](https://www.npmjs.com/package/@zhivex-ai/sdk)

## Quick Start

### 1. Hello world

Install the current release from the npm `latest` tag. Keep the API key on the server.

```bash
bun add @zhivex-ai/sdk
```

```ts
import { generateText, openaiCompatible } from "@zhivex-ai/sdk";

const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) throw new Error("Set OPENAI_API_KEY.");

openaiCompatible({
  name: "openai",
  baseURL: "https://api.openai.com/v1",
  apiKey,
  register: true
});

const { text } = await generateText({
  model: "openai/gpt-6-astra",
  prompt: "Hello"
});

console.log(text);
```

`register: true` makes the `"provider/model"` string resolve. Unknown providers and a missing `apiKey` throw `ModelResolutionError` before any request. pnpm and Yarn install the same package. See the [consumer compatibility matrix](./SUPPORT.md#installation-and-consumer-compatibility).

### 2. Governance

The production policy is opt-in. A basic `createAgent()` has no production budget. This example applies the policy explicitly and creates a separate ledger that omits the raw prompt.

```bash
bun add @zhivex-ai/sdk @zhivex-ai/openai
```

```ts
import {
  applySafetyPolicyToAgent,
  createAgent,
  createAgentRunLedger,
  createProductionSafetyPolicy,
  runAgent
} from "@zhivex-ai/sdk";
import { createOpenAI } from "@zhivex-ai/openai";

const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });

const agent = applySafetyPolicyToAgent(
  createAgent({
    model: openai("gpt-6-astra"),
    instructions: "Answer support questions in one paragraph."
  }),
  createProductionSafetyPolicy()
);

const result = await runAgent(agent, {
  prompt: "Customer jane@example.com cannot sign in. Draft a reply."
});

console.log(result.outputText);
console.log(createAgentRunLedger(result.state));
```

`createProductionSafetyPolicy()` sets a budget of 6 steps, 8 tool calls, 1 tool error, and 20,000 total tokens, redacts credentials and email addresses, and requires approval for sensitive tool names. Configure approval signing separately. CI runs `examples/sdk/governed-quickstart.ts` without credentials. See the [Quickstart](./docs/QUICKSTART.md) for a longer walkthrough.

Server runtimes only: Node.js, Bun, route handlers, or workers. Browser clients call your backend. Bedrock requires Node.js 20+, and Vertex requires Node.js 22+. See [SUPPORT.md](./SUPPORT.md).

The base installation includes authenticated WebSockets for Node.js and Bun. Only [Vertex gRPC prediction streams](./packages/vertex/README.md) require the extra Google client. Install it with `npm install '@google-cloud/aiplatform@^7.10.1'` if you use those streams.

## Why Zhivex

1. **Configurable governance.** Use `applySafetyPolicyToAgent` to enable the production preset. Add an approval queue with `createAgentApprovalQueue` (stable), audit records with `createAgentAuditRecord` (beta), or an egress allowlist with `createEgressPolicy` (experimental). See the [Governance kit](./docs/GOVERNANCE.md).
2. **Portable calls.** Adapters share `generateText`, `streamText`, tools, and agent contracts. Available features vary by model and endpoint.
3. **Native provider features.** [OpenAI GPT-Live-1.2 voice](./docs/OPENAI_LIVE.md), [Qwen Image 3.5 generation and editing](./docs/providers/qwen/QWEN_CLOUD_MEDIA.md#qwen-image-35), [Qwen Audio 4 speech, transcription and Live](./docs/providers/qwen/QWEN_CLOUD_AUDIO.md#qwen-audio-4), DeepSeek FIM, Gemini and Vertex media, and Kimi Formula tools stay reachable on the shared contract.
4. **Durable on your own database.** Sessions and `resumeAgent` are stored in Postgres, SQLite, or a file you operate. Use `createPostgresSessionService()` in production. File stores are for local development.
5. **An honest stability contract.** Every runtime export is `stable`, `beta`, or `experimental`. `getApiStability()` reads that label, and CI fails if an export is unclassified. See [STABILITY.md](./STABILITY.md).

## When to use Zhivex

Use Zhivex for a TypeScript service that calls more than one provider, needs those providers' native features, and stores agent sessions in a database you already operate.

| Choose | When it fits |
| --- | --- |
| Zhivex AI SDK | Governed TypeScript agents: budgets, redaction, audit records, signed approvals, sessions in your own Postgres or SQLite, and a per-export stability manifest. |
| [Vercel AI SDK](https://ai-sdk.dev) | You want the largest provider ecosystem, `useChat` as the default UI, or durable human-in-the-loop inside Vercel Workflows (`WorkflowAgent`). |
| [Mastra](https://mastra.ai) | You want a full agent framework rather than a thin SDK layer. |
| [OpenAI Agents SDK](https://openai.github.io/openai-agents-js/) | The product stays on OpenAI, including that SDK's multi-agent, voice, and `RunState` approvals. |

Vercel AI SDK, Mastra, and OpenAI Agents also implement durable human-in-the-loop. Coming from Vercel AI SDK Core, start with the [migration guide](./docs/MIGRATION.md). An existing `useChat` UI can call a Zhivex backend through `@zhivex-ai/react/compat` (beta). The model resolver is stable. `@zhivex-ai/sdk/beta` still exports it as a deprecated alias. See [MODEL_RESOLVER.md](./docs/MODEL_RESOLVER.md).

This SDK is server-side, and one person maintains it.

## Providers

Capability differs by adapter. Tiers describe agent support in this SDK:

| Tier | Surfaces |
| --- | --- |
| Tier A | OpenAI text and realtime conversation, Azure OpenAI text and realtime, and Bedrock with `runtime: "openai"` |
| Tier B | xAI, Meta, Anthropic, Gemini and Vertex text, Qwen text Responses, Qwen Audio realtime, Qwen 3.8 Omni Flash realtime, DeepSeek, Z.ai, and Bedrock Converse |
| Tier C | MiniMax, OpenRouter, Kimi, Ollama, Qwen Omni language models, Qwen LiveTranslate, Gemini and Vertex live translate/transcribe, Vertex chat without tools, and other tool-less media or realtime surfaces |

`deriveAgentSupportTier()` computes the tier from capability flags. Tier A requires callable tools, approval-capable remote MCP, and hosted web search, or the same approvals on a tool-capable realtime session that already declares them. Tier B requires callable tools and `durableAgent`. Tier C is everything else. A new Tier A declaration needs a passed live certification; provider documentation alone does not promote a surface. Qwen 3.8 Omni Flash realtime stays Tier B. Live certification is a separate column in the capability matrix. Many unsupported combinations are rejected before the request is sent.

Generation checks the model and messages selected by `prepareStep` before each provider call. Per-call profiles such as Azure `providerOptions.baseModel` participate in validation. Unsupported audio input fails before dispatch. When using Gateway, choose the model through the route target. See [routing and model identity](./docs/ARCHITECTURE.md#routing-and-model-identity).

`generateText()` and `streamText()` infer the type of `result.output` from `output: Output.object({ schema })`. Structured output, tools, and agents accept Zod or any [Standard Schema](./docs/reference/GENERATION.md#standard-schema) validator. `toolsContext`, `stepNumber`, and `inputSchema` on `tool()` are [deprecated aliases](./docs/reference/GENERATION.md#deprecated-generation-aliases).

Set `unknownModelCapabilities: "conservative"` on an adapter to stop assuming features for [unrecognized model IDs](./docs/reference/PROVIDERS.md#unknown-models). Use the [capability matrix](./docs/reference/PROVIDERS.md#provider-compatibility) to compare features and the [dated evidence by adapter](./docs/reference/PROVIDERS.md#provider-evidence-by-adapter) to check tested models, source and installed coverage, and expiry.

Use `openai("gpt-6.3-astra")` or resolve `openai/gpt-6.3-astra` for Astra 6.3. See the [OpenAI adapter](./packages/openai/README.md) for audio input and reasoning controls and [model and provider updates](./docs/MODEL_UPDATES.md) for catalog changes.

Teams with [Grok 5 Beta access](./packages/xai/README.md#grok-5-beta) can use `xai("grok-5-beta")` with the global Responses API. Reasoning defaults to `medium` and supports `max`.

## Supported Packages

| Package | Purpose |
| --- | --- |
| [`@zhivex-ai/sdk`](./packages/sdk/README.md) | Start here. Public entry point that re-exports the high-level API from core, with focused subpaths such as `@zhivex-ai/sdk/generation` and `@zhivex-ai/sdk/agents`. |
| [`@zhivex-ai/agents`](./packages/agents/README.md) | Agent-only facade for the portable runtime, stores, and safety helpers. |
| [`@zhivex-ai/core`](./packages/core/README.md) | Shared contracts, streams, catalog utilities, and generation primitives. Installed with every adapter. |
| [`@zhivex-ai/react`](./packages/react/README.md) | Headless chat state, SSE transport, and accessible components. |
| [`@zhivex-ai/gateway`](./packages/gateway/README.md) | In-process policy routing and fallback across registered adapters. |
| [`@zhivex-ai/trace-viewer`](./packages/trace-viewer/README.md) | Local read-only viewer for governance ledgers and OpenTelemetry span files. |
| [`@zhivex-ai/ag-ui`](./packages/ag-ui/README.md) | Opt-in AG-UI 1.0 stream adapter and client approval gate. Not part of [`@zhivex-ai/sdk`](./packages/sdk/README.md). |
| [`@zhivex-ai/sandbox-docker`](./packages/sandbox-docker/README.md) | Experimental reference Docker execution environment for workspace agents. |

Provider adapters: [`@zhivex-ai/openai`](./packages/openai/README.md), [`@zhivex-ai/anthropic`](./packages/anthropic/README.md), [`@zhivex-ai/gemini`](./packages/gemini/README.md), [`@zhivex-ai/vertex`](./packages/vertex/README.md), [`@zhivex-ai/azure-openai`](./packages/azure-openai/README.md), [`@zhivex-ai/bedrock`](./packages/bedrock/README.md), [`@zhivex-ai/xai`](./packages/xai/README.md), [`@zhivex-ai/meta`](./packages/meta/README.md), [`@zhivex-ai/qwen`](./packages/qwen/README.md), [`@zhivex-ai/kimi`](./packages/kimi/README.md), [`@zhivex-ai/deepseek`](./packages/deepseek/README.md), [`@zhivex-ai/zai`](./packages/zai/README.md), [`@zhivex-ai/minimax`](./packages/minimax/README.md), [`@zhivex-ai/openrouter`](./packages/openrouter/README.md), and [`@zhivex-ai/ollama`](./packages/ollama/README.md).

## Documentation

- [December 2026 model support and migrations](./docs/reference/DECEMBER_MODELS.md) covers [Claude Opus 5.6 and Sonnet 5.6](./packages/anthropic/README.md#claude-opus-56-and-sonnet-56), MiniMax M4, [Gemini Helium](./packages/gemini/README.md#gemini-helium), Gemini Live and Duplex, Lyria 4, Meta media, Qwen4 and new hosted routes.

- [Docs site](https://sdk.zhivex.ai) and the [guide index](./docs/README.md)
- [Reading and hiding reasoning](./docs/reference/GENERATION.md#reading-and-hiding-reasoning) across providers, with opt-in support in `@zhivex-ai/react` and `@zhivex-ai/ag-ui`.
- [Quickstart](./docs/QUICKSTART.md), [governance kit](./docs/GOVERNANCE.md), [agents](./docs/AGENTS.md), [production](./docs/PRODUCTION.md), [Next.js](./docs/NEXTJS.md), and [server-side chat](./docs/SERVER_CHAT.md)
- [Migration](./docs/MIGRATION.md), [workflows](./docs/WORKFLOWS.md), [MCP HTTP](./docs/MCP_HTTP.md), [experimental MCP stdio](./docs/MCP_STDIO.md), [experimental MCP server](./docs/MCP_SERVER.md), [experimental A2A](./docs/A2A.md), and [gateway routing](./docs/GATEWAY.md)
- [Model and provider updates](./docs/MODEL_UPDATES.md), [performance tuning](./docs/PERFORMANCE.md), and [release notes](https://github.com/Zhivex/zhivex-ai-sdk/releases)
- [Examples](./examples/README.md), [stability](./STABILITY.md), [support](./SUPPORT.md), and [versioning](./VERSIONING.md)

## The Zhivex family

For durable agents, see [recovering runs](./docs/AGENTS.md#recovering-agent-runs) for scoped reads, partial approvals and validation after a worker restart.

**Reference implementation.** [Zhivex Harness](https://github.com/Zhivex/zhivex-harness) is the governed runtime built on this SDK, including the coding agent Zhivex Code. The SDK remains the public TypeScript contract underneath: generation, tools, agents, sessions, and gateway.

The same concepts exist for Python in the [Zhivex AI SDK for Python](https://github.com/Zhivex/zhivex-ai-sdk-py) (`zhivex-ai-sdk` on [PyPI](https://pypi.org/project/zhivex-ai-sdk/)).

## Repository Layout

```text
packages/
  core/           Shared contracts, runtime helpers, streams, middleware, catalog
  sdk/            Aggregated public API
  agents/         Agent-first facade over the core runtime
  react/          React chat state, transport, components, and styles
  openai/         OpenAI adapter
  xai/            xAI Grok adapter
  meta/           Meta Model API adapter
  azure-openai/   Azure OpenAI adapter
  anthropic/      Anthropic adapter
  gemini/         Gemini adapter
  vertex/         Vertex AI adapter
  qwen/           Qwen adapter
  kimi/           Kimi adapter
  deepseek/       DeepSeek adapter
  minimax/        MiniMax M4 adapter
  zai/            Z.ai GLM adapter
  openrouter/     OpenRouter adapter
  bedrock/        AWS Bedrock adapter
  ollama/         Ollama adapter
  gateway/        Routing and fallback package
  sandbox-docker/ Reference Docker execution environment
  trace-viewer/   Local ledger and OpenTelemetry span viewer
  ag-ui/          Opt-in AG-UI stream adapter and client approval gate
```

Development uses Bun workspaces, TypeScript project references, and Vitest. See [contributing](./CONTRIBUTING.md), the [code of conduct](./CODE_OF_CONDUCT.md) and [security reporting](./SECURITY.md).

```bash
bun install --frozen-lockfile --ignore-scripts
bun run docs:check
bun run typecheck
bun run test
bun run build
```

## License

[MIT](./LICENSE)
