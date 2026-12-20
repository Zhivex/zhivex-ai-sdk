import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderProviderConformanceMarkdown } from "../../packages/core/src/index.js";
import { inventory, scopes, ttlHours, verifyCertification, type Scope } from "./certification-scope.js";
import { createProviderConformanceReport, runLiveTests } from "./provider-smoke-report.js";

type Outcome = ReturnType<typeof runLiveTests>;
export const textTestPattern = `(?:^|\\s)(${scopes.text.join("|")}) generates text with the common SDK contract$`;

// Only emit fixed labels in public Actions logs. Never forward provider payloads.
function failureCategory(message: string) {
  const status = message.match(/(?:HTTP|status|failed with)\D{0,10}([45]\d\d)\b/i)?.[1];
  if (status) return `HTTP ${status}`;
  if (/quota|billing|insufficient balance|credits exhausted/i.test(message)) return "quota or billing";
  if (/ECONN|ENOTFOUND|fetch failed/i.test(message)) return "connection";
  if (/timed? ?out|timeout/i.test(message)) return "timeout";
  if (/PostgresError|SQLSTATE/i.test(message)) return "Postgres";
  if (/did not reproduce|token mismatch/i.test(message)) return "stream token mismatch";
  if (/AssertionError|ERR_ASSERTION/i.test(message)) return "assertion";
  return "no matching pass";
}

export function checkSourceRun(scope: Scope, outcome: Outcome) {
  const assertions = outcome.report.testResults?.flatMap(file => file.assertionResults ?? []) ?? [];
  const expected = scope === "text"
    ? scopes.text.map(name => `${name} generates text with the common SDK contract`)
    : [
        ...scopes.durable.flatMap(name => [
          `${name} suspends a real tool call, restarts, resumes, and journals it once`,
          `${name} streams a real agent run and persists the final state`
        ]),
        "enforces real Postgres claims, CAS, leases, and tool-journal ownership"
      ];
  const missing = expected.flatMap(title => {
    const row = assertions.find(entry => entry.title === title);
    return row?.status === "passed" ? [] : [`${title} (${failureCategory(row?.failureMessages?.join("\n") ?? "")})`];
  });
  if (outcome.processStatus !== 0 || !outcome.report.success || missing.length) {
    throw new Error(`Source certification failed. Missing successful tests: ${missing.join(", ") || "suite setup or cleanup"}`);
  }
}

export function buildEvidence(scope: Scope, outcome: Outcome, installedOutput?: string, now = new Date()) {
  checkSourceRun(scope, outcome);
  const report = createProviderConformanceReport({ vitestReport: outcome.report, now, ttlHours });
  report.generator = "scripts/ci/provider-certification.ts";
  const selected: readonly string[] = scopes[scope];
  report.providers = report.providers.filter(entry => selected.includes(entry.provider));
  for (const { provider, results } of report.providers) {
    const capability = scope === "text" ? "generateText" : "agent_tool_loop";
    const source = results.find(result => result.capability === capability && result.evidence === "live");
    if (source?.status !== "live_passed") throw new Error(`Missing live ${capability} result for ${provider}.`);
    results.splice(0, results.length, source);
    if (scope === "durable") {
      const lines = installedOutput?.split(/\r?\n/);
      const prefix = `Installed artifact: ${source.artifact.packageName}@${source.artifact.packageVersion} `;
      const integrity = lines?.find(line => line.startsWith(prefix))?.slice(prefix.length);
      if (!lines?.includes("INSTALLED_AGENT_LIVE_SMOKE_OK") ||
          !integrity ||
          !lines.includes(`Installed agent live smoke: ${provider}/${source.modelId} PASS`)) {
        throw new Error(`Missing installed approval/restart proof for ${provider}.`);
      }
      source.capability = "durable_approval_restart_stream";
      results.push({
        ...source, capability: "durable_approval_restart", artifact: { ...source.artifact, kind: "installed", integrity },
        attempts: 1, durationMs: undefined
      });
    }
  }
  return verifyCertification(report, scope, now);
}

function certify(scope: Scope, directory: string) {
  const plan = inventory();
  if (plan[scope].blockers.length) throw new Error(plan[scope].blockers.join("\n"));
  if (process.env.GITHUB_SHA && process.env.GITHUB_SHA !== plan.gitSha) throw new Error("Checkout SHA mismatch.");
  if (plan.dirty) {
    throw new Error("Use a clean checkout for certification.");
  }
  // Create a fresh directory so a failed run cannot leave a previous PASS in its place.
  mkdirSync(directory, { mode: 0o700 });
  const save = (name: string, value: string) =>
    writeFileSync(join(directory, name), value, { mode: 0o600 });
  save("scope.json", JSON.stringify(plan, null, 2) + "\n");
  if (scope === "durable") {
    process.env.ZHIVEX_AGENT_LIVE_CERTIFICATION = "1";
    process.env.ZHIVEX_AGENT_LIVE_PROVIDERS = scopes.durable.join(",");
  }
  const outcome = runLiveTests(scope === "text"
    ? { file: "packages/core/tests/text-streaming.integration.test.ts", pattern: textTestPattern }
    : { file: "packages/core/tests/agent-live.integration.test.ts" });
  let installedOutput: string | undefined;
  if (scope === "durable") {
    checkSourceRun(scope, outcome);
    const installed = spawnSync("bun", ["run", "smoke:packages:agents-live"], { encoding: "utf8" });
    if (installed.status !== 0) {
      const passed = scopes.durable.filter(name => installed.stdout?.includes(`Installed agent live smoke: ${name}/`));
      throw new Error(`Installed agent certification failed (${failureCategory(installed.stderr ?? "")}). Completed: ${passed.join(", ") || "none"}.`);
    }
    installedOutput = installed.stdout;
  }
  const report = buildEvidence(scope, outcome, installedOutput);
  save("report.json", JSON.stringify(report, null, 2) + "\n");
  save("report.md", renderProviderConformanceMarkdown(report));
  console.log(`Certified ${scope} on ${plan.gitSha} through ${report.expiresAt}.`);
}

if (import.meta.main) {
  const [command, scope, path, ...extra] = process.argv.slice(2);
  if (command === "inventory" && !scope) {
    console.log(JSON.stringify(inventory(), null, 2));
  } else if ((scope === "text" || scope === "durable") && path && !extra.length) {
    if (command === "run") certify(scope, path);
    else if (command === "verify") {
      const report = verifyCertification(JSON.parse(readFileSync(path, "utf8")), scope);
      console.log(`Verified ${scope} on ${report.source.gitSha} through ${report.expiresAt}.`);
    } else throw new Error("Expected run or verify.");
  } else {
    throw new Error("Usage: bun run provider:certify run <text|durable> <new-directory> or verify <text|durable> <report.json>");
  }
}
