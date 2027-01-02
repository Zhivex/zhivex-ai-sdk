import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { integrationProviderStatuses } from "../../packages/core/tests/integration-registry.js";
import { inventory, scopes, verifyCertification } from "./certification-scope.js";
import { buildEvidence, textTestPattern } from "./provider-certification.js";
import { mergeCheckedReports, packageVersion } from "./provider-smoke-report.js";

// Model a configured registry without credentials, network calls or Postgres.
vi.mock("../../packages/core/tests/integration-registry.js", async importOriginal => {
  for (const name of ["OPENAI", "GEMINI", "DEEPSEEK", "QWEN"]) {
    vi.stubEnv(`${name}_INTEGRATION_MODEL`, undefined);
    vi.stubEnv(`${name}_BASE_URL`, undefined);
  }
  vi.stubEnv("QWEN_REGION", undefined);
  const original = await importOriginal<typeof import("../../packages/core/tests/integration-registry.js")>();
  return {
    integrationProviderStatuses: original.integrationProviderStatuses.map(route => ({
      ...route, status: "ready", missingRequirements: []
    }))
  };
});

const now = new Date("2026-12-20T12:00:00Z");
const outcome = (suite: string, titles: string[]) => ({
  processStatus: 0,
  report: { success: true, testResults: [{
    assertionResults: titles.map(title => ({ title, ancestorTitles: [suite], status: "passed" }))
  }] }
});
const textTitles = scopes.text.map(name => `${name} generates text with the common SDK contract`);
const text = () => buildEvidence("text", outcome("generateText capability integration", textTitles), undefined, now);
const durable = () => outcome("live agent providers with real Postgres durability", [
  ...scopes.durable.flatMap(name => [
    `${name} suspends a real tool call, restarts, resumes, and journals it once`,
    `${name} streams a real agent run and persists the final state`
  ]),
  "enforces real Postgres claims, CAS, leases, and tool-journal ownership"
]);
const installed = [
  ...scopes.durable.map(name => {
    const pkg = `@zhivex-ai/${name}`;
    return `Installed artifact: ${pkg}@${packageVersion(pkg)} sha256:${"a".repeat(64)}`;
  }),
  "Installed agent live smoke: gemini/gemini-3.7-flash PASS",
  "Installed agent live smoke: deepseek/deepseek-v4-flash PASS",
  "Installed agent live smoke: qwen/qwen3.7-plus PASS",
  "INSTALLED_AGENT_LIVE_SMOKE_OK"
].join("\n");

afterEach(() => vi.unstubAllEnvs());

