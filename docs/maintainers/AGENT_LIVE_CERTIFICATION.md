# Agent Live Certification Evidence

## Recorded certification status

**2026-12-20 · Six of six live results passed** on [41cba71](https://github.com/Zhivex/zhivex-ai-sdk/commit/41cba712b4d7807276faa1cbb3e15761c2d64bc5). [Protected run 50627067619](https://github.com/Zhivex/zhivex-ai-sdk/actions/runs/50627067619) completed on its first attempt with Bun 1.4.2 on Linux x64, PostgreSQL 16, Core 1.41.4 and Agents 1.13.2 in the SDK 1.45.0 checkout. All required checks ran. The three routes retained their existing tiers.

| Adapter | Version | Model | Logical endpoint | Source with streaming | Local tarball |
| --- | --- | --- | --- | --- | --- |
| Gemini | 0.18.0 | `gemini-3.7-flash` | `gemini:generativelanguage` | Passed | Passed |
| DeepSeek | 0.7.0 | `deepseek-v4-flash` | `deepseek:model-api` | Passed | Passed |
| Qwen | 0.21.0 | `qwen3.7-plus` | `qwen:international` | Passed | Passed |

The source suite passed seven tests. Each provider passed approval/restart and streaming, and the shared PostgreSQL test covered claims, compare-and-swap, leases and tool journal ownership. The installed suite repeated approval/restart for all three providers using the same models. The report groups the two source cases per provider into one result. All six rows use `live` evidence, including the three with `artifact.kind = installed`. The separate `installed_passed` count describes import checks.

**Evidence window** — observed 2026-12-20 12:48:26.305 UTC, expires 2026-12-27 12:48:26.305 UTC. Treat these as historical observations after expiry or for any other commit, model or endpoint. The [adapter matrix](../reference/PROVIDERS.md#provider-evidence-by-adapter) separates this run from text-only, offline and import checks. Realtime and public npm verification are separate.

The [archived report](https://github.com/Zhivex/zhivex-ai-sdk/actions/runs/50627067619/artifacts/17366920557) contains the scope, JSON, Markdown and individual tarball digests. The archive SHA-256 is `b25e6b6dbfa0ec1a1d62d7af6aaf8b14c1704313dfa7766da080cf87ca6925af`. GitHub retains the archive for 14 days. The summary here preserves the scope after that period.

## Historical attempts

On **2026-09-19**, source `d1df46e67dff0882fb485c9f7054495749017d47`, the full matrix was **NOT CERTIFIED** (4 passed, 3 failed). The standard installed live gate stopped at Gemini billing failure. The December run did not reproduce the Gemini or DeepSeek failures.

| Provider | Recorded scope and result |
| --- | --- |
| Gemini | Approval and streaming failed with HTTP 429; installed live gate also failed. |
| DeepSeek | Approval/restart passed; streaming token assertion failed, including on repeat. A raw-SSE diagnostic localized the mismatch to upstream content. |
| Qwen | Source approval/restart and streaming passed; not reached by the standard installed live attempt. |
| Vertex | Subsequent Vertex-only source gate passed 3/3 with `gemini-3.7-flash`, plus a separately adapted installed-tarball smoke, on the source above plus an uncommitted tool-schema fix. Does not certify realtime. |

The earlier 2026-08-05 Gemini/DeepSeek/Qwen source and installed-tarball matrix passed. Neither historical run proves current npm artifact certification. September used Bun 1.4.0, below the requested 1.4.2; repeat gates on the immutable release source and required runtime.

Full attempt history and diagnostics are in the [internal historical archive in Notion](https://www.notion.so/418777b104f681a089c1c27e90679725).

## Certified behavior

For each provider, the gate:

1. sends a real request that produces a local `certify_add` tool call;
2. persists a `waiting_approval` run without executing the tool;
3. closes the first Postgres client to simulate a process restart;
4. loads the run through a new client, approves it, and resumes it;
5. proves the tool executed exactly once and its completed journal entry survived;
6. streams a second real run and verifies the complete event lifecycle and final
   persisted state.

Earlier certification work identified two Postgres issues that have since been fixed.

- JSON values were pre-stringified before being handed to `postgres.js`, which
  stored JSONB strings instead of JSONB objects and broke run rehydration.
- simultaneous cold table creation could surface PostgreSQL `23505` on
  `pg_type_typname_nsp_index`; the store now retries that exact catalog race and
  clears failed initialization state.

The installed gate builds and packs `core`, `agents`, Gemini, DeepSeek, and Qwen,
installs them through `file:` dependencies in a temporary Bun consumer, and
repeats the approval/restart/exactly-once journal path using only public package
entrypoints. Its consumer-level `overrides` entry points every internal Core
dependency at the local Core tarball, which simulates the intended release batch
without accidentally loading the older Core version currently available from
npm.

## Reproduction

For the combined source and installed gate, follow the [protected execution and renewal procedure](./PROVIDER_SMOKE.md#protected-execution) with the `durable` scope. To verify an existing report offline, use the recorded commit and run `bun run provider:certify verify durable path/to/report.json` before expiry.

For source diagnostics alone, set the three provider credentials in `.env`, then run against a disposable database.

```bash
ZHIVEX_POSTGRES_INTEGRATION_URL=postgres://user:password@127.0.0.1:5432/database \
bun run test:integration:agents
```

The gate is fail-closed: missing requested providers or a missing Postgres URL
cause an error rather than skipped tests. Provider secrets are never included in
the test output.

This is a date-bound certification of the local source checkout and its locally
installed tarballs. It is not yet proof of an npm-published artifact, dist-tag,
or provenance.
