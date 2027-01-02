import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { integrationProviderStatuses } from "../../packages/core/tests/integration-registry.js";
import { contractCapabilities, contractChecks, contractRouteNames, contractRoutes, contractSuiteTitle } from "./adapter-contract/manifest.js";
import {
  bindEvidenceToAdapterVersions,
  createProviderConformanceReport,
  packageVersion,
  parseProviderConformanceCliOptions,
  runProviderConformanceCli
} from "./provider-smoke-report.js";

const now = new Date("2026-08-27T12:00:00.000Z");
const offlineReport = (providers: string[], status: (check: string) => string = () => "passed") => ({
  success: true,
  testResults: [{ assertionResults: providers.flatMap(provider => contractCapabilities.flatMap(capability =>
    contractChecks[capability].map(title => ({ title, ancestorTitles: [contractSuiteTitle(provider, capability)], status: status(title) })))) }]
});
const offlineRows = (report: ReturnType<typeof createProviderConformanceReport>, provider: string) =>
  report.providers.find(entry => entry.provider === provider)!.results.filter(result => result.evidence === "offline");

describe("provider smoke registry", () => {
  it("accounts for every live provider route, including Meta and opt-in Ollama", () => {
    const providerNames = integrationProviderStatuses.map((provider) => provider.name);
    expect(providerNames).toEqual([
      "openai",
      "xai",
      "meta",
      "azure-openai",
      "anthropic",
      "gemini",
      "openrouter",
      "deepseek",
      "minimax",
      "zai",
      "qwen",
      "kimi",
      "bedrock-converse",
      "bedrock-openai",
      "ollama",
      "vertex"
    ]);
    expect(new Set(providerNames).size).toBe(providerNames.length);
  });

  it("describes Meta credentials and Ollama opt-in requirements", () => {
    expect(integrationProviderStatuses.find((provider) => provider.name === "meta"))
      .toMatchObject({ credentialRequirements: ["MODEL_API_KEY"] });
    expect(integrationProviderStatuses.find((provider) => provider.name === "ollama"))
      .toMatchObject({
        credentialRequirements: ["OLLAMA_INTEGRATION=1 (a reachable Ollama service is also required)"],
        embeddingModelId: "embeddinggemma"
      });
  });

  it("creates versioned declared and offline evidence without confusing skips with passes", () => {
    const report = createProviderConformanceReport({
      now,
      offlineReport: offlineReport(["anthropic"])
    });
    expect(report.schemaVersion).toBe(1);
    expect(report.source.gitSha).toMatch(/^(?:[a-f0-9]{40}|unknown)$/);
    expect(report.providers).toHaveLength(integrationProviderStatuses.length);
    expect(report.providers[0]!.results).toEqual(expect.arrayContaining([
      expect.objectContaining({ evidence: "declared", status: "implemented" }),
      expect.objectContaining({ evidence: "offline", status: "offline_passed" })
    ]));
    expect(report.providers.flatMap((provider) => provider.results)
      .some((result) => result.status === "live_passed")).toBe(false);
  });

  it("records offline evidence only for the capabilities the suite exercised", () => {
    const report = createProviderConformanceReport({ now, offlineReport: offlineReport(["openai"]) });
    const rows = offlineRows(report, "openai");
    expect(rows.map(row => row.capability).sort()).toEqual([...contractCapabilities].sort());
    for (const row of rows) {
      expect(row).toMatchObject({
        status: "offline_passed", modelId: contractRoutes.openai.modelId, endpoint: contractRoutes.openai.endpoint,
        artifact: { packageName: "@zhivex-ai/openai", packageVersion: packageVersion("@zhivex-ai/openai") }
      });
    }
    expect(offlineRows(report, "gemini")).toEqual([]);
  });

  it("fails a capability when one of its checks failed or did not run", () => {
    const report = createProviderConformanceReport({ now, offlineReport: offlineReport(["openai"], check =>
      check === "cancels an open stream" ? "failed" : check === "maps a stream error" ? "skipped" : "passed") });
    const failed = offlineRows(report, "openai").filter(row => row.status === "failed");
    expect(failed.map(row => row.capability).sort()).toEqual(["abort", "errors"]);
    expect(failed.every(row => row.required && row.error?.code === "offline_contract_failure")).toBe(true);
  });

  it("runs the suite for the legacy --offline-passed flag", () => {
    expect(parseProviderConformanceCliOptions(["--offline-passed"]).runOffline).toBe(true);
    expect(parseProviderConformanceCliOptions(["--run-offline"]).runOffline).toBe(true);
  });

  it("fails the CLI when the suite fails or omits routes", () => {
    const directory = mkdtempSync(join(tmpdir(), "zhivex-provider-report-test-"));
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const args = ["--run-offline", `--markdown=${join(directory, "out.md")}`];
    const complete = offlineReport(contractRouteNames);
    try {
      expect(runProviderConformanceCli(args, () => ({ report: complete, processStatus: 0 }))).toBe(0);
      expect(runProviderConformanceCli(args, () => ({ report: complete, processStatus: 1 }))).toBe(1);
      const partial = offlineReport(contractRouteNames, check => check === "maps a stream error" ? "skipped" : "passed");
      expect(runProviderConformanceCli(args, () => ({ report: partial, processStatus: 0 }))).toBe(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("did not pass every check"));
      expect(runProviderConformanceCli(args, () => ({ report: offlineReport(["openai"]), processStatus: 0 }))).toBe(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("did not report every route"));
    } finally {
      error.mockRestore();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("marks evidence from another adapter version as stale", () => {
    const report = createProviderConformanceReport({ now, offlineReport: offlineReport(["openai"]) });
    expect(bindEvidenceToAdapterVersions(report)).toEqual(report);
    const rebound = bindEvidenceToAdapterVersions(report, () => "99.0.0");
    expect(offlineRows(rebound, "openai")[0]).toMatchObject({
      status: "stale", observedStatus: "offline_passed",
      metadata: { staleReason: "adapter_version_mismatch", currentPackageVersion: "99.0.0" }
    });

    const saved = createProviderConformanceReport({ offlineReport: offlineReport(["openai"]) });
    for (const row of offlineRows(saved, "openai")) row.artifact.packageVersion = "0.0.0";
    const directory = mkdtempSync(join(tmpdir(), "zhivex-provider-report-test-"));
    try {
      writeFileSync(join(directory, "saved.json"), JSON.stringify(saved));
      const args = [`--merge=${join(directory, "saved.json")}`, `--json=${join(directory, "out.json")}`, `--markdown=${join(directory, "out.md")}`];
      expect(runProviderConformanceCli(args)).toBe(0);
      const merged = JSON.parse(readFileSync(join(directory, "out.json"), "utf8"));
      expect(offlineRows(merged, "openai").every(row => row.status === "stale")).toBe(true);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("parses explicit requirements and fails closed when required evidence is absent", () => {
    expect(parseProviderConformanceCliOptions([
      "--required=openai:generateText:live:checkout",
      "--gate=required"
    ])).toMatchObject({
      gate: "required",
      requirements: [{
        provider: "openai",
        capability: "generateText",
        evidence: "live",
        artifactKind: "checkout"
      }]
    });

    const directory = mkdtempSync(join(tmpdir(), "zhivex-provider-report-test-"));
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(runProviderConformanceCli([
        "--required=openai:generateText:live:checkout",
        "--gate=required",
        `--markdown=${join(directory, "report.md")}`
      ])).toBe(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("Missing required live evidence"));
    } finally {
      log.mockRestore();
      error.mockRestore();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
