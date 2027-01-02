# Provider Smoke Checks

Use provider conformance checks before meaningful stable or prerelease publishes to distinguish declared support, offline contract coverage, installed-package evidence, and authenticated live results.

```bash
bun run smoke:providers
```

The command runs the common live integration suite and emits a schema-versioned Markdown report. Configured capabilities are fail-closed; a permanent or exhausted transient failure returns a non-zero exit code.

```bash
bun run scripts/ci/provider-smoke-report.ts --run-live --gate=required
```

Missing credentials or opt-in service requirements are reported as `skipped_missing_credentials`. That is not a passing live provider check and never certifies support. It remains non-fatal unless that exact provider/capability/evidence level is explicitly required.

## Recorded text certification

**Historical result, expired December 27, 2026.** [Renew the evidence](#certification-scope-and-renewal) for each release candidate.

The [protected text run](https://github.com/Zhivex/zhivex-ai-sdk/actions/runs/50630382965) passed all four authenticated `generateText` checks on [c86a77e](https://github.com/Zhivex/zhivex-ai-sdk/commit/c86a77ede8dc28c573eae8ae5a24e72b697d79ae) with SDK 1.45.0, Core 1.41.4 and Bun 1.4.2. Each row took one attempt. No checks failed or were skipped.

| Adapter | Version | Model | Logical endpoint | Text from source |
| --- | --- | --- | --- | --- |
| OpenAI | 0.21.0 | `gpt-5.6-luna` | `openai:responses` | Passed |
| Gemini | 0.18.0 | `gemini-3.7-flash` | `gemini:generativelanguage` | Passed |
| DeepSeek | 0.7.0 | `deepseek-v4-flash` | `deepseek:model-api` | Passed |
| Qwen | 0.21.0 | `qwen3.7-plus` | `qwen:international` | Passed |

Observed 2026-12-20 13:20:38.795 UTC. The evidence expired on **2026-12-27 at 13:20:38.795 UTC** and applies only to the listed routes and commit. [Download the scope and reports](https://github.com/Zhivex/zhivex-ai-sdk/actions/runs/50630382965/artifacts/17367409082) within the 14-day retention period. The ZIP SHA-256 is `6e9034c991a5a349ca6c3c82fa8bba0ac1f31631a82968b7741770190b0e8c3d`.

[Node 24 CI](https://github.com/Zhivex/zhivex-ai-sdk/actions/runs/50630356111/artifacts/17367697210) separately verified imports of the four locally packed adapters. The [evidence matrix](../reference/PROVIDERS.md#provider-evidence-by-adapter) distinguishes these imports from authenticated requests and durable agents. Streaming, realtime sessions and calls from published packages require separate checks.

## Certification scope and renewal

On a fresh checkout, run `bun install --frozen-lockfile --ignore-scripts` and `bun run build` first. The inventory and offline verifier load internal Core entry points from `dist/`. Rebuild after switching to the commit recorded in a report.

Run `bun run provider:inventory` before selecting a target. This offline command reads the checkout SHA, SDK, Core, Agents and adapter versions, the [maintenance registry](../../scripts/ci/provider-registry.ts) and the [integration registry](../../packages/core/tests/integration-registry.ts). It lists logical endpoints, configured models, resource requirements and blockers without printing credential values. A ready configuration still needs an access and quota check. Save the snapshot with the run. The release maintainer owns all missing resources and reviews them by the snapshot's `reviewBy` date or before the next attempt, whichever comes first.

There are 15 adapter packages and 16 common integration routes. Every package has a route, and Bedrock has separate Converse and OpenAI-compatible routes. The inventory checks that each package is registered. A package import, a text request, an agent restart and a realtime session each have their own scope.

| Scope | Required routes | What a pass demonstrates |
| --- | --- | --- |
| `text` | OpenAI, Gemini, DeepSeek, Qwen | Four authenticated `generateText` tests from the checkout. Each must return the requested marker, a finish reason and positive token usage. |
| `durable` | Gemini, DeepSeek, Qwen and a disposable PostgreSQL database | Approval/reconnect/resume and streaming from source, shared Postgres concurrency checks, then approval/reconnect/resume from installed local tarballs. See [Agent live certification](./AGENT_LIVE_CERTIFICATION.md). |
| Realtime | Gemini, Qwen, OpenAI | Follow the separate [realtime gate](./AGENT_REALTIME_CERTIFICATION.md). Neither scope above covers WebSockets. |

The [reviewed scope](../../scripts/ci/certification-scope.ts) pins the model and logical endpoint independently of environment overrides. Update it in review when a route changes. Text certification covers only the four listed routes. Anthropic and Azure OpenAI remain available for separate integration tests. A local tarball pass covers the candidate only. Public npm verification follows the [release guide](./RELEASE.md).

### Protected execution

Check the [handoff roles and permissions](./HANDOFF.md#contacts-and-minimum-access) before requesting a paid run or transferring an incident.

Configure the GitHub environment `provider-certification` with required reviewers and deployment restricted to `main`. Store `GEMINI_API_KEY`, `DEEPSEEK_API_KEY` and `QWEN_API_KEY` there for both scopes. Only the text scope also receives `OPENAI_API_KEY`. The job supplies disposable Postgres. Set the environment variable `ZHIVEX_CERTIFICATION_BUDGET_USD` to the approved positive amount per run. Apply spend limits at the provider and check available quota before confirming the dispatch. The amount records the approved budget. The SDK has no billing meter for these tests.

Dispatch [Provider certification](../../.github/workflows/provider-certification.yml) on `main` for one scope after that review. It has read-only repository access and no publishing permissions. PRs use fixtures and the existing offline checks. The manual workflow verifies the saved report without credentials and archives `scope.json`, `report.json` and `report.md` for 14 days. Only a successful run from the trusted workflow counts as protected evidence.

To reproduce on a clean checkout, supply only the selected credentials, a disposable `ZHIVEX_POSTGRES_INTEGRATION_URL` for durable agents, the approved budget and `ZHIVEX_CERTIFICATION_QUOTA_REVIEWED=1`. Use a new output directory per run. The `run` commands consume provider quota.

```bash
mkdir -p .release
bun run provider:certify run text .release/text
bun run provider:certify run durable .release/durable
```

Before making a certification claim, check out the recorded commit and revalidate the downloaded report offline. The verifier checks content and freshness. Establish origin from the workflow run separately.

```bash
bun run provider:certify verify text .release/text/report.json
bun run provider:certify verify durable .release/durable/report.json
```

Repeat the affected scope on a new commit, model, deployment or endpoint, after a failure or omission, or at seven days, whichever comes first. Each observation and the report itself must still be valid. A failed check keeps the scope uncertified. Preserve earlier reports separately. The conformance CLI rejects overlapping measurements and conflicting declarations before merging. The generic baseline remains a warning in pull requests.

## Offline adapter contract suite

[`scripts/ci/adapter-contract.test.ts`](../../scripts/ci/adapter-contract.test.ts) runs the same checks against every integration route with a simulated transport. It needs no credentials, blocks real network access and runs as part of `bun run test`. Bedrock Converse goes through the installed AWS client with a simulated request handler.

| Capability | What a pass demonstrates |
| --- | --- |
| `generateText` | The prompt reaches the wire, and text, finish reason and usage are decoded. |
| `streamText` | Text deltas arrive in order and the stream ends with a finish event. |
| `tools` | Tool calls decode in both modes and a two-step loop sends the tool result back. |
| `agent_tool_loop` | The agent runtime completes the same tool loop. |
| `retryAfter` | `Retry-After` is exposed as `retryAfterMs` and delays the next attempt. |
| `abort` | Aborting cancels pending requests and open streams without retrying. |
| `errors` | HTTP failures map to typed errors. Client errors are not retried and server errors are. |

Each route uses a fixed model and endpoint from the [suite manifest](../../scripts/ci/adapter-contract/manifest.ts), so environment overrides for live tests do not change offline evidence. A new integration route needs an entry there.

[`scripts/ci/adapter-finish.test.ts`](../../scripts/ci/adapter-finish.test.ts) reuses the same adapters with `missingFinishMode: "error"`. It checks that Chat Completions routes reject a stream cut after early usage and that Gemini and Vertex report a blocked prompt as `"content-filter"`.

## Transport characterization suite

[`scripts/ci/transport-characterization-responses.test.ts`](../../scripts/ci/transport-characterization-responses.test.ts) and [`scripts/ci/transport-characterization-gemini.test.ts`](../../scripts/ci/transport-characterization-gemini.test.ts) pin the current behavior of the Responses adapters (OpenAI, xAI, Vertex, Azure OpenAI), xAI Chat and the GenerateContent adapters (Gemini, Vertex). They call each adapter directly over a simulated transport and compare request bodies, results, stream events, continuation and errors with the recordings in `scripts/ci/transport-characterization/fixtures/`. Both run as part of `bun run test`.

A recording describes what an adapter does today, including known quirks. After an intentional change, regenerate the recordings and review the diff:

```bash
ZHIVEX_UPDATE_CHARACTERIZATION=1 bunx vitest run scripts/ci/transport-characterization
```

The conversations in `scripts/ci/transport-characterization/history/` stand for history that applications have already stored. Regeneration adds missing entries and keeps existing ones, so keep them when the output format changes.

## Evidence bound to adapter versions

Every result records the adapter package version. When `--merge` loads a passing result observed on a different version than the checkout, the result becomes `stale`, keeps its original `observedStatus` and records `metadata.staleReason`.

`bun run provider:evidence` compares the latest live observation for each route and capability with the current checkout. It reads the [recorded runs](../../scripts/fixtures/recorded-live-evidence.json) and any additional conformance reports passed as arguments. Use `--json` for machine-readable output.

```bash
bun run provider:evidence .release/text/report.json
```

An observation is `current` only for the same adapter package, version, model and logical endpoint, within its validity window. Otherwise it is `stale` and lists the reasons, such as `adapter_version_mismatch` or `expired`. This summary is advisory: CI adds it to the job summary, and stale or missing live evidence does not block CI or a release. `provider:certify verify` remains stricter and still requires the same commit.

Renewing live evidence requires provider credentials and an approved budget. After a successful protected run, add it to the recorded runs file so the summary outlives the artifact retention period.

## Report Contract

`PROVIDER_CONFORMANCE_REPORT_SCHEMA_VERSION` and the report helpers are Beta exports from `@zhivex-ai/core`, `@zhivex-ai/sdk`, and `@zhivex-ai/sdk/evals`.

The allowed result states are:

| State | Meaning |
| --- | --- |
| `implemented` | Capability is declared by the checkout. No test or provider call is implied. |
| `offline_passed` | Every check for this capability passed in the offline adapter contract suite. No provider availability is implied. |
| `installed_passed` | The packed and installed package surface passed its consumer smoke. |
| `live_passed` | The exact provider/model/capability passed an authenticated live check. |
| `skipped_missing_credentials` | Live evidence was not attempted because required configuration was absent. |
| `failed` | The attempted evidence failed; the error summary is redacted. |
| `stale` | Previously observed evidence exceeded its TTL, or was merged from another adapter version. |

Every result records the exact model, logical endpoint (never a tenant-bearing URL), package name/version, checkout or installed artifact, git SHA, observation time, expiry, attempts, and whether the evidence is required. Prompts, responses, headers, keys, and full provider payloads are not part of the schema. Error and JSON metadata pass through credential/email redaction before persistence.

Run the offline contract suite and generate machine-readable JSON and Markdown:

```bash
bun run provider:conformance \
  --run-offline \
  --baseline=scripts/fixtures/provider-conformance-baseline-v1.json \
  --gate=warn \
  --json=.artifacts/provider-conformance.json \
  --markdown=.artifacts/provider-conformance.md
```

`--run-offline` records one result per route and capability. A failed or incomplete capability is recorded as `failed`, and the command exits with a non-zero code. `--offline-passed` is an alias. Capabilities outside the suite, such as `structuredOutput`, `embeddings` and `reasoning`, stay `implemented` until live evidence exists. The default TTL is seven days and can be changed with `--ttl-hours`. Use repeatable requirements such as `--required=openai:generateText:live:checkout` with `--gate=required` when the evidence must fail closed.

The repository baseline covers the four priority provider families (OpenAI, Anthropic, Gemini, and Azure OpenAI). Baseline regressions are warnings in the initial CI rollout; changing the CI invocation to `--gate=required` makes them mandatory.

`scripts/smoke/package-consumer-smoke.ts` packs every workspace, records SHA-256 for each tarball, imports every JavaScript entrypoint from the installed artifacts, and emits an `installed_passed` `package_import` result per provider package when `ZHIVEX_PROVIDER_CONFORMANCE_INSTALLED_OUTPUT` is set. CI merges that report with offline evidence, uploads JSON plus Markdown for 14 days, and creates a GitHub/Sigstore artifact attestation for the Node 24 report on pushes to `main`.

## Covered Capabilities

The common integration tests cover:

- `generateText`
- `streamText`
- tools
- structured output
- embeddings where supported
- reasoning where supported

Provider-specific integration files may cover additional adapter behavior.

The generic provider smoke records `agent_tool_loop` as declared and offline support but does not certify durable agent persistence or approval/resume. For the
fail-closed Gemini, DeepSeek, Qwen, approval/resume, streaming, and real
Postgres gate, run `bun run test:integration:agents` as documented in
[`AGENT_RELEASE.md`](./AGENT_RELEASE.md).

## Environment Variables

| Provider | Required environment |
| --- | --- |
| `openai` | `OPENAI_API_KEY`; optional `OPENAI_INTEGRATION_MODEL` (defaults to `gpt-5.6-luna`) and `OPENAI_INTEGRATION_EMBEDDING_MODEL` |
| `xai` | `XAI_API_KEY`. Set `XAI_INTEGRATION_MODEL=grok-5-beta` only for teams with beta access. The default stays `grok-4.6`. Leave `XAI_BASE_URL` unset for automatic global routing. |
| `meta` | `MODEL_API_KEY`; optional `META_BASE_URL` and `META_INTEGRATION_MODEL`. Smoke defaults to `muse-ember-1.1` in Standard mode. |
| `azure-openai` | `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_ENDPOINT` |
| `anthropic` | `ANTHROPIC_API_KEY` |
| `gemini` | `GEMINI_API_KEY` or `GOOGLE_GENERATIVE_AI_API_KEY` |
| `openrouter` | `OPENROUTER_API_KEY` |
| `deepseek` | `DEEPSEEK_API_KEY` |
| `minimax` | `MINIMAX_API_KEY`; optional `MINIMAX_INTEGRATION_MODEL` (defaults to `MiniMax-M4`). Run `bun run test:integration:minimax`. The route omits sampling and forced tool choice, uses `low` reasoning effort and prompted structured output. |
| `zai` | `ZAI_API_KEY`; optional `ZAI_BASE_URL`, `ZAI_ENDPOINT=general|coding`, `ZAI_INTEGRATION_MODEL` (defaults to `glm-5.3-flash`), `ZAI_INTEGRATION_IMAGE_URL`, and `ZAI_INTEGRATION_IMAGE_MEDIA_TYPE`. |
| `qwen` | `QWEN_API_KEY` or `DASHSCOPE_API_KEY`; optional `QWEN_WORKSPACE_ID`, `QWEN_REGION`, endpoint overrides, and model overrides for extended multimodal/realtime coverage |
| `kimi` | `KIMI_API_KEY` or `MOONSHOT_API_KEY`; optional `KIMI_BASE_URL` or `MOONSHOT_BASE_URL`, plus `KIMI_INTEGRATION_MODEL` (defaults to `kimi-k3`) |
| `bedrock-converse` | `AWS_REGION`; AWS credentials via the default provider chain, or `AWS_BEARER_TOKEN_BEDROCK` / `createBedrock({ apiKey })` for Bedrock bearer API keys |
| `bedrock-openai` | `BEDROCK_OPENAI_BASE_URL`, plus `BEDROCK_API_KEY` or `AWS_BEARER_TOKEN_BEDROCK` |
| `ollama` | `OLLAMA_INTEGRATION=1`; a reachable service is required, with optional `OLLAMA_HOST`, `OLLAMA_INTEGRATION_MODEL`, and `OLLAMA_INTEGRATION_EMBEDDING_MODEL`. Direct `ollama.com` also requires `OLLAMA_API_KEY` and skips structured-output and embedding smoke. Thinking smoke is enabled for recognized Qwen 3/3.5, GPT-OSS, DeepSeek R1/v3.1, and Gemma 4 model IDs. |
| `vertex` | Gemini: API key or bearer credentials. Partners: bearer credentials. Configure `VERTEX_ACCESS_TOKEN` / `GOOGLE_ACCESS_TOKEN` with a project/base URL, or opt into ADC using `VERTEX_INTEGRATION_USE_ADC=1` with a project/base URL and no token/API-key environment variables. |

For Vertex ADC testing, the Google authentication library must be able to resolve
Application Default Credentials (for example, an existing local ADC login or
`GOOGLE_APPLICATION_CREDENTIALS`). `VERTEX_INTEGRATION_USE_ADC=1` only opts into
testing that credential chain; it does not certify valid credentials or IAM access.
Unset `VERTEX_ACCESS_TOKEN`, `GOOGLE_ACCESS_TOKEN`, `VERTEX_API_KEY` and
`GOOGLE_API_KEY` for that test process: those sources otherwise take precedence
in the provider. Partner model access must also be enabled for the project.

For a bounded Vertex inference check with ADC, run:

```bash
VERTEX_INTEGRATION_USE_ADC=1 VERTEX_API_KEY= GOOGLE_API_KEY= \
VERTEX_ACCESS_TOKEN= GOOGLE_ACCESS_TOKEN= \
bun run scripts/smoke/vertex/vertex-live-smoke.ts
```

This explicitly performs chargeable live requests: streaming, native schema,
one client tool loop (at most three model steps), and four embedding models.
E5 uses `us-central1` by default; set `VERTEX_E5_LOCATION=europe-west4` for the
other documented region. The other scenarios use the configured Vertex location.
It defaults to gpt-oss 120B for chat; override `VERTEX_INTEGRATION_MODEL` for a
compatible model. Each SDK operation has a 30-second timeout and no retries.
It prints only check results, usage and HTTP status, and exits nonzero if any
check fails. It does not modify `.env` or print credentials or model text.
The selected location must support each checked model; individual model success
does not establish full provider certification.

Optional variables such as provider base URLs, model overrides, API versions, and embedding model overrides are read by `packages/core/tests/integration-registry.ts`.

Run `bun run test:integration:deepseek` with `DEEPSEEK_API_KEY` to check DeepSeek in isolation.
The text and streaming cases use temperature zero with thinking disabled for literal marker
copying. Both require a normal stop, and streamed chunks must reconstruct the collected text.
The reasoning case uses high effort without a temperature override and allows 512 tokens
for thinking and the visible answer together. It checks the exact product of two integers,
positive reasoning token usage and a normal stop. The tool and structured output cases
keep their existing settings.

For the extended DeepSeek V4 smoke, enable the provider-specific suite explicitly:

```bash
DEEPSEEK_EXTENDED_INTEGRATION=1 \
DEEPSEEK_API_KEY=... \
bun run test:integration:deepseek
```

This covers the common capability suites plus live `models.list()`, `balance.get()`, FIM generate/stream, and chat prefix completion. `DEEPSEEK_BASE_URL` and `DEEPSEEK_BETA_BASE_URL` are optional overrides for compatible gateways or test environments. The extended suite is skipped unless both `DEEPSEEK_API_KEY` and `DEEPSEEK_EXTENDED_INTEGRATION=1` are present; a skip is not live validation.

For an authenticated Z.ai GLM-5.3 Flash general-API smoke, opt in explicitly:

```bash
ZAI_API_KEY=... \
ZAI_INTEGRATION_MODEL=glm-5.3-flash \
ZAI_EXTENDED_INTEGRATION=1 \
bun run test:integration:zai
```

Set `ZAI_ENDPOINT=coding` to exercise the same model through GLM Coding Plan. Add `ZAI_INTEGRATION_IMAGE_URL=https://...` and optionally `ZAI_INTEGRATION_IMAGE_MEDIA_TYPE=image/png` to include the vision check. The general Model API and Coding Plan are distinct credential and routing surfaces, so a pass on one does not certify the other. A skipped or fixture-only run is not live validation.

The Kimi K3 smoke path uses `temperature: 1`, `reasoning.effort: "max"`, and `toolChoice: "required"` to match the upstream K3 contract. Override `KIMI_INTEGRATION_MODEL` only when intentionally validating an older K2.x family.

For extended Qwen coverage, enable `QWEN_EXTENDED_INTEGRATION=1` and run `bun run test:integration:qwen`. The provider-specific tests are individually gated by `QWEN_MULTIMODAL_EMBEDDING_MODEL`, `QWEN_RERANK_MODEL`, `QWEN_ASR_MODEL`, `QWEN_TTS_MODEL`, `QWEN_IMAGE_MODEL`, `QWEN_VIDEO_MODEL`, and `QWEN_REALTIME_MODEL`; URL inputs and workspace/endpoint variables are documented in `packages/qwen/README.md`. A skipped surface is not a live validation.

The common Qwen smoke keeps `qwen3.7-plus` as its compatibility default. To certify Qwen 3.8 Flash against the standard international endpoint when the account exposes it there, run:

```bash
QWEN_INTEGRATION_MODEL=qwen3.8-flash \
bun --env-file=.env run test:integration:qwen
```

To certify Qwen 3.8 Max instead, run:

```bash
QWEN_INTEGRATION_MODEL=qwen3.8-max \
bun --env-file=.env run test:integration:qwen
```

Add `QWEN_WORKSPACE_ID=... QWEN_REGION=...` to target a regional workspace explicitly. A provider `access_denied` response proves that the request reached QwenCloud but does not certify the model: confirm that the account, key, and selected region are entitled to that exact model ID.

The common tool-loop check disables thinking only for the hybrid production IDs `qwen3.8-flash` and `qwen3.8-max`, forces the named tool on the first model step, and returns to automatic selection for the final answer. Earlier Qwen families keep their existing smoke behavior, while the thinking-only `qwen3.8-max-preview` is never assigned these overrides.

Passing contract tests without this authenticated run proves adapter behavior, not live provider availability.

### Inline image checks

Run the opt-in cross-provider image smoke with `INLINE_IMAGE_INTEGRATION=1 bun --env-file=.env run test:integration packages/core/tests/image-input.integration.test.ts`. It checks synthetic PNG base64/data URLs, generation and streaming, and real invalid-image errors for OpenAI Chat/Responses, Qwen Chat/Responses, Meta Chat/Responses, and Anthropic Messages when their credentials are configured. This smoke accepts `MODEL_API_KEY` as a fallback for `META_API_KEY` and defaults Meta to `muse-spark-1.3` with `minimal` reasoning and a 512-token output budget; `META_INTEGRATION_MODEL` overrides the model. Missing credentials skip that provider and do not certify it. Qwen Responses can report failure inside HTTP 200 SSE; these events reject with the bounded `QWEN_RESPONSE_FAILED` diagnostic rather than resolving `collect()` with an empty result.

## No-Credentials Example

On a machine with no provider credentials configured, live rows use `skipped_missing_credentials` and the summary will resemble:

```text
# Zhivex AI SDK Provider Smoke Report

Generated: 2026-05-06T00:00:00.000Z

Live passed: 0
Skipped credentials: 15 or more capability rows

| Provider | Capability | Evidence | Status | Model | Endpoint | Artifact |
| --- | --- | --- | --- | --- | --- | --- |
| openai | generateText | live | skipped_missing_credentials | gpt-5.6-luna | openai:responses | checkout |
| azure-openai | generateText | live | skipped_missing_credentials | gpt-5.4-nano | azure-openai:default-api-version | checkout |
| anthropic | generateText | live | skipped_missing_credentials | claude-opus-5 | anthropic:messages | checkout |
```

The real output includes every provider in the registry.

## Release Guidance

Run this before publishing or validating a release candidate:

```bash
bun run typecheck
bun run test
bun run build
bun run smoke:providers
```

For a release confidence note, record the provider report along with whether `test:integration` ran live provider cases or skipped them due to missing credentials.


## Azure OpenAI Responses smoke

The common Azure OpenAI integration route uses Chat Completions for its default
model. [`scripts/smoke/azure-responses-live-smoke.ts`](../../scripts/smoke/azure-responses-live-smoke.ts)
checks the Responses route with up to 16 billable requests. Run it from a checkout
after `bun install --frozen-lockfile --ignore-scripts` and `bun run build`.

```bash
AZURE_OPENAI_ENDPOINT=https://<resource>.openai.azure.com \
AZURE_OPENAI_API_KEY=... \
AZURE_OPENAI_INTEGRATION_MODEL=gpt-5.4-nano \
bun run scripts/smoke/azure-responses-live-smoke.ts
```

To use Microsoft Entra ID, replace the API key with `AZURE_OPENAI_AUTH_TOKEN`, a
bearer token for `https://cognitiveservices.azure.com/.default` from an identity
with the Cognitive Services OpenAI User role. Set only one credential. The
deployment defaults to `gpt-5.4-nano`. When its name differs from the model, also
set `AZURE_OPENAI_INTEGRATION_BASE_MODEL`, for example `gpt-5.4`. The resource
region must support the Responses API.

The scenarios cover stored and `store: false` continuation, tool loops in
generation and streaming, rebuilt history, native structured output, raw
`providerOptions` and a length-limited response. Reasoning models run with `low`
effort. Other models also check `topP`. Add `--harness` for four more requests
that exercise the shell and apply patch tools with canned output; no command runs
and no file changes. Use a deployment that supports both tools.

Each request allows 2,048 output tokens, times out after 60 seconds and is not
retried. Stored scenarios leave synthetic responses in the resource for Azure's
default 30-day retention. Output is one JSON line per scenario with the result,
usage and error identifiers, without credentials or model text. Any failure exits
nonzero. [`scripts/ci/azure-responses-smoke.test.ts`](../../scripts/ci/azure-responses-smoke.test.ts)
checks the script offline.

## Vertex batch lifecycle smoke

`scripts/smoke/vertex/vertex-batch-live-smoke.ts` uses ADC explicitly and a configured
GOOGLE_CLOUD_PROJECT. Starting it creates a private temporary GCS bucket in
us-central1, uploads one synthetic JSONL request, and submits one Gemini 2.5
Flash batch. Obtain authorization for these chargeable temporary resources.
It disables soft-delete retention on its own bucket so cleanup does not retain
its test data. State files contain resource identifiers, never tokens.

```bash
bun run scripts/smoke/vertex/vertex-batch-live-smoke.ts start /tmp/vertex-batch-state.json
bun run scripts/smoke/vertex/vertex-batch-live-smoke.ts status /tmp/vertex-batch-state.json
bun run scripts/smoke/vertex/vertex-batch-live-smoke.ts cleanup /tmp/vertex-batch-state.json
```

Repeat status against the same state file until terminal; never restart because
a job is queued. Status verifies exactly one expected output on success. Cleanup
checks the bucket ownership label and object names, refuses active jobs, removes
its own objects and bucket, and observes the batch deletion operation. Repeat
cleanup if pendingDeletion is reported. If cancellation is needed, use the
`cancel` command with the same state file, then observe terminal status before
cleanup. Keep the state file until cleanup is confirmed. No existing user
bucket or job is selected automatically.


### Vertex OCR content verification

`scripts/smoke/vertex/vertex-ocr-live-smoke.ts` makes two bounded billable calls using a
synthetic invoice image checked into the Vertex test fixtures. It requires the
complete fixture text, not merely HTTP success. It does not log credentials or
extracted text. DeepSeek defaults to global and Mistral to us-central1; override
with VERTEX_OCR_LOCATION and VERTEX_MISTRAL_LOCATION respectively.

```bash
VERTEX_INTEGRATION_USE_ADC=1 VERTEX_API_KEY= GOOGLE_API_KEY= VERTEX_ACCESS_TOKEN= GOOGLE_ACCESS_TOKEN= bun scripts/smoke/vertex/vertex-ocr-live-smoke.ts
```

As of the September 19 audit, DeepSeek responded but omitted text from the
fixture, while Mistral returned 404 (model not found or no access). These are
unresolved content-quality/access results, not successful OCR certification.


### Vertex Live turn

`scripts/smoke/vertex/vertex-interruption-live-smoke.ts` uses one session with manual VAD,
requests a long synthetic answer, calls interrupt after its first audio chunk,
requires a server interrupted event, then verifies a short follow-up answer in
the same connection. It has a 45-second deadline and uses the same ADC setup as
the other Live smoke scripts.

`--image` sends the synthetic invoice PNG and asks for its total, requiring
the expected number, output audio and turn completion. This regression first
reproduced a server 1007 rejection of the invalid realtimeInput.media field.
After changing to mediaChunks, immediate image/text sends failed the content
assertion. With a one-second gap before the question, the same assertion passed
with four audio chunks. The smoke retains that pacing and expected amount.

`scripts/smoke/vertex/vertex-realtime-live-smoke.ts` explicitly opens one billable Live session
and verifies a synthetic text turn produces audio and the expected transcript.
It uses the default authenticated Node/Bun WebSocket transport, closes the
session and terminates sockets after 45 seconds. Defaults are
gemini-live-2.5-flash-native-audio and us-central1; override with VERTEX_LIVE_MODEL
and VERTEX_LIVE_LOCATION.

```bash
VERTEX_INTEGRATION_USE_ADC=1 VERTEX_API_KEY= GOOGLE_API_KEY= VERTEX_ACCESS_TOKEN= GOOGLE_ACCESS_TOKEN= bun scripts/smoke/vertex/vertex-realtime-live-smoke.ts
```

Add `--tools` to the Vertex Live smoke to require one get_verification_code call,
return a synthetic randomized code, and verify the spoken transcript contains
that code. The verifier waits for turn-complete, not generation-complete, because
a tool call can finish one generation before its follow-up audio is produced.
A tool-only turn can also complete without audio; the tool smoke requires audio
and the verified code before accepting the subsequent completed turn.

Add `--audio` (separately from `--tools`) to send the synthetic fixture
`packages/vertex/tests/fixtures/live-hello-world.pcm`: mono signed 16-bit
little-endian PCM at 16 kHz saying "Please say hello world." It sends paced
100 ms chunks followed by silence for voice activity detection, and requires
both the user transcription and spoken assistant transcription to contain
"hello world", plus actual output audio and a completed turn. No microphone
access or recording is used.

`scripts/smoke/vertex/vertex-resumption-live-smoke.ts` opens two bounded Live connections
using ADC and a 55-second overall deadline. It remembers a synthetic randomized
code, obtains a resumable handle, closes the connection, and reconnects with
`providerOptions.sessionResumption.handle`. The second connection must speak the
correct code without replaying the original prompt. Handles and content are not
logged. Invoke with the same ADC environment as the Live turn smoke.

Use `--update` separately on `vertex-realtime-live-smoke.ts` to replace system
instructions after connection. The synthetic instructions require "hello world"
while the user asks an arithmetic question, so the expected response is not
provided in the user turn. The verifier still requires output audio, matching
transcription and turn completion.

`--translate` sends the synthetic English audio to
`gemini-3.5-live-translate-preview` in global, targeting Spanish. It requires
input transcription, translated "hola mundo", output audio and turn completion.
`VERTEX_LIVE_API_VERSION` can override v1 for preview diagnostics. Current live
attempts fail before setup acknowledgement: v1 and v1beta1 reject translationConfig
with close code 1007; global v1alpha fails the WebSocket upgrade. This route is
not live-certified. `VERTEX_LIVE_DIAGNOSTICS=1` prints the error message for these
synthetic tests; ordinary mode reports only outcome counters.
