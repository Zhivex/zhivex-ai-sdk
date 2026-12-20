import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkReadmeContract } from "./readme-contract.js";

const readme = readFileSync("README.md", "utf8");
const matrix = readFileSync("docs/reference/PROVIDERS.md", "utf8");

describe("README contract", () => {
  it("accepts the published claims", () => {
    expect(checkReadmeContract(readme, matrix)).toEqual([]);
  });

  it.each([
    ["createAgentApprovalQueue` (stable)", "createAgentApprovalQueue` (beta)"],
    ["Configurable governance", "Governed by default"],
    ["20,000 total tokens", "30,000 total tokens"],
    ["15 provider adapters", "14 provider adapters"],
    ["Tier C | MiniMax,", "Tier C | Kimi,"],
    ["Tier A | OpenAI text", "Tier A | text"]
  ])("detects drift in %s", (actual, wrong) => {
    expect(checkReadmeContract(readme.replace(actual, wrong), matrix)).not.toEqual([]);
  });
});
