# Migration Guide

Use this guide when moving an existing TypeScript AI integration to Zhivex without hiding production boundaries. Your application still owns auth, tenancy, billing, provider credentials, rate limits, tools, and stores.

Choose your starting point.

- [Vercel AI SDK Core](#from-vercel-ai-sdk-core-usage) or [an existing React useChat client](#usechat-beta)
- [Direct provider SDKs](#from-direct-provider-sdks)
- [Simple tool loops](#from-simple-tool-loops)

The long section below is the side-by-side path from Vercel AI SDK Core (the `ai` package) to Zhivex. It was checked against the public AI SDK reference on [ai-sdk.dev](https://ai-sdk.dev/docs/reference/ai-sdk-core) and against the Zhivex contracts in this repository. Names that look similar are not always the same option. Where a Vercel call has no Zhivex equivalent, the guide says so.

An offline script runs the Zhivex side of the main path without a provider key: [`examples/migration/from-vercel-ai-sdk.ts`](../examples/migration/from-vercel-ai-sdk.ts).

## From Vercel AI SDK Core Usage

Read this if the application imports `generateText`, `streamText`, `tool`, `embed`, `ToolLoopAgent`, or `useChat` from `ai` / `@ai-sdk/react`. Zhivex keeps the same function names for text generation, streaming, and embeddings. Provider setup, tool definitions, structured output, step limits, message parts, and durable sessions do not drop in unchanged.

`@zhivex-ai/react/compat` (beta) is the only supported way to keep an existing `useChat` hook. It is a transport boundary, not a reimplementation of AI SDK UI. The range exercised in this repo is `ai` `>=7.0.0 <8` and `@ai-sdk/react` `>=4.0.0 <5`. Details are in [AI SDK UI Compatibility](./AI_SDK_UI_COMPAT.md).

### Install

Remove the `ai` import from server code that you are moving. Keep `ai` and `@ai-sdk/react` installed when the UI still uses `useChat`.

```bash
bun add @zhivex-ai/sdk @zhivex-ai/openai zod
```

Add only the adapter packages you call. `@zhivex-ai/sdk` does not register providers for you. For the `useChat` transport (beta):

```bash
bun add @zhivex-ai/react ai@^7 @ai-sdk/react@^4
```

Server code stays on the server. Do not put provider keys in `NEXT_PUBLIC_` variables or in the browser bundle.

### What maps

| Vercel AI SDK Core | Zhivex |
| --- | --- |
| `generateText` from `ai` | `generateText` from `@zhivex-ai/sdk` |
| `streamText`, then `await result.text` | `streamText`, then `await result.collect()` |
| `instructions` on `generateText` / `streamText` | `system` on those calls. `instructions` is the agent field |
| `maxOutputTokens` | `maxTokens` |
| `stopWhen: isStepCount(n)` | `stopWhen: stepCountIs(n)` or `maxSteps: n`. Default for `generateText` and `streamText` is still 1 when both are omitted |
| `Output.object({ schema })` inside `generateText` / `streamText` | `output: Output.object({ schema })` on the same call, including when `tools` is set. `result.output` is typed from the schema. `generateObject` / `streamObject` remain supported |
| `tool({ inputSchema, execute })`; the object key is the name | `tool({ name, schema, execute })`. The object key and `name` must be the same string. `schema` may be Zod, a Standard Schema, or `jsonSchema()`. `inputSchema` on `tool()` is a deprecated alias |
| `createOpenAI` from `@ai-sdk/openai`, or a gateway string such as `"openai/gpt-6-astra"` | `openaiCompatible({ name, baseURL, apiKey, register: true })` and `model: "openai/gpt-6-astra"`, or `createOpenAI({ apiKey })("gpt-6-astra")` |
| `embed` returns `{ embedding: number[] }` | `embed` returns `{ embeddings: number[][] }` |
| `embedMany({ values })` | `embed({ value })` or `embedMany` (same function), with one value or an array |
| `new ToolLoopAgent(...).generate()` | `new Agent(...).run()` or `runAgent()` |
| `WorkflowAgent` inside a workflow | `Runner` + `SessionService`, or an agent run store plus `resumeAgent()` |
| `useChat` from `@ai-sdk/react` | same hook, with `createAISDKUIChatTransport` from `@zhivex-ai/react/compat` (beta) |

### generateText and streamText

AI SDK Core defaults `stopWhen` to `isStepCount(1)` on `generateText` and `streamText`. Zhivex defaults `maxSteps` to 1. A tool call therefore does not continue into a final answer unless you raise the limit. `ToolLoopAgent` is different: its documented default is 20 steps. Set `maxSteps` explicitly when you port an agent.

`textStream` on both sides yields text deltas. On Zhivex, provider errors are reported by `eventStream` and `collect()`. Await `collect()` before treating a stream as successful. There is no `result.text` promise.

Vercel AI SDK Core:

```ts
import { generateText, streamText, isStepCount } from "ai";
import { createOpenAI } from "@ai-sdk/openai";

const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });

const generated = await generateText({
  model: openai("gpt-6-astra"),
  instructions: "Be concise.",
  prompt: "Where is order ord_123?",
  maxOutputTokens: 400,
  stopWhen: isStepCount(4),
  tools: { lookupOrder }
});

console.log(generated.text);

const streamed = streamText({
  model: openai("gpt-6-astra"),
  prompt: "Summarize the order in one sentence."
});

for await (const chunk of streamed.textStream) {
  process.stdout.write(chunk);
}

console.log(await streamed.text);
```

Zhivex:

```ts
import { generateText, streamText, tool } from "@zhivex-ai/sdk";
import { createOpenAI } from "@zhivex-ai/openai";
import { z } from "zod";

const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });

const lookupOrder = tool({
  name: "lookupOrder",
  description: "Returns the status of one order.",
  schema: z.object({ orderId: z.string() }),
  execute: async ({ orderId }) => ({ orderId, status: "shipped" })
});

const generated = await generateText({
  model: openai("gpt-6-astra"),
  system: "Be concise.",
  prompt: "Where is order ord_123?",
  maxTokens: 400,
  maxSteps: 4,
  tools: { lookupOrder }
});

console.log(generated.text);
console.log(generated.finishReason);
console.log(generated.toolResults);

const streamed = streamText({
  model: openai("gpt-6-astra"),
  prompt: "Summarize the order in one sentence."
});

for await (const chunk of streamed.textStream) {
  process.stdout.write(chunk);
}

const final = await streamed.collect();
console.log(final.text);
```

### Message format

AI SDK Core `ModelMessage` stores the payload on `content`. That value is either a string or an array of parts such as `{ type: "text", text }`. Zhivex stores the payload on `parts`, and the text part field is `text`. The role names `system`, `user`, `assistant`, and `tool` match. The containers do not.

| AI SDK Core | Zhivex |
| --- | --- |
| `{ role: "user", content: "Hello" }` | `{ role: "user", parts: [{ type: "text", text: "Hello" }] }` |
| `{ role: "user", content: [{ type: "text", text: "Hello" }] }` | same `parts` array; do not also set `content` |
| `{ role: "assistant", content: [{ type: "tool-call", toolCallId, toolName, input }] }` | `{ role: "assistant", parts: [{ type: "tool-call", toolCall: { id, name, input } }] }` |
| tool result message with `content` | `{ role: "tool", parts: [{ type: "tool-result", toolResult }] }` |

`generateText` does not accept AI SDK UI messages either. Convert them at the edge you own, or use the compat request parser in [AI SDK UI Compatibility](./AI_SDK_UI_COMPAT.md). Helpers `system()`, `user()`, and `assistant()` build Zhivex messages.

Zhivex uses `parts`:

```ts
import { assistant, system, user } from "@zhivex-ai/sdk";

const generated = await generateText({
  model: openai("gpt-6-astra"),
  messages: [
    system("Be concise."),
    user("Where is order ord_123?"),
    assistant("I will check that order.")
  ]
});
```

Other call-shape gaps on these two functions:

- `timeout: { totalMs, stepMs, toolMs }` does not exist. Use `timeoutMs` for one provider operation and `abortSignal` for cancellation. Agent runs can also set `policy.timeoutMs`.
- `topP`, `seed`, and `stopSequences` are shared `generateText` options. Adapters that advertise `capabilities.sampling` send them. Other adapters warn once and leave the option unused. `topK`, `presencePenalty`, and `frequencyPenalty` are still provider options only. Chat Completions providers that send all three are OpenAI chat mode, xAI (via the OpenAI adapter), Ollama, and `openaiCompatible` (including the Mistral and Groq presets). Anthropic sends `topP` and `stopSequences` and warns for `seed`. OpenAI Responses sends `topP` and warns for `seed` and `stopSequences`. Azure OpenAI does the same with `providerOptions.apiMode: "responses"`, except on GPT-6 Astra, which rejects `topP`. Gemini, Vertex, Azure OpenAI Chat Completions, Bedrock, Qwen, OpenRouter, Z.ai, Kimi, Meta, and DeepSeek do not advertise these fields yet, so the shared options warn and are not added to the request. On OpenAI models whose family profile rejects sampling, shared `topP` throws `UnsupportedFeatureError` before the request in both Chat and Responses. GPT-6 Astra and GPT-6.1 Sol reject sampling at every effort. GPT-6.1 Terra, GPT-6 Sol, and GPT-6 Luna reject it when reasoning effort is not `"none"`. That matches `providerOptions.top_p` and `temperature`, which already failed locally on those models. Shared `seed` and `stopSequences` do not throw in either mode: Chat omits them with one warning when the profile rejects sampling, and Responses omits them with one warning because that API has no seed or stop field. `providerOptions.seed` and `providerOptions.stop` stay on the request, which is what published `@zhivex-ai/openai` already did.
- `prepareStep`, `activeTools`, `stopWhen`, `stepCountIs`, and `hasToolCall` are shared loop controls. A custom predicate has the same `stopWhen` slot. `isLoopFinished` is not a separate helper; pass a predicate to `stopWhen`.
- `maxSteps` defaults to 1 when `stopWhen` is omitted. Setting `stopWhen` without `maxSteps` runs until a condition returns true, and also stops after 20 steps. That safety ceiling matches the AI SDK `ToolLoopAgent` default. Setting `maxSteps` as well stops at the earlier limit. `maxSteps: "unlimited"` removes the ceiling.

Generation recipes: [Generation](./reference/GENERATION.md).

### Structured objects

Current AI SDK Core docs put structured output on `generateText` and `streamText` through `Output.object({ schema })`. That call can also use tools in the same request. Zhivex accepts the same shape: `output: Output.object({ schema })` together with `tools`. `generateObject` and `streamObject` still take a `schema` and a `mode`. All three accept Zod or a Standard Schema validator. When a Standard Schema cannot produce JSON Schema itself, add a `jsonSchema` option; see [Standard Schema](./reference/GENERATION.md#standard-schema).

`mode` is `"auto"`, `"native"`, or `"prompted"`. `"auto"` uses native structured output when `model.capabilities.structuredOutput` is true, and otherwise injects a schema prompt and validates locally. `"native"` throws `UnsupportedFeatureError` before the request when the model cannot do native structured output. Do not assume every adapter is native. The provider matrix in the [repository README](../README.md) is the list of JSON / schema behavior per provider.

Vercel AI SDK Core:

```ts
import { generateText, Output, streamText } from "ai";
import { z } from "zod";

const schema = z.object({
  orderId: z.string(),
  status: z.enum(["processing", "shipped", "delivered"])
});

const generated = await generateText({
  model: openai("gpt-6-astra"),
  output: Output.object({ schema }),
  prompt: "Return the order status."
});

console.log(generated.output);

const streamed = streamText({
  model: openai("gpt-6-astra"),
  output: Output.object({ schema }),
  prompt: "Return the order status."
});

for await (const partial of streamed.partialOutputStream) {
  console.log(partial);
}
```

Zhivex:

```ts
import { generateObject, streamObject } from "@zhivex-ai/sdk";
import { z } from "zod";

const schema = z.object({
  orderId: z.string(),
  status: z.enum(["processing", "shipped", "delivered"])
});

const generated = await generateObject({
  model: openai("gpt-6-astra"),
  schema,
  mode: "auto",
  schemaName: "order_status",
  prompt: "Return the order status."
});

console.log(generated.object);
console.log(generated.objectMode);

const streamed = streamObject({
  model: openai("gpt-6-astra"),
  schema,
  mode: "native",
  schemaName: "order_status",
  prompt: "Return the order status."
});

for await (const partial of streamed.partialObjectStream) {
  console.log(partial);
}

const final = await streamed.collect();
console.log(final.object);
```

`generateObject` / `streamObject` accept the same tool and `maxSteps` fields as `generateText`, because they build on that request. The object is parsed from the final text. Partial objects from `partialObjectStream` are incomplete and are not schema-valid until `collect()` resolves.

Agents that should finish on a typed value use `outputSchema` and `outputMode` (`"auto"`, `"native"`, or `"prompted"`) and read `result.finalOutput`. That is separate from `generateObject`. See [Agents](./AGENTS.md).

### Tools

`tool()` on both sides is a TypeScript helper around a definition you pass through. The field names differ, and Zhivex also requires an explicit `name`.

Vercel AI SDK Core, from the [tool reference](https://ai-sdk.dev/docs/reference/ai-sdk-core/tool):

```ts
import { generateText, tool } from "ai";
import { z } from "zod";

const result = await generateText({
  model: openai("gpt-6-astra"),
  tools: {
    lookupOrder: tool({
      description: "Returns the status of one order.",
      inputSchema: z.object({ orderId: z.string() }),
      execute: async ({ orderId }) => ({ orderId, status: "shipped" })
    })
  },
  stopWhen: isStepCount(4),
  prompt: "Where is order ord_123?"
});
```

The object key is the tool name. `execute` receives AI SDK `ToolExecutionOptions` as the second argument (`toolCallId`, `messages`, `abortSignal`, and other fields). `needsApproval` still works there and is documented as deprecated in favor of `toolApproval` on the generate call.

Zhivex:

```ts
import { generateText, tool } from "@zhivex-ai/sdk";
import { z } from "zod";

const result = await generateText({
  model: openai("gpt-6-astra"),
  maxSteps: 4,
  tools: {
    lookupOrder: tool({
      name: "lookupOrder",
      description: "Returns the status of one order.",
      schema: z.object({ orderId: z.string() }),
      execute: async ({ orderId }, context) => ({
        orderId,
        status: "shipped",
        signal: context?.abortSignal?.aborted === true
      })
    })
  },
  prompt: "Where is order ord_123?"
});

console.log(result.text);
console.log(result.toolResults);
```

The tools-object key and `name` must match. Adapters send `name` to the provider. The local loop looks the call up by that same string. A key of `lookupOrder` with `name: "get_order"` will not execute.

`execute` may take a second `ToolExecutionContext`. Forward `context.abortSignal` and, for side effects, `context.idempotencyKey`. There is no `onInputStart` / `onInputDelta` callback: tool calls are completed before the local tool runs. JSON Schema tools are not a shared alternative to Zod on this helper.

Approval is not the AI SDK `toolApproval` object. For a local tool that must pause before it runs, set `requiresApproval: true` and `approvalMode: "interrupt"`, then resume the agent run with the pending approval. That path is part of the stable agent runtime. `createAgentApprovalQueue()` is also classified stable and turns pending requests into app-owned queue items; it does not authorize an HTTP caller by itself. See [Agents](./AGENTS.md) and [Tools](./reference/TOOLS.md).

Provider-hosted tools (web search, code execution, remote MCP, and similar) are adapter helpers such as `openAIWebSearchTool` or `anthropicWebSearchTool`. They are not portable across every provider. Unsupported combinations throw before the request.

### Providers and adapters

AI SDK Core calls often take either a provider factory (`openai("gpt-6-astra")` from `@ai-sdk/openai`) or a gateway model string (`"anthropic/claude-sonnet-5.5"`). Zhivex calls take a `LanguageModel` from an adapter package. There is no default gateway string in `generateText`.

```ts
import { generateText } from "@zhivex-ai/sdk";
import { createAnthropic } from "@zhivex-ai/anthropic";
import { createOpenAI } from "@zhivex-ai/openai";

const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
const anthropic = createAnthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

await generateText({ model: openai("gpt-6-astra"), prompt: "Hello" });
await generateText({ model: anthropic("claude-opus-5"), prompt: "Hello" });
```

`createModelResolver()` (beta), from `@zhivex-ai/sdk/beta`, is an optional `provider/model` lookup in front of adapters you configure. It does not replace those adapters. See [Optional Model Resolver (Beta)](./MODEL_RESOLVER.md).

Tiers describe how much of the agent surface an adapter covers. They are not a quality score. Tier C means basic tool loops, not full agent support. The matrix in the [repository README](../README.md) is the source of truth; this is the current split:

| Adapter package | Tier |
| --- | --- |
| `@zhivex-ai/openai`, `@zhivex-ai/azure-openai` | Tier A |
| `@zhivex-ai/bedrock` with `runtime: "openai"` | Tier A |
| `@zhivex-ai/xai`, `@zhivex-ai/meta`, `@zhivex-ai/anthropic`, `@zhivex-ai/gemini`, `@zhivex-ai/vertex`, `@zhivex-ai/qwen`, `@zhivex-ai/deepseek`, `@zhivex-ai/zai` | Tier B |
| `@zhivex-ai/openrouter`, `@zhivex-ai/kimi`, `@zhivex-ai/ollama` | basic (Tier C) |
| `@zhivex-ai/bedrock` Converse | Tier B |

Factories you will import: `createOpenAI`, `createAzureOpenAI`, `createBedrock`, `createXAI`, `createMeta`, `createAnthropic`, `createGemini`, `createVertex`, `createQwen`, `createDeepSeek`, `createZAI`, `createOpenRouter`, `createKimi`, `createOllama`.

Many provider packages that exist in the AI SDK catalog do not have a Zhivex adapter. OpenRouter can reach some of those models and is basic (Tier C). A missing capability throws `UnsupportedFeatureError` instead of being ignored.

`@zhivex-ai/gateway` is a separate routing layer with fallbacks between adapters you already configured. It is not the Vercel AI Gateway and it does not accept `"provider/model"` strings by itself.

### Embeddings

`embed` exists on both sides. The result shape and the batch helper do not match.

Vercel AI SDK Core, from the [embeddings guide](https://ai-sdk.dev/docs/ai-sdk-core/embeddings):

```ts
import { cosineSimilarity, embed, embedMany } from "ai";

const single = await embed({
  model: openai.embeddingModel("text-embedding-3-small"),
  value: "order shipped",
  dimensions: 256
});

const batch = await embedMany({
  model: openai.embeddingModel("text-embedding-3-small"),
  values: ["order shipped", "order delayed"],
  maxParallelCalls: 2
});

console.log(single.embedding.length);
console.log(cosineSimilarity(batch.embeddings[0], batch.embeddings[1]));
```

Zhivex:

```ts
import { cosineSimilarity, embed, embedMany } from "@zhivex-ai/sdk";
import { createOpenAI } from "@zhivex-ai/openai";

const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
const embeddingModel = openai.embeddingModel?.("text-embedding-3-small");
if (!embeddingModel) {
  throw new Error("This adapter does not expose an embedding model.");
}

const single = await embed({
  model: embeddingModel,
  value: "order shipped"
});

const batch = await embedMany({
  model: embeddingModel,
  value: ["order shipped", "order delayed"]
});

console.log(single.embeddings[0]?.length);
console.log(cosineSimilarity(batch.embeddings[0] ?? [], batch.embeddings[1] ?? []));
```

`embedMany` is the same function as `embed`. One call sends every value on that model’s `embed()` request. There is no `maxParallelCalls` and no top-level `dimensions`. `value` may be a string or an array. The vectors always come back as `embeddings: number[][]`, together with the `values` you passed. `cosineSimilarity` is stable and throws if the vectors differ in length.

Not every adapter implements `embeddingModel`. The OpenAI embedding request in this repo sends `model` and `input`. It does not forward a dimensions override. Multimodal embedding values are rejected by that OpenAI adapter; other adapters document their own input types.

### Agent and tool loops

`ToolLoopAgent` wraps the same settings as `generateText` / `streamText`, including `stopWhen`. Zhivex `Agent` wraps the shared tool loop and returns a serializable run (`status`, `outputText`, `state`, `toolResults`, `steps`). A fresh agent run also defaults to one step. Port `stopWhen: isStepCount(20)` to `maxSteps: 20`, not to an omitted field.

Vercel AI SDK Core, from [ToolLoopAgent](https://ai-sdk.dev/docs/reference/ai-sdk-core/tool-loop-agent):

```ts
import { isStepCount, ToolLoopAgent } from "ai";

const agent = new ToolLoopAgent({
  model: openai("gpt-6-astra"),
  instructions: "Use lookupOrder before answering about an order.",
  tools: { lookupOrder },
  stopWhen: isStepCount(4)
});

const result = await agent.generate({
  prompt: "Where is order ord_123?"
});

console.log(result.text);
```

Zhivex:

```ts
import { Agent, tool } from "@zhivex-ai/sdk";
import { z } from "zod";

const agent = new Agent({
  model: openai("gpt-6-astra"),
  instructions: "Use lookupOrder before answering about an order.",
  maxSteps: 4,
  tools: {
    lookupOrder: tool({
      name: "lookupOrder",
      description: "Returns the status of one order.",
      schema: z.object({ orderId: z.string() }),
      execute: async ({ orderId }) => ({ orderId, status: "shipped" })
    })
  }
});

const result = await agent.run({
  prompt: "Where is order ord_123?"
});

console.log(result.status);
console.log(result.outputText);
console.log(result.state);
```

`createAgent()` and `runAgent()` are the functional form of the same runtime. `@zhivex-ai/agents` is a smaller facade over that runtime when you do not need `Runner`, workflows, or embeddings.

`agent.stream()` returns `textStream` plus `collect()`, and it also emits agent lifecycle events. That stream is not an AI SDK UI message stream. For `useChat`, use the compat transport (beta) below.

`prepareStep`, `activeTools`, and `stopWhen` are optional on `agent.run()` as well as on `generateText`. They are not stored in the agent definition. `maxSteps: "unlimited"` removes the cumulative step ceiling until some other stop (a final answer, approval, cancellation, `stopWhen`, or another explicit budget). It is an opt-in, and older readers of saved runs do not understand that literal. When `stopWhen` is set and `maxSteps` is omitted, the predicate can stop the loop earlier, and a safety ceiling of 20 steps still applies. A fresh agent run records that ceiling as `maxSteps: 20` so a later resume is not stuck on the default of one step and does not continue without a bound. Pass `stopWhen` again on resume; it is not stored. Pass `maxSteps` to raise the ceiling.

### Durable sessions

[WorkflowAgent](https://ai-sdk.dev/docs/agents/workflow-agent) (`@ai-sdk/workflow`) is a durable agent loop that runs inside a workflow. Each tool call can be a workflow step, and approval can survive that boundary. Zhivex does not host that workflow runtime. Durability here is a library store your process opens.

Use `Runner` and a `SessionService` for multi-turn product chat. The runner appends session events and keeps the latest resumable agent state. Built-in services:

- `createInMemorySessionService()` for tests
- `createFileSessionService({ directory })` for a single machine
- `createSqliteSessionService({ db })` with a SQLite driver you pass in (`db.exec` plus `db.prepare` or `db.query`, including `bun:sqlite`)
- `createPostgresSessionService({ client })` with a Postgres client you pass in (`query(sql, params)`)

```ts
import { Agent, createFileSessionService, createRunner } from "@zhivex-ai/sdk";
import { createOpenAI } from "@zhivex-ai/openai";

const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });

const runner = createRunner({
  appName: "support-api",
  agent: new Agent({
    model: openai("gpt-6-astra"),
    instructions: "Use tools when they help.",
    maxSteps: 4
  }),
  sessionService: createFileSessionService({
    directory: ".zhivex/sessions"
  })
});

const first = await runner.run({
  userId: currentUser.id,
  sessionId: "order-ord_123",
  prompt: "Where is order ord_123?"
});

const second = await runner.run({
  userId: currentUser.id,
  sessionId: first.session.sessionId,
  prompt: "Thanks"
});

console.log(second.output.outputText);
console.log(second.session.events.map((event) => event.type));
```

The Postgres client, schema migrations beyond the service’s own table, credentials, and tenant checks stay in the application. Pass `expectedRevision` when you want a conflict instead of last-write-wins.

A single agent run, as opposed to a chat session, can use a run store on the agent (`createFileAgentRunStore`, `createSqliteAgentRunStore`, `createPostgresAgentRunStore`) and continue with `agent.resume()` or `resumeAgent()`. That state includes messages, tool results, and pending approvals. It is not a workflow engine.

Local human approval pauses a run at `status: "waiting_approval"`. Resume it with the pending request ids. This is the stable agent contract. It is a different protocol from `WorkflowAgent` tool approval, and it does not run inside the Workflow DevKit. The queue helper and the resume path are documented in [Agents](./AGENTS.md).

### useChat (beta)

Keep `useChat` from `@ai-sdk/react`. Point it at a Zhivex route with `createAISDKUIChatTransport` from `@zhivex-ai/react/compat` (beta). The reducer and your message components stay. Providers, tools, credentials, and session state stay on the server.

```tsx
"use client";

import { useChat } from "@ai-sdk/react";
import { createAISDKUIChatTransport } from "@zhivex-ai/react/compat";
import { useMemo } from "react";

export function Chat() {
  const transport = useMemo(
    () => createAISDKUIChatTransport({
      endpoint: "/api/chat/stream"
    }),
    []
  );

  const { messages, sendMessage } = useChat({ transport });
  return null;
}
```

The default request body is one new user message plus `sessionId`. The server `Runner` is the history. Regeneration is off unless you opt in with a body builder that can do it without duplicating the session. The executable page in this repo is [`examples/next-runner/app/ai-sdk-ui/page.tsx`](../examples/next-runner/app/ai-sdk-ui/page.tsx). The server can instead emit the AI SDK UI stream for `DefaultChatTransport`; that parser and the part-by-part table are in [AI SDK UI Compatibility](./AI_SDK_UI_COMPAT.md).

`@zhivex-ai/react` also ships a separate headless chat UI. That is a different client from `useChat`, covered by the [Next.js guide](./NEXTJS.md).

### End-to-end example

The snippet below is the server path this guide maps: one tool, a bounded tool loop, a structured object, embeddings, and a second turn on a file-backed session. Swap the model line for another adapter when you want a different provider. The same steps run offline, with a local model double, in [`examples/migration/from-vercel-ai-sdk.ts`](../examples/migration/from-vercel-ai-sdk.ts):

```bash
bun run examples/migration/from-vercel-ai-sdk.ts
```

```ts
import {
  Agent,
  cosineSimilarity,
  createFileSessionService,
  createRunner,
  embed,
  generateObject,
  generateText,
  streamText,
  tool
} from "@zhivex-ai/sdk";
import { createOpenAI } from "@zhivex-ai/openai";
import { z } from "zod";

const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
const model = openai("gpt-6-astra");

const lookupOrder = tool({
  name: "lookupOrder",
  description: "Returns the status of one order.",
  schema: z.object({ orderId: z.string() }),
  execute: async ({ orderId }, context) => {
    context?.abortSignal?.throwIfAborted();
    return { orderId, status: orderId === "ord_123" ? "shipped" : "unknown" };
  }
});

const answered = await generateText({
  model,
  system: "Use lookupOrder before answering about an order.",
  prompt: "Where is order ord_123?",
  tools: { lookupOrder },
  maxSteps: 4
});

const streamed = streamText({
  model,
  prompt: `Summarize this in one sentence: ${answered.text}`
});
const summary = await streamed.collect();

const extracted = await generateObject({
  model,
  schema: z.object({
    orderId: z.string(),
    status: z.enum(["processing", "shipped", "delivered"])
  }),
  mode: "auto",
  schemaName: "order_status",
  prompt: `Extract the order from this text: ${summary.text}`
});

const embeddingModel = openai.embeddingModel?.("text-embedding-3-small");
if (!embeddingModel) {
  throw new Error("OpenAI adapter did not expose an embedding model.");
}
const embedded = await embed({
  model: embeddingModel,
  value: extracted.object.status
});

const runner = createRunner({
  appName: "order-status",
  agent: new Agent({
    model,
    instructions: "Use lookupOrder before answering about an order.",
    maxSteps: 4,
    tools: { lookupOrder }
  }),
  sessionService: createFileSessionService({ directory: ".zhivex/sessions" })
});

const first = await runner.run({
  userId: "user_123",
  sessionId: "order-ord_123",
  prompt: "Where is order ord_123?"
});
const second = await runner.run({
  userId: "user_123",
  sessionId: first.session.sessionId,
  prompt: "Thanks"
});

console.log(extracted.object, embedded.embeddings[0]?.length);
console.log(cosineSimilarity(embedded.embeddings[0] ?? [], embedded.embeddings[0] ?? []));
console.log(second.output.outputText);
```

`useChat` (beta) is the browser half of this path. Wire it with the transport in the previous section and a server route that calls `runner.stream()`. The Next.js starter shows that route shape: [Next.js guide](./NEXTJS.md).

### What does not map

Stay on Vercel AI SDK when the feature you need is one of the gaps below. Zhivex does not cover the AI SDK provider catalog, and it does not host the Workflow DevKit.

- **Provider catalog and gateway strings.** Most `@ai-sdk/*` providers have no Zhivex adapter. `generateText` accepts `"provider/model"` only after `registerModelProvider()` or `openaiCompatible({ register: true })`, or when the call passes `modelResolver`. Unknown providers throw `ModelResolutionError`. There is no implicit gateway. `createModelResolver()` is stable and still requires the catalog and adapters you pass. OpenRouter is basic (Tier C). Mistral and Groq are `createMistralCompatible()` and `createGroqCompatible()` presets, not native adapters.
- **AI SDK UI beyond the beta transport.** `useChat` works only through `@zhivex-ai/react/compat` (beta), on the `ai` 7 / `@ai-sdk/react` 4 range above. `useObject`, generative UI, and React Server Components helpers such as `streamUI` have no counterpart here. Some UI message parts are preserved as tagged provider data and are not model input; the table is in [AI SDK UI Compatibility](./AI_SDK_UI_COMPAT.md).
- **WorkflowAgent.** Durable human approval inside a Vercel workflow does not move onto `createPostgresSessionService`. Zhivex sessions and run stores are tables your process reads. They are not a workflow runtime. Vercel, Mastra, and the OpenAI Agents SDK also document durable human-in-the-loop. The Zhivex pause/resume path is the stable agent contract; it is a different API (`requiresApproval`, `approvalMode: "interrupt"`, `resume` / `resumeAgent`).
- **Loop control.** `generateText`, `streamText`, and `Agent` still stop after one step when `maxSteps` and `stopWhen` are both omitted. `ToolLoopAgent`’s default of 20 steps does not apply to that omission. Port an unbounded agent default to `maxSteps: 20`. When `stopWhen` is set and `maxSteps` is omitted, Zhivex adds the same 20-step safety ceiling. A predicate can stop earlier. Pass `maxSteps` to raise or remove it.
- **Structured output helpers that are not `Output.object` or `Output.text`.** `Output.array`, `Output.json`, `Output.choice`, and `Output.enum` are not part of this SDK. Use `Output.object` or `generateObject`.
- **Tool streaming callbacks.** There is no `onInputStart`, `onInputDelta`, or `onInputAvailable`. `jsonSchema()`, `dynamicTool()`, and `activeTools` are supported. Pass `toolContext: { context }` for application context and read the one-based `step` in `prepareStep`. `toolsContext`, `stepNumber`, and `inputSchema` on `tool()` are [deprecated aliases](./reference/GENERATION.md#deprecated-generation-aliases). The second `execute` argument is Zhivex’s tool context (`context`, `messages`, `abortSignal`, `toolCall`, `step`).
- **Embeddings.** No top-level `dimensions`, no `headers`, no `maxParallelCalls`, and `embed` does not return a singular `embedding`. `embedMany` does not batch in parallel. The OpenAI adapter does not send a dimensions override.
- **MCP stdio is experimental, not missing.** The stable MCP client is Streamable HTTP plus OAuth (`@zhivex-ai/sdk/mcp-http`). `createMcpToolRegistry` is beta. Local stdio is a separate experimental entrypoint, `@zhivex-ai/sdk/mcp-stdio` and `@zhivex-ai/core/mcp-stdio`. `createMcpStdioClient` spawns a process on Node.js and Bun. Browser bundles load a stub that throws `McpStdioError`. It is not on the package root. See [MCP HTTP](./MCP_HTTP.md) and [MCP stdio](./MCP_STDIO.md).
- **Browser calls with a client API key.** The SDK is server-first. A browser should call your route.
- **Call options that stay provider-specific** (`topK`, presence and frequency penalties, telemetry record flags, smoothStream / experimental stream transforms) are not shared Zhivex arguments. `topP`, `seed`, and `stopSequences` are shared and warn when the selected model does not advertise them.
- **Message wire format.** `content` does not replace `parts`. Copying AI SDK `ModelMessage` JSON into `generateText` will fail validation. See [Message format](#message-format).

`getApiStability("generateText")` returns `{ symbol, stability }`, and `listApiStability()` lists every classified export. `stability` is `stable`, `beta`, or `experimental`. An unknown name returns `undefined`. Prefer that manifest over this guide when an export’s status changes.

## From Direct Provider SDKs

Keep provider setup explicit, then pass the provider model into the shared runtime:

```ts
import { createAgent, createProductionSafetyPolicy, createRunner, applySafetyPolicyToAgent } from "@zhivex-ai/sdk";
import { createPostgresSessionService } from "@zhivex-ai/sdk";
import { createOpenAI } from "@zhivex-ai/openai";

const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });

const agent = applySafetyPolicyToAgent(
  createAgent({
    model: openai("gpt-4o-mini"),
    instructions: "Answer with product context."
  }),
  createProductionSafetyPolicy()
);

const runner = createRunner({
  appName: "support-api",
  agent,
  sessionService: createPostgresSessionService({ client: postgresClient })
});
```

Use `generateText()` for one-shot calls and `Runner + SessionService` for multi-turn product chat. Do not move provider keys, billing rules, workspace lookup, or DB clients into SDK-owned global state.

## From Simple Tool Loops

Replace custom loop state with `createAgent()` and `runAgent()`. Use `Runner` when the loop becomes a user-facing session.

```ts
import { createAgent, createProductionSafetyPolicy, applySafetyPolicyToAgent, runAgent, tool } from "@zhivex-ai/sdk";
import { z } from "zod";

const agent = applySafetyPolicyToAgent(
  createAgent({
    model,
    maxSteps: 6,
    tools: {
      lookupOrder: tool({
        name: "lookupOrder",
        description: "Loads order status.",
        schema: z.object({ orderId: z.string() }),
        execute: async ({ orderId }) => ({ orderId, status: "shipped" })
      })
    }
  }),
  createProductionSafetyPolicy()
);

const result = await runAgent(agent, {
  userId: currentUser.id,
  prompt: "Check order ord_123."
});
```

For production audits, attach `createProductionTraceCollector()` and export redacted summaries/tool-call audit records from server code. See [Production Guide](./PRODUCTION.md#observability-export-path).
