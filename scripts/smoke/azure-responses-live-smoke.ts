// Explicit invocation only: up to 16 billable requests, or 20 with --harness.
// Prints check results, token usage and error identifiers. Never logs credentials or model text.
import { azureSmokeConfig, runAzureResponsesSmoke } from "./azure-responses-smoke.js";

const unknown = process.argv.slice(2).filter((arg) => arg !== "--harness");
if (unknown.length) throw new Error("Usage: bun run scripts/smoke/azure-responses-live-smoke.ts [--harness]");
const records = await runAzureResponsesSmoke(azureSmokeConfig(process.env), {
  harness: process.argv.includes("--harness"),
  log: (record) => console.log(JSON.stringify(record))
});
const failed = records.filter((record) => !record.ok).length;
console.log(JSON.stringify({ passed: records.length - failed, failed }));
process.exitCode = failed ? 1 : 0;
