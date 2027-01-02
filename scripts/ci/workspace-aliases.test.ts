import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

import { workspaceAliases } from "../../vitest.config";
import { renderTsconfigAliases, vitestWorkspaceAliases, workspaceExportAliases } from "./workspace-aliases.js";

const repoRoot = path.resolve(import.meta.dirname, "../..");

it("keeps tsconfig.base.json paths aligned with package manifests", () => {
  const { actual, expected } = renderTsconfigAliases(repoRoot);
  expect(actual, "Run bun run aliases:sync").toBe(expected);
});

it("resolves every workspace entrypoint against source in Vitest", () => {
  for (const { specifier, source } of workspaceExportAliases(repoRoot)) {
    expect(workspaceAliases[specifier], specifier).toBe(path.resolve(repoRoot, source));
  }
  expect(workspaceAliases["#secure-id"]).toBe(path.resolve(repoRoot, "packages/core/src/secure-id-node.ts"));
  expect(workspaceAliases["#anthropic-client"]).toBe(path.resolve(repoRoot, "packages/anthropic/src/client-node.ts"));
});

it("orders longer prefixes first, maps TSX sources, and skips assets", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "workspace-aliases-"));
  try {
    const directory = path.join(root, "packages/demo");
    await mkdir(path.join(directory, "src"), { recursive: true });
    for (const file of ["index.ts", "view.tsx", "view-extra.ts"]) await writeFile(path.join(directory, "src", file), "");
    await writeFile(path.join(directory, "package.json"), JSON.stringify({
      name: "@zhivex-ai/demo",
      exports: {
        ".": { import: "./dist/index.js" },
        "./view": { import: "./dist/view.js" },
        "./view-extra": { import: "./dist/view-extra.js" },
        "./styles.css": "./styles.css"
      }
    }));
    const aliases = vitestWorkspaceAliases(root);
    expect(Object.keys(aliases)).toEqual(["@zhivex-ai/demo/view-extra", "@zhivex-ai/demo/view", "@zhivex-ai/demo"]);
    expect(aliases["@zhivex-ai/demo/view"]).toBe(path.join(directory, "src/view.tsx"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