describe("provider certification scope", () => {
  it("accounts for packages independently of integration routes", () => {
    const plan = inventory();
    expect(plan.adapters).toHaveLength(15);
    expect(plan.adapters.find(a => a.id === "minimax")).toMatchObject({
      coverage: "integration_registry", routes: [{ name: "minimax", requirements: ["MINIMAX_API_KEY"] }]
    });
    expect(plan.adapters.find(a => a.id === "bedrock")?.routes.map(r => r.name))
      .toEqual(["bedrock-converse", "bedrock-openai"]);
    const replaced = [...integrationProviderStatuses];
    replaced[0] = replaced[1]!;
    expect(() => inventory(replaced)).toThrow(/route/);
    expect(() => inventory([...integrationProviderStatuses, replaced[0]!])).toThrow(/duplicate/);
  });

  it("requires budget, quota review, route credentials and a disposable DB without printing secrets", () => {
    vi.stubEnv("ZHIVEX_POSTGRES_INTEGRATION_URL", "");
    vi.stubEnv("ZHIVEX_CERTIFICATION_BUDGET_USD", "0");
    vi.stubEnv("ZHIVEX_CERTIFICATION_QUOTA_REVIEWED", "");
    const plan = inventory();
    expect(plan.text.blockers).toHaveLength(2);
    expect(plan.durable.blockers).toHaveLength(3);
    vi.stubEnv("ZHIVEX_POSTGRES_INTEGRATION_URL", "postgres://private.invalid/test");
    vi.stubEnv("ZHIVEX_CERTIFICATION_BUDGET_USD", "5");
    vi.stubEnv("ZHIVEX_CERTIFICATION_QUOTA_REVIEWED", "1");
    const ready = inventory();
    expect(ready.durable.blockers).toEqual([]);
    expect(JSON.stringify(ready)).not.toContain("private.invalid");
    const changed = structuredClone(integrationProviderStatuses);
    const openai = changed.find(entry => entry.name === "openai")!;
    openai.status = "skipped_missing_credentials";
    openai.textModelId = "other";
    const blocked = inventory(changed);
    expect(blocked.text.blockers).toHaveLength(2);
    expect(blocked.durable.blockers).toEqual([]);
  });

  it("selects only the four common text checks", () => {
    const pattern = new RegExp(textTestPattern);
    const selected = integrationProviderStatuses.filter(({ name }) =>
      pattern.test(`generateText capability integration > ${name} generates text with the common SDK contract`));
    expect(selected.map(route => route.name).sort()).toEqual(["deepseek", "gemini", "openai", "qwen"]);
    expect("openai streams text with the common SDK contract").not.toMatch(pattern);
    expect(text().providers.map(p => p.provider).sort()).toEqual(["deepseek", "gemini", "openai", "qwen"]);
  });

  it.each(["failed", "skipped_missing_credentials", "missing", "wrong model", "wrong endpoint",
    "wrong package", "wrong version", "wrong artifact", "wrong SHA", "future", "extended TTL"])(
    "rejects %s even with the same provider and capability", change => {
      const report = text();
      const provider = report.providers[0]!;
      const row = provider.results[0]!;
      switch (change) {
        case "failed":
          row.status = "failed";
          row.error = { code: "test", message: "test failure", retryable: false };
          break;
        case "skipped_missing_credentials": row.status = change; break;
        case "missing": provider.results = []; break;
        case "wrong model": row.modelId = "other"; break;
        case "wrong endpoint": row.endpoint = "other"; break;
        case "wrong package": row.artifact.packageName = "other"; break;
        case "wrong version": row.artifact.packageVersion = "0.0.0"; break;
        case "wrong artifact": row.artifact.kind = "installed"; break;
        case "wrong SHA": report.source.gitSha = "a".repeat(40); break;
        case "future": row.observedAt = "2026-12-21T00:00:00Z"; break;
        case "extended TTL": row.expiresAt = "2027-01-01T00:00:00Z"; break;
      }
      expect(() => verifyCertification(report, "text", now)).toThrow();
    }
  );

  it("expires at seven days and rejects collisions before merging", () => {
    const report = text();
    expect(() => verifyCertification(report, "text", new Date(report.expiresAt))).toThrow(/stale/);
    const changed = structuredClone(report);
    changed.providers[0]!.results[0]!.modelId = "other";
    expect(() => mergeCheckedReports([report, changed])).toThrow(/Conflicting evidence/);
  });

  it("does not promote a generic or synthetic report to a certification", () => {
    const report = text();
    report.generator = "synthetic-local-check";
    expect(() => verifyCertification(report, "text", now)).toThrow(/scoped certification/);
  });

  it("reports failure categories without exposing the provider response", () => {
    const source = durable();
    Object.assign(source.report.testResults[0]!.assertionResults[0]!, {
      status: "failed", failureMessages: ["Gemini request failed with status 429: private response"]
    });
    expect(() => buildEvidence("durable", source, installed, now)).toThrow(/gemini .*\(HTTP 429\)$/);
  });

  it("requires the shared Postgres check, streaming and installed evidence for the same models", () => {
    const source = durable();
    const report = buildEvidence("durable", source, installed, now);
    expect(report.providers.flatMap(p => p.results)).toHaveLength(6);
    expect(() => verifyCertification(report, "text", now)).toThrow(/Missing/);
    expect(() => buildEvidence("durable", source, installed.replace("3.7", "3.6"), now)).toThrow(/installed/);
    expect(() => buildEvidence("durable", source, installed.replace("sha256:", "invalid:"), now)).toThrow(/digest/);
    source.report.testResults[0]!.assertionResults.pop();
    expect(() => buildEvidence("durable", source, installed, now)).toThrow(/Postgres/);
    const skipped = durable();
    skipped.report.testResults[0]!.assertionResults[1]!.status = "skipped";
    expect(() => buildEvidence("durable", skipped, installed, now)).toThrow(/streams/);
  });

  it("isolates secrets in manual certification on main, away from PRs and npm publishing", () => {
    const workflow = readFileSync(".github/workflows/provider-certification.yml", "utf8");
    expect(workflow).toContain("workflow_dispatch:");
    expect(workflow).toContain("github.ref == 'refs/heads/main' && inputs.quota_reviewed");
    expect(workflow).toContain("environment: provider-certification");
    expect(workflow).toContain("provider:certify verify");
    for (const name of ["GEMINI", "DEEPSEEK", "QWEN"]) {
      expect(workflow).toContain(`${name}_API_KEY: \${{ secrets.${name}_API_KEY }}`);
    }
    expect(workflow).toContain("OPENAI_API_KEY: ${{ inputs.scope == 'text' && secrets.OPENAI_API_KEY || '' }}");
    expect(workflow).not.toMatch(/secrets\.(?:ANTHROPIC|AZURE_OPENAI)_/);
    expect(workflow).not.toMatch(/pull_request|push:|id-token|environment: npm/);
    expect(readFileSync(".github/workflows/ci.yml", "utf8")).not.toContain("provider:certify run");
  });
});
