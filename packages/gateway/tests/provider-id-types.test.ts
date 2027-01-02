import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, "../../..");

it("keeps provider IDs closed by default and opens them only on request", async () => {
  const tsc = path.join(repoRoot, "node_modules", ".bin", "tsc");
  const project = path.join(import.meta.dirname, "fixtures/provider-id-types/tsconfig.json");
  await expect(execFileAsync(tsc, ["--project", project, "--pretty", "false"], { cwd: repoRoot })).resolves.toMatchObject({
    stdout: "",
    stderr: ""
  });
}, 30_000);
