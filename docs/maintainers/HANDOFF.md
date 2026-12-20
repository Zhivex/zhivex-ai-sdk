# Maintainer handoff

Use this guide to take over a review, diagnose a failed check or decide whether a release can proceed. Start with read access. Keep the current operator in charge until the receiving maintainer explicitly accepts the work.

**If an incident is active**, pause further dispatches and retries. Identify the repository, commit, workflow run and affected versions. Go directly to [Stop and recover](#stop-and-recover). Never put a credential, environment dump, customer prompt or raw provider response in a handoff record.

## Contacts and minimum access

Find the responsible maintainer in [CODEOWNERS](../../.github/CODEOWNERS). The current contact is [@mortiz-dev](https://github.com/mortiz-dev). Use the affected PR or a [repository issue](https://github.com/Zhivex/zhivex-ai-sdk/issues) for routine coordination. Ask the maintainer to route account-specific decisions to the relevant owner. Record the named backup, availability and private escalation channel in the team’s restricted handoff record. A contributor becomes a backup only after accepting the assignment.

| Task | Responsible role and contact route | Minimum access and boundary |
| --- | --- | --- |
| Inspect a run, reproduce a failure or rehearse | Backup operator, with the primary maintainer observing the rehearsal | Read the repository, public registry and relevant logs. Local build tools suffice. No production account or provider key is needed. |
| Propose a model or SDK fix | Contributor, then the owner of the changed paths on the PR | A fork or writable topic branch suffices. The author supplies tests and evidence. |
| Approve a protected change | Eligible [code owner](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners) other than the author | Write access and coverage of the changed paths. Resolve review threads and check the current head after every push. |
| Start, retry or stop a workflow | Authorized release operator via [Actions](https://github.com/Zhivex/zhivex-ai-sdk/actions) | Repository write for [manual dispatch](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow) or [cancellation](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/cancel-a-workflow-run). Confirm the specific operation before using it. |
| Authorize a billable check | Provider account owner confirms limits. The designated environment reviewer checks the pending deployment. | The [reviewer](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments) needs repository read access and assignment to `provider-certification`. Only the account owner needs access to billing controls. |
| Publish and verify a release | Release operator coordinates with the npm package owner | The protected job uses OIDC. The operator needs no personal npm publish token. Escalate trust configuration to the npm package owner. |
| Change access or handle suspected disclosure | Repository administrator and the affected account owner via the agreed private channel | Reserve administration for changing rules, reviewers or access. Ask the credential owner to revoke or rotate exposed material. Follow [SECURITY.md](../../SECURITY.md). |

**Check the actual controls before acting.** Inspect the branch rules and the target environment with the administrator. Both workflows target `main`. The certification environment requires manual review. The npm environment has a branch restriction with no required reviewer configured as of 2026-12-20. Treat release dispatch as authorization to publish. Never rely on a later approval prompt. If the only eligible reviewer authored the PR, leave it pending and escalate. A past exception grants no standing permission.

## Start a shift

1. Ask the outgoing maintainer for the last known good SHA, open PRs, pending runs, affected packages, requested channel or certification scope, outstanding approvals and next decision. Check [Actions](https://github.com/Zhivex/zhivex-ai-sdk/actions) before starting another run.
2. Confirm who can review, who can execute and who owns the relevant account. Agree on a private contact route before accepting incident duty. If private vulnerability reporting is unavailable, request a private channel from the maintainer without disclosing incident details publicly.
3. Work in a fresh directory with Bun and Node versions from the [release validation job](../../.github/workflows/release.yml). Use a clean shell without credentials. For a quick local check, run the following commands in order and stop at the first unexpected failure.

```bash
git clone --single-branch --branch main https://github.com/Zhivex/zhivex-ai-sdk.git
cd zhivex-ai-sdk
git status --short --branch
git rev-parse HEAD
bun --version
node --version
bun install --frozen-lockfile --ignore-scripts
bun run lock:check
bun run provider:check
bun run docs:check
bun run vitest run scripts/release/check-release-readiness.test.ts scripts/ci/provider-certification.test.ts
bun run build
bun run provider:inventory
```

Compare the inventory SHA with `git rev-parse HEAD` and confirm `dirty` is false. Without credentials, expect blockers for live checks. The inventory makes no provider calls. If Bun cannot resolve `#secure-id`, check the build first. Core resolves that import through `dist/`. Rebuild on the selected SHA before retrying the inventory or verifying downloaded evidence.

## Choose the procedure

| Assignment | Procedure and expected outcome |
| --- | --- |
| First backup practice | Use a separate directory for the [release rehearsal](./RELEASE.md#rehearse-a-stable-release-without-publishing). The backup demonstrates the dirty-tree stop and recovery unaided. The primary records any intervention. End before versioning or dispatch. |
| Stable or prerelease candidate | Follow the [release guide](./RELEASE.md#before-any-publish) and [agent gates](./AGENT_RELEASE.md) for affected features. Compare changesets, package versions, dependency ranges, tarball contents and passing CI against the intended SHA. Use `release:check` for `latest` and `release:check:next` for `next`. An empty batch has nothing new to publish. |
| Text or durable certification | Review the inventory and the [scope guide](./PROVIDER_SMOKE.md#certification-scope-and-renewal). Confirm models, endpoints, quota, provider-side spending limits and budget before dispatch. The recorded USD amount cannot enforce a cap. Check the run origin, SHA and artifact digest, then [verify the saved report](./PROVIDER_SMOKE.md#protected-execution) on that SHA. |
| Interpret coverage | Compare the [dated matrix](../reference/PROVIDERS.md#provider-evidence-by-adapter), [durable evidence](./AGENT_LIVE_CERTIFICATION.md) and [realtime procedure](./AGENT_REALTIME_CERTIFICATION.md). Keep offline tests, package imports, live text, durable agents and realtime separate. Renew affected evidence on a route or commit change, failure, omission or expiry. |
| Second backup practice | Diagnose a simulated regression and review a provider change against [model onboarding](./MODEL_ONBOARDING.md). Check the upstream source, catalog, request mapping and both supported and rejected cases. Compare actual permissions with the table above. Propose any ownership changes separately for review. |

## Stop and recover

In [Actions](https://github.com/Zhivex/zhivex-ai-sdk/actions), open the run and select the failed attempt. Expand the first failing step and compare its inputs with the last successful run for the same scope. Record the job and step, UTC time, SHA and a sanitized error category. Check whether the failure happened before or after any external effect. The [release stop conditions](./RELEASE.md#stop-conditions) apply throughout.

| Signal | Immediate action | Evidence required to resume |
| --- | --- | --- |
| Wrong branch, changed SHA, dirty tree, failed CI, unclear reviewer or inconsistent batch | Withhold dispatch. Preserve local work and reproduce on a clean checkout. Compare manifests, changesets and lock snapshots. | Reviewed source, matching branch and SHA, clean tree, required checks and agreed batch. |
| A required provider check failed, was omitted or expired | Keep that scope uncertified. Check the selected route and configuration. Route access errors to the account owner, quota errors to the budget owner and response mismatches to the adapter owner. Avoid blind paid retries. | A newly authorized passing run for the affected scope, verified on the matching commit. |
| Wrong target or suspected leak during a run | Withhold or reject pending approval. If running, have the operator select **Cancel workflow** in Actions and confirm the final state. Contact the administrator privately. | Owner confirms containment, affected credentials have been handled and any completed external effects have been reconciled. Cancellation cannot undo a completed publish or charge. |
| Publish failed or the registry shows only part of the batch | Freeze retries. Compare each exact package version and tag with the validated batch. Check integrity, provenance and source SHA using the [release recovery procedure](./RELEASE.md#stable-release-to-latest). | Resolve propagation delays or escalate mismatched bytes. A rerun of failed jobs reuses validated artifacts. A fresh dispatch selects pending versions again. Obtain authorization for the chosen recovery. |
| Public verification, tag collection or tag push failed | Check which versions are already public and where verification stopped. Preserve the original artifact and run links. Never re-version a successful upload just to recover tags. | Confirm registry versions, tags, integrity, provenance and installed behavior before resuming tag recovery on the exact source commit. |

## Prepare a correction

Reproduce the smallest failing case with a fixture and capture the expected behavior. For a security incident, coordinate the fix privately first. Otherwise branch from clean `main`, add the regression test and fix the owning layer. Follow [contributing](../../CONTRIBUTING.md) for changesets and review affected exports and documentation. Run the focused test, then `bun run docs:check`, `bun run typecheck`, `bun run test` and `bun run build`. Repeat the affected package and certification gates under their normal approvals.

Open a PR with the cause, affected versions, regression test and remaining risks. Correct already published behavior in a new reviewed version. Never overwrite an immutable version or move a tag to hide a failed check.

## Transfer record

Copy this record into the agreed restricted channel. Keep only sanitized evidence and links accessible to the receiving operator.

```text
UTC window, outgoing maintainer, receiving maintainer and availability
Reviewer, authorized operator, escalation role and confirmed private contact route
Repository, branch, SHA, last known good SHA, affected packages and versions
PR, workflow run and attempt, channel or scope, observed time and expiry
Checks passed, failed or skipped, evidence links and external effects already completed
Decision to stop or proceed, reason, next action, owner and next review time
Practice dates, observed interventions and guide corrections
Receiving maintainer's written acceptance and time
```

If nobody accepts, keep the role vacant, record the blocker and review it weekly. For an accepted backup, book both practices and record the outcomes separately. Documenting a procedure alone does not establish independent coverage.
