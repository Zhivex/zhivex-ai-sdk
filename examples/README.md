# Examples

This folder contains runnable TypeScript examples for the main public surfaces of the Zhivex AI SDK.

## Layout

- `sdk/`: high-level SDK and core helpers, including `sdk/governed-quickstart.ts` (mock provider, no credentials) and `sdk/computer-use-qwen.ts`
- `agents/`: agent-only facade examples for `@zhivex-ai/agents`
- `providers/`: one quick-start per provider package, plus provider-specific recipes (`openai-live-agent.ts`, `search-sources.ts`)
- `gateway/`: routing and fallback examples
- `sandbox-docker/`: deterministic workspace-agent example for the experimental Docker execution environment
- [`client-approvals/`](./client-approvals/README.md): offline server and React UI for AG-UI streams, client approval, and `useObject`
- [`next-runner/`](./next-runner/README.md): standalone Next.js App Router starter using `@zhivex-ai/react` with a bounded, persistent server-side Runner
- [`react-omni/`](./react-omni/README.md): React UI + server relay for Qwen multimodal uploads, approvals, replay, and realtime voice
- [`react-external-runtime/`](./react-external-runtime/README.md): React UI wired to an external agent runtime endpoint
- [`openai-live-webrtc/`](./openai-live-webrtc/README.md): browser WebRTC client and token server for GPT-Live
- `migration/`: offline end-to-end script for the Vercel AI SDK Core migration guide
- `_shared.ts`: tiny helpers used by the examples

## Run

From the repository root:

```bash
bun run examples/sdk/generate-text.ts
```

Most examples require provider credentials in environment variables. The files show which variables are needed.

Typical examples:

```bash
bun run examples/sdk/full-agent.ts
bun run examples/agents/full-agent.ts
bun run examples/agents/approval-hitl.ts
bun run examples/sdk/runner-session.ts
bun run examples/sdk/workflow.ts
bun run examples/sdk/tools-with-safety-policy.ts
bun run examples/sdk/observability-export.ts
bun run examples/sdk/agent-control-plane.ts
bun run examples/sdk/rag-agent.ts
bun run examples/sdk/stream-text.ts
bun run examples/sdk/agent-runtime.ts
bun run examples/sdk/agent-stream.ts
bun run examples/sdk/generate-object.ts
bun run examples/sdk/messages-and-tools.ts
bun run examples/sdk/transcribe-audio.ts
bun run examples/sdk/generate-speech.ts
bun run examples/sdk/grounded-text.ts
bun run examples/gateway/basic-routing.ts
bun run examples/gateway/stream-routing.ts
bun run examples/gateway/object-routing.ts
bun run examples/providers/openai.ts
bun run examples/providers/xai.ts
bun run examples/providers/xai-media.ts
bun run examples/providers/deepseek.ts
bun run examples/providers/zai.ts
```

The `examples/sdk/runner-session.ts` example is deterministic and does not require provider credentials. It is useful as a quick smoke for `Runner + SessionService`.

`examples/sdk/workflow.ts` is deterministic and does not require provider credentials. It runs a two-step workflow, persists sessions and workflow state to private local files, recreates the workflow state service, and replays the saved run without another model call.

`examples/sdk/full-agent.ts` is deterministic and does not require provider credentials. It is the fastest smoke for the stable `Agent` class, local tool loops, serializable run state, and streaming from the aggregator package.

`examples/sandbox-docker/workspace-agent.ts` is deterministic and does not require Docker or provider credentials. It pauses a workspace agent for write approval and resumes that run on the same in-memory container. The real container test is `bun run test:integration:sandbox-docker` where a Docker daemon is available.

`examples/agents/full-agent.ts` and `examples/agents/approval-hitl.ts` are deterministic and do not require provider credentials. They show the smaller `@zhivex-ai/agents` facade, including a local-tool human-in-the-loop interrupt, approval queue, replay-bound resume, and approval history.

`examples/next-runner` is the executable end of the canonical quickstart. Its pinned manifest works after copying the folder outside the monorepo; the streaming route uses `toUIRunnerStreamResponse()` so the browser receives normalized text, tools, approvals, generated media, lifecycle events, and the persisted final session id.

`examples/sdk/production-runner.ts` is a production template rather than a directly runnable script. It shows how to wire `Runner + createPostgresSessionService()` with an app-owned Postgres client without importing a database driver into the SDK.

`examples/sdk/observability-export.ts` is deterministic and does not require provider credentials. It shows how to collect an agent trace, compute cost/latency summaries, build tool-call audit records, and redact sensitive fields before a JSONL export.

`examples/sdk/agent-control-plane.ts` is deterministic and does not require provider credentials. It shows how to package an agent capsule, route by provider capability, enforce a read-only tool policy, emit a run ledger, and promote a golden trace.

`examples/sdk/rag-agent.ts` is deterministic and does not require provider credentials. It shows chunking, embedding, local ranking, context injection, and an agent run over retrieved context.

`examples/sdk/mcp-stdio-bcra.ts` wires the experimental stdio client into `createMcpToolRegistry()` and an `Agent`. It spawns `npx -y mcp-bcra` and allowlists exchange-rate, variable, and entity tools. Build the workspace first so `@zhivex-ai/sdk/mcp-stdio` resolves. The script needs network access to the published `mcp-bcra` package and the public BCRA APIs. It does not call debtor or cheque lookups.

`examples/sdk/mcp-server.ts` is deterministic and does not require provider credentials. It exposes an echo tool, an approval-gated tool, and a mock agent through the experimental MCP server, then calls them from an in-process Streamable HTTP client and a stdio stream pair.

`examples/sdk/a2a-roundtrip.ts` is deterministic and does not require provider credentials. It serves one agent over experimental A2A 1.0 JSON-RPC, calls it with `RemoteA2aAgent`, and delegates again through `createRemoteA2aAgentTool()`. Build the workspace first. The script imports workspace source, and the A2A entrypoint resolves through the built package export.

For migration-oriented snippets from direct provider SDKs, Vercel AI SDK Core, and simple custom tool loops, see `docs/MIGRATION.md`. The offline script for that guide is:

```bash
bun run examples/migration/from-vercel-ai-sdk.ts
```

It exercises `generateText`, `streamObject`, `embed` / `embedMany`, and a file-backed `Runner` with a local model double. It does not call a provider. For RAG and semantic-memory recipes, see `docs/RAG.md`.

## Notes

- Most examples use the published package names such as `@zhivex-ai/sdk` and `@zhivex-ai/openai`.
- A few deterministic local examples import from the workspace source tree so they can run without provider credentials or a packed install.
- Some providers do not support every capability. The examples follow the actual adapter capabilities in this repo.
- `zod` is used in structured output and tool examples.
- Agent examples focus on the shared runtime, local tools, lifecycle streaming, SSE/UI transport, and deterministic approval/resume flows. Provider-native remote MCP approvals still require provider-specific setup and are documented in the root `README.md`.

## React Omni and realtime

The [React Omni example](./react-omni/README.md) combines Qwen multimodal uploads, agent approval, HTTP replay and a separate server-owned voice relay.
