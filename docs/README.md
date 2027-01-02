# Documentation

Guides for adopting the SDK. The [provider compatibility matrix](./reference/PROVIDERS.md#provider-compatibility) is the source of truth for cross-provider behavior. Published docs on the web live at [sdk.zhivex.ai](https://sdk.zhivex.ai).

## Application guides

- [Quickstart](./QUICKSTART.md), [governance kit](./GOVERNANCE.md), [Next.js integration](./NEXTJS.md), and [server-side chat](./SERVER_CHAT.md)
- [Agents](./AGENTS.md), [workflows](./WORKFLOWS.md), and [workspace agents](./WORKSPACE_AGENTS.md)
- [Production](./PRODUCTION.md), [observability](./OBSERVABILITY.md), and [artifacts](./ARTIFACTS.md)
- [Catalog](./MODEL_CATALOG.md), [context limits](./CATALOG_COMPACTION.md), [durable compaction](./DURABLE_COMPACTION.md), and [evaluations](./MODEL_EVALUATIONS.md)
- [Migration](./MIGRATION.md) from direct provider SDKs, Vercel AI SDK Core, or a simple tool loop
- [RAG](./RAG.md) and [CLI](./CLI.md)
- [MCP HTTP and OAuth](./MCP_HTTP.md), [experimental MCP stdio](./MCP_STDIO.md), [experimental MCP server](./MCP_SERVER.md), and [experimental A2A](./A2A.md)
- [AI SDK UI compatibility](./AI_SDK_UI_COMPAT.md) (beta) and the optional [model resolver](./MODEL_RESOLVER.md)
- [Gateway routing](./GATEWAY.md)
- [Computer use](./COMPUTER_USE.md) and [portable Decisions](./DECISIONS.md)
- [GPT-Live](./OPENAI_LIVE.md), [Qwen Cloud](./providers/qwen/QWEN_CLOUD_SUPPORT.md) and [React with Qwen](../examples/react-omni/README.md)
- [Model and provider updates](./MODEL_UPDATES.md)
- [React package](../packages/react/README.md) and [runnable examples](../examples/README.md)

## Extended API recipes

- [Generation](./reference/GENERATION.md)
- [Agents](./reference/AGENTS.md)
- [Tools](./reference/TOOLS.md)
- [Realtime](./reference/REALTIME.md)
- [Media](./reference/MEDIA.md)
- [Providers](./reference/PROVIDERS.md), including the full capability matrix

## Maintenance and verification

- [Architecture](./ARCHITECTURE.md), [model resolver decision](./adr/0001-explicit-model-resolver.md) and [gateway agent composition decision](./adr/0002-gateway-agent-composition.md)
- [Contributing](../CONTRIBUTING.md), [maintainer guides](./maintainers/README.md) and [security reporting](../SECURITY.md)
- [Performance](./PERFORMANCE.md) and [offline gateway benchmarks](./AGENTS_GATEWAY_BENCHMARK.md)
