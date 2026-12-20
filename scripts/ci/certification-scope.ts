import { execFileSync } from "node:child_process";
import {
  evaluateProviderConformanceGate,
  normalizeProviderConformanceReport,
  type ProviderConformanceRequirement
} from "../../packages/core/src/index.js";
import { integrationProviderStatuses } from "../../packages/core/tests/integration-registry.js";
import { maintenanceProviders } from "./provider-registry.js";
import { packageVersion } from "./provider-smoke-report.js";

// Review these independently of environment-driven integration defaults.
// A different model or transport requires a new certification.
const routes = {
  openai: { modelId: "gpt-5.6-luna", endpoint: "openai:responses" },
  anthropic: { modelId: "claude-opus-5", endpoint: "anthropic:messages" },
  gemini: { modelId: "gemini-3.7-flash", endpoint: "gemini:generativelanguage" },
  "azure-openai": { modelId: "gpt-5.4-nano", endpoint: "azure-openai:default-api-version" },
  deepseek: { modelId: "deepseek-v4-flash", endpoint: "deepseek:model-api" },
  qwen: { modelId: "qwen3.7-plus", endpoint: "qwen:international" }
};

export const scopes = {
  text: ["openai", "anthropic", "gemini", "azure-openai"],
  durable: ["gemini", "deepseek", "qwen"]
} as const;
export type Scope = keyof typeof scopes;
export const ttlHours = 168;

export const checkoutSha = () =>
  execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();

export function certificationRequirements(scope: Scope) {
  const checks: Pick<ProviderConformanceRequirement, "capability" | "artifactKind">[] = scope === "text"
    ? [{ capability: "generateText", artifactKind: "checkout" }]
    : [
        { capability: "durable_approval_restart_stream", artifactKind: "checkout" },
        { capability: "durable_approval_restart", artifactKind: "installed" }
      ];
  return scopes[scope].flatMap(provider => {
    const packageName = `@zhivex-ai/${provider}`;
    return checks.map(check => ({
      provider, ...routes[provider], ...check, evidence: "live" as const,
      packageName, packageVersion: packageVersion(packageName)
    }));
  });
}

export function inventory(statuses = integrationProviderStatuses, now = new Date()) {
  const expectedNames = new Set<string>();
  const adapters = maintenanceProviders.map(({ id, packageName }) => {
    const names = id === "bedrock" ? ["bedrock-converse", "bedrock-openai"] : id === "minimax" ? [] : [id];
    const registered = names.map(name => {
      expectedNames.add(name);
      const route = statuses.find(entry => entry.name === name);
      if (!route || route.packageName !== packageName) throw new Error(`Missing or mismatched route: ${name}`);
      return {
        name, modelId: route.textModelId, endpoint: route.endpoint,
        requirements: route.credentialRequirements, missing: route.missingRequirements,
        configuration: route.status
      };
    });
    return {
      id, packageName, version: packageVersion(packageName), routes: registered,
      coverage: registered.length ? "integration_registry" : "offline_only"
    };
  });
  if (statuses.length !== expectedNames.size) throw new Error("Unexpected or duplicate integration routes.");
  const postgres = Boolean(process.env.ZHIVEX_POSTGRES_INTEGRATION_URL);
  const budget = Number(process.env.ZHIVEX_CERTIFICATION_BUDGET_USD);
  const budgetUsd = Number.isFinite(budget) && budget > 0 ? budget : null;
  const quotaReviewed = process.env.ZHIVEX_CERTIFICATION_QUOTA_REVIEWED === "1";
  const blockers = (scope: Scope) => {
    const issues = [];
    if (!budgetUsd) issues.push("Set a positive ZHIVEX_CERTIFICATION_BUDGET_USD after applying provider limits.");
    if (!quotaReviewed) issues.push("Confirm quota and spending limits with ZHIVEX_CERTIFICATION_QUOTA_REVIEWED=1.");
    if (scope === "durable" && !postgres) issues.push("Set ZHIVEX_POSTGRES_INTEGRATION_URL for a disposable database.");
    for (const name of scopes[scope]) {
      const route = statuses.find(entry => entry.name === name)!;
      if (route.status !== "ready") issues.push(`${name}: missing ${route.missingRequirements.join(", ")}`);
      if (route.textModelId !== routes[name].modelId || route.endpoint !== routes[name].endpoint) {
        issues.push(`${name}: configured model or logical endpoint differs from the reviewed route.`);
      }
    }
    return issues;
  };
  return {
    gitSha: checkoutSha(), generatedAt: now.toISOString(),
    dirty: Boolean(execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim()),
    sdkVersion: packageVersion("@zhivex-ai/sdk"), coreVersion: packageVersion("@zhivex-ai/core"),
    agentsVersion: packageVersion("@zhivex-ai/agents"), ttlHours, budgetUsd, quotaReviewed, postgres,
    owner: "release maintainer", reviewBy: new Date(now.getTime() + 7 * 86400000).toISOString(),
    adapters,
    text: { requirements: certificationRequirements("text"), blockers: blockers("text") },
    durable: { requirements: certificationRequirements("durable"), blockers: blockers("durable") }
  };
}

export function verifyCertification(input: unknown, scope: Scope, now = new Date()) {
  const report = normalizeProviderConformanceReport(input, { now });
  const requirements = certificationRequirements(scope);
  const gate = evaluateProviderConformanceGate(report, { requirements, now });
  const errors = gate.issues.map(issue => issue.message);
  if (report.generator !== "scripts/ci/provider-certification.ts") {
    errors.push("Expected a scoped certification report.");
  }
  if (report.source.repository !== "Zhivex/zhivex-ai-sdk" || report.source.gitSha !== checkoutSha()) {
    errors.push("Evidence does not match this repository and checkout SHA.");
  }
  const validWindow = (start: string, end: string) =>
    Date.parse(start) <= now.getTime() && now.getTime() < Date.parse(end) &&
    Date.parse(end) - Date.parse(start) <= ttlHours * 3600000;
  if (!validWindow(report.generatedAt, report.expiresAt)) errors.push("Invalid report validity window.");
  for (const target of requirements) {
    const row = report.providers.find(entry => entry.provider === target.provider)?.results.find(result =>
      result.evidence === target.evidence && result.capability === target.capability && result.artifact.kind === target.artifactKind);
    if (!row) continue; // Missing evidence is already a gate issue.
    if (row.artifact.kind === "installed" && !/^sha256:[0-9a-f]{64}$/.test(row.artifact.integrity ?? "")) {
      errors.push(`${target.provider}: missing installed tarball digest.`);
    }
    if (row.modelId !== target.modelId || row.endpoint !== target.endpoint ||
        row.artifact.packageName !== target.packageName || row.artifact.packageVersion !== target.packageVersion) {
      errors.push(`${target.provider}: model, endpoint or package mismatch.`);
    }
    if (!validWindow(row.observedAt, row.expiresAt) || Date.parse(row.observedAt) > Date.parse(report.generatedAt)) {
      errors.push(`${target.provider}: invalid observation window.`);
    }
  }
  if (errors.length) throw new Error(errors.join("\n"));
  return report;
}
