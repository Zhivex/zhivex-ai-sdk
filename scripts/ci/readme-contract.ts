import { getApiStability } from "../../packages/core/src/api-stability.js";
import { createProductionSafetyPolicy } from "../../packages/core/src/safety-policy.js";
import { maintenanceProviders } from "./provider-registry.js";

export function checkReadmeContract(readme: string, matrix: string): string[] {
  const errors: string[] = [];
  const governance = readme.split("### 2. Governance")[1]?.split("## Why Zhivex")[0] ?? "";
  if (!governance.includes("The production policy is opt-in.") ||
      !/applySafetyPolicyToAgent\(\s*createAgent\([\s\S]*?,\s*createProductionSafetyPolicy\(\)\s*\)/.test(governance) ||
      /governed by default|approvals here are \(beta\)/i.test(readme)) {
    errors.push("Describe explicit production policy activation and label approvals by API.");
  }
  const limits = createProductionSafetyPolicy().budget!.limits;
  const budget = `${limits.maxSteps} steps, ${limits.maxToolCalls} tool calls, ${limits.maxToolErrors} tool error, and ${limits.maxTotalTokens!.toLocaleString("en-US")} total tokens`;
  if (!governance.includes(budget)) errors.push(`Expected production budget of ${budget}.`);

  for (const symbol of ["createAgentApprovalQueue", "createAgentAuditRecord", "createEgressPolicy"]) {
    const level = getApiStability(symbol)?.stability;
    if (!level || !readme.includes("`" + symbol + "` (" + level + ")")) {
      errors.push(`Expected ${symbol} (${level}) from the Core stability manifest.`);
    }
  }

  const count = readme.match(/across (\d+) provider adapters/)?.[1];
  if (Number(count) !== maintenanceProviders.length) {
    errors.push(`Expected ${maintenanceProviders.length} provider adapters from the maintenance registry.`);
  }
  // The parity suite checks this matrix against runtime metadata. A provider
  // can appear in multiple tiers when its transports have different features.
  const rows = matrix.split("<!-- provider-matrix:start -->")[1]?.split("<!-- provider-matrix:end -->")[0] ?? "";
  const entries = rows.split("\n").map(line => line.split("|").map(cell => cell.trim()));
  const tiers = readme.split("\n").filter(line => line.startsWith("| Tier "));
  for (const { id } of maintenanceProviders) {
    const entry = entries.find(cells => cells[1]?.toLowerCase().replaceAll(".", "").replaceAll(" ", "-") === id);
    const required = entry?.at(-3)?.match(/Tier [ABC]/g);
    if (!entry || !required) {
      errors.push(`Missing compatibility tier for ${id}.`);
      continue;
    }
    for (const tier of required) {
      const row = tiers.find(line => line.startsWith("| " + tier + " |")) ?? "";
      const surfaces = id === "openai" ? row.replaceAll("Azure OpenAI", "") : row;
      if (!surfaces.includes(entry[1]!)) errors.push(`Expected ${entry[1]} in ${tier}.`);
    }
  }
  return errors;
}
