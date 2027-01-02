import { readFileSync } from "node:fs";
import { normalizeProviderConformanceReport } from "../../packages/core/src/index.js";
import { integrationProviderStatuses } from "../../packages/core/tests/integration-registry.js";
import { packageVersion } from "./provider-smoke-report.js";

export interface LiveObservation {
  provider: string;
  capability: string;
  packageName: string;
  packageVersion: string;
  modelId: string;
  endpoint: string;
  observedAt: string;
  expiresAt: string;
  passed: boolean;
  source: string;
}

interface RecordedRun {
  run: string;
  observedAt: string;
  expiresAt: string;
  capabilities: string[];
  adapters: Pick<LiveObservation, "provider" | "packageName" | "packageVersion" | "modelId" | "endpoint">[];
}

export interface EvidenceTarget {
  provider: string;
  packageName: string;
  packageVersion: string;
  modelId: string;
  embeddingModelId?: string;
  endpoint: string;
}

export type EvidenceState = "current" | "stale" | "failed" | "missing";

export interface EvidenceAssessment {
  provider: string;
  capability: string;
  state: EvidenceState;
  reasons: string[];
  currentVersion: string;
  observedVersion?: string;
  observedAt?: string;
  source?: string;
}

export const recordedEvidence = (): LiveObservation[] => {
  const { runs } = JSON.parse(readFileSync(new URL("../fixtures/recorded-live-evidence.json", import.meta.url), "utf8")) as { runs: RecordedRun[] };
  return runs.flatMap(run => run.adapters.flatMap(adapter => run.capabilities.map(capability => ({
    ...adapter, capability, observedAt: run.observedAt, expiresAt: run.expiresAt, passed: true, source: run.run
  }))));
};

export const reportEvidence = (input: unknown): LiveObservation[] => {
  const report = normalizeProviderConformanceReport(input, { applyTtl: false });
  return report.providers.flatMap(({ provider, results }) => results.flatMap(result => {
    const status = result.status === "stale" ? result.observedStatus : result.status;
    if (result.evidence !== "live" || (status !== "live_passed" && status !== "failed")) return [];
    return [{
      provider, capability: result.capability,
      packageName: result.artifact.packageName, packageVersion: result.artifact.packageVersion,
      modelId: result.modelId, endpoint: result.endpoint,
      observedAt: result.observedAt, expiresAt: result.expiresAt,
      passed: status === "live_passed", source: report.reportId
    }];
  }));
};

export const evidenceTargets = (): EvidenceTarget[] => integrationProviderStatuses.map(status => ({
  provider: status.name, packageName: status.packageName, packageVersion: packageVersion(status.packageName),
  modelId: status.textModelId, embeddingModelId: status.embeddingModelId, endpoint: status.endpoint
}));

/** The latest observation per capability decides. Evidence never carries over to another adapter version. */
export const assessLiveEvidence = (
  observations: LiveObservation[],
  targets: EvidenceTarget[],
  now = new Date()
): EvidenceAssessment[] => targets.flatMap((target): EvidenceAssessment[] => {
  const latest = new Map<string, LiveObservation>();
  for (const observation of observations) {
    if (observation.provider !== target.provider) continue;
    const prior = latest.get(observation.capability);
    const delta = prior ? Date.parse(observation.observedAt) - Date.parse(prior.observedAt) : 1;
    if (delta > 0 || (delta === 0 && !observation.passed)) latest.set(observation.capability, observation);
  }
  const base = { provider: target.provider, currentVersion: target.packageVersion };
  if (latest.size === 0) return [{ ...base, capability: "*", state: "missing" as const, reasons: ["no_live_evidence"] }];
  return [...latest.values()].map(observation => {
    const reasons: string[] = [];
    if (observation.packageName !== target.packageName) reasons.push("package_mismatch");
    if (observation.packageVersion !== target.packageVersion) reasons.push("adapter_version_mismatch");
    const modelId = observation.capability === "embeddings" ? target.embeddingModelId ?? target.modelId : target.modelId;
    if (observation.modelId !== modelId) reasons.push("model_mismatch");
    if (observation.endpoint !== target.endpoint) reasons.push("endpoint_mismatch");
    if (!(Date.parse(observation.observedAt) <= now.getTime() && now.getTime() < Date.parse(observation.expiresAt))) reasons.push("expired");
    const state: EvidenceState = !observation.passed ? "failed" : reasons.length ? "stale" : "current";
    return {
      ...base, capability: observation.capability, state, reasons,
      observedVersion: observation.packageVersion, observedAt: observation.observedAt, source: observation.source
    };
  });
});

export const renderLiveEvidence = (rows: EvidenceAssessment[]) => [
  "## Live provider evidence by adapter version",
  "",
  "| Provider | Capability | State | Observed version | Current version | Observed | Reasons |",
  "| --- | --- | --- | --- | --- | --- | --- |",
  ...rows.map(row => `| ${[row.provider, row.capability, row.state, row.observedVersion ?? "-", row.currentVersion,
    row.observedAt ?? "-", row.reasons.join(", ") || "-"].join(" | ")} |`),
  "",
  "Advisory only. Renewing live evidence requires credentials and an approved budget.",
  ""
].join("\n");

if (import.meta.main) {
  const args = process.argv.slice(2);
  const observations = [
    ...recordedEvidence(),
    ...args.filter(arg => arg !== "--json").flatMap(path => reportEvidence(JSON.parse(readFileSync(path, "utf8"))))
  ];
  const rows = assessLiveEvidence(observations, evidenceTargets());
  console.log(args.includes("--json") ? JSON.stringify(rows, null, 2) : renderLiveEvidence(rows));
}
