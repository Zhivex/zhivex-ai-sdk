# Maintainer Docs

These documents are for repository maintainers and release operators. They are not part of the SDK adoption path for application developers.

Start with the [maintainer handoff](./HANDOFF.md) to identify the operator, check access, respond to a failed run or practice a release without publishing.

- [Pull request previews](./PR_PREVIEWS.md) for testing a proposed package before release.
- [Release Guide](./RELEASE.md): stable and prerelease npm publishing workflow.
- [Agent Release Readiness](./AGENT_RELEASE.md): agent-focused public surface, docs, examples, and validation gate.
- [Agent Live Certification Evidence](./AGENT_LIVE_CERTIFICATION.md): date-bound durable agent and installed-tarball evidence.
- [Realtime/Live Agent Certification](./AGENT_REALTIME_CERTIFICATION.md): fail-closed Gemini, Qwen, and OpenAI live gate plus deterministic tarball criteria.
- [Provider Conformance and Smoke](./PROVIDER_SMOKE.md): versioned JSON/Markdown evidence, TTL, baselines, installed artifacts, CI attestations, and live provider setup.
- [Model and Provider Maintenance](./MODEL_ONBOARDING.md): profile-based model onboarding, registry generation and coherence checks.
- [Agent store identity migration](./AGENT_STORE_MIGRATION.md): upgrade existing agent run and memory stores to canonical identity keys.
- [External effect reconciliation](../../scripts/reconciliation/README.md) for offline recovery tests.

## Historical reports and ownership

Keep reproducible procedures, dated summaries and generated matrices in the repository. Keep participant records, raw diagnostics and private coordination details out of public issues and commits.

- [Vertex verification and reproduction](./VERTEX_READINESS.md)
- [September provider certification: scope and procedure](./WEEKLY_PROVIDER_LIVE_2026_09_16.md)
- [Qwen Omni HTTP results](../providers/qwen/QWEN_OMNI_FLASH_LIVE.md) and [React and voice integration](../providers/qwen/REACT_QWEN_LIVE.md) from September 18, 2026.
- [Golden Path procedure and trial format](./GOLDEN_PATH_VERIFICATION.md)

Use the [provider evidence table](../reference/PROVIDERS.md#provider-evidence-by-adapter) to check the tested commit, scope and expiration date before relying on a result.
