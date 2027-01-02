import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assessLiveEvidence, evidenceTargets, recordedEvidence, renderLiveEvidence, reportEvidence, type LiveObservation } from "./live-evidence.js";
import { createProviderConformanceReport } from "./provider-smoke-report.js";

const now = new Date("2027-01-02T00:00:00Z");
const target = { provider: "openai", packageName: "@zhivex-ai/openai", packageVersion: "1.2.0", modelId: "m", endpoint: "openai:responses" };
const observation: LiveObservation = {
  ...target, capability: "generateText", passed: true, source: "test",
  observedAt: "2027-01-01T00:00:00Z", expiresAt: "2027-01-08T00:00:00Z"
};
const assess = (...observations: LiveObservation[]) => assessLiveEvidence(observations, [target], now)[0]!;

describe("live evidence by adapter version", () => {
  it("accepts fresh evidence for the same adapter version", () => {
    expect(assess(observation)).toMatchObject({ state: "current", reasons: [] });
    expect(assess()).toMatchObject({ state: "missing" });
  });

  it.each([
    [{ packageVersion: "1.1.0" }, "adapter_version_mismatch"],
    [{ packageName: "@zhivex-ai/xai" }, "package_mismatch"],
    [{ modelId: "other" }, "model_mismatch"],
    [{ endpoint: "openai:custom" }, "endpoint_mismatch"],
    [{ expiresAt: "2027-01-02T00:00:00Z" }, "expired"]
  ])("treats %o as stale", (change, reason) => {
    expect(assess({ ...observation, ...change })).toMatchObject({ state: "stale", reasons: [reason] });
  });

  it("lets a later failure replace an earlier pass", () => {
    expect(assess({ ...observation, passed: false, observedAt: "2027-01-01T12:00:00Z" }, observation).state).toBe("failed");
  });

  it("reads live results from conformance reports, including expired ones", () => {
    const report = createProviderConformanceReport({ now: new Date("2026-01-01T00:00:00Z") });
    const row = report.providers[0]!.results[0]!;
    Object.assign(row, { evidence: "live", status: "stale", observedStatus: "live_passed" });
    expect(reportEvidence(report)).toMatchObject([{ provider: report.providers[0]!.provider, passed: true }]);
  });

  it("keeps recorded evidence aligned with the documented runs", () => {
    const docs = ["PROVIDER_SMOKE.md", "AGENT_LIVE_CERTIFICATION.md"]
      .map(file => readFileSync(`docs/maintainers/${file}`, "utf8")).join("\n");
    const targets = evidenceTargets();
    for (const entry of recordedEvidence()) {
      expect(targets.find(item => item.provider === entry.provider)?.packageName).toBe(entry.packageName);
      expect(docs).toContain(entry.source);
      expect(docs).toContain(`| ${entry.packageVersion} | \`${entry.modelId}\` | \`${entry.endpoint}\` |`);
      expect(docs).toContain(entry.observedAt.slice(11, 23));
    }
    expect(renderLiveEvidence(assessLiveEvidence(recordedEvidence(), targets, now))).toContain("Advisory only");
  });
});
