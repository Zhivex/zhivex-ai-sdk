import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

import { checkCoreImports, findCoreRootImports } from "./check-core-imports.js";

const repoRoot = path.resolve(import.meta.dirname, "../..");

it("keeps workspace packages off the Core root at runtime", async () => {
  expect(await checkCoreImports(repoRoot)).toEqual([]);
});

it.each([
  'import { tool } from "@zhivex-ai/core";',
  'import { tool, type ToolSet } from "@zhivex-ai/core";',
  'import * as core from "@zhivex-ai/core";',
  'import "@zhivex-ai/core";',
  'export * from "@zhivex-ai/core";',
  'export { tool } from "@zhivex-ai/core/node";',
  'const load = () => import("@zhivex-ai/core");'
])("detects runtime edge %s", (source) => {
  expect(findCoreRootImports(source, "fixture.ts")).toEqual([1]);
});

it.each([
  'import type { ToolSet } from "@zhivex-ai/core";',
  'import { type ToolSet } from "@zhivex-ai/core";',
  'export type * from "@zhivex-ai/core";',
  'export { type ToolSet } from "@zhivex-ai/core";',
  'type T = import("@zhivex-ai/core").ToolSet;',
  'import { tool } from "@zhivex-ai/core/provider";'
])("allows %s", (source) => {
  expect(findCoreRootImports(source, "fixture.tsx")).toEqual([]);
});

it("reports violations outside reviewed exceptions", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "core-imports-"));
  try {
    for (const file of ["packages/demo/src/nested/a.ts", "packages/sdk/src/index.ts", "packages/sdk/src/other.ts", "packages/sandbox-docker/src/a.ts"]) {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), '\nimport { tool } from "@zhivex-ai/core";\n');
    }
    const errors = await checkCoreImports(root);
    expect(errors.map((error) => error.split(" ")[0])).toEqual(["packages/demo/src/nested/a.ts:2", "packages/sdk/src/other.ts:2"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
