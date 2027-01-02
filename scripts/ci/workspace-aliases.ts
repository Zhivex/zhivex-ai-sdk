import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

type ExportTarget = string | { import?: string; node?: string; default?: string };
interface WorkspaceManifest {
  name: string;
  exports?: Record<string, ExportTarget>;
  imports?: Record<string, ExportTarget>;
}

export interface WorkspaceAlias {
  specifier: string;
  /** Repository-relative source path with forward slashes. */
  source: string;
}

const resolveTarget = (target: ExportTarget): string | undefined =>
  typeof target === "string" ? target : target.node ?? target.import ?? target.default;

/** Map an emitted `./dist/*.js` target back to its TypeScript source. Assets have no source alias. */
const sourceFor = (repoRoot: string, directory: string, target: ExportTarget): string | undefined => {
  const emitted = resolveTarget(target);
  const match = emitted?.match(/^\.\/dist\/(.+)\.js$/);
  if (!match) return undefined;
  const base = `packages/${directory}/src/${match[1]}`;
  const source = [`${base}.ts`, `${base}.tsx`].find((candidate) => existsSync(path.join(repoRoot, candidate)));
  if (!source) throw new Error(`No TypeScript source for ${directory}: ${emitted}`);
  return source;
};

const readManifests = (repoRoot: string) =>
  readdirSync(path.join(repoRoot, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(path.join(repoRoot, "packages", entry.name, "package.json")))
    .map((entry) => entry.name)
    .sort()
    .map((directory) => ({
      directory,
      manifest: JSON.parse(readFileSync(path.join(repoRoot, "packages", directory, "package.json"), "utf8")) as WorkspaceManifest
    }));

/** Public package entrypoints derived from every workspace manifest. */
export function workspaceExportAliases(repoRoot: string): WorkspaceAlias[] {
  return readManifests(repoRoot).flatMap(({ directory, manifest }) =>
    Object.entries(manifest.exports ?? {}).flatMap(([subpath, target]) => {
      const source = sourceFor(repoRoot, directory, target);
      if (!source) return [];
      const specifier = subpath === "." ? manifest.name : `${manifest.name}/${subpath.slice(2)}`;
      return [{ specifier, source }];
    })
  );
}

/** Package-private `#imports`, resolved with the Node condition used by the test runner. */
export function workspaceImportAliases(repoRoot: string): WorkspaceAlias[] {
  const aliases = new Map<string, string>();
  for (const { directory, manifest } of readManifests(repoRoot)) {
    for (const [specifier, target] of Object.entries(manifest.imports ?? {})) {
      const source = sourceFor(repoRoot, directory, target);
      if (!source) continue;
      if (aliases.has(specifier)) throw new Error(`Duplicate workspace import alias: ${specifier}`);
      aliases.set(specifier, source);
    }
  }
  return [...aliases].map(([specifier, source]) => ({ specifier, source }));
}

/** Vite treats string aliases as prefixes, so longer specifiers must come first. */
export function vitestWorkspaceAliases(repoRoot: string): Record<string, string> {
  const aliases = [...workspaceExportAliases(repoRoot), ...workspaceImportAliases(repoRoot)]
    .sort((a, b) => b.specifier.length - a.specifier.length || (a.specifier < b.specifier ? -1 : 1));
  return Object.fromEntries(aliases.map(({ specifier, source }) => [specifier, path.resolve(repoRoot, source)]));
}

export function renderTsconfigAliases(repoRoot: string): { actual: string; expected: string } {
  const actual = readFileSync(path.join(repoRoot, "tsconfig.base.json"), "utf8");
  const block = /("paths": \{\n)[\s\S]*?(\n\s*\})/;
  if (!block.test(actual)) throw new Error("tsconfig.base.json has no compilerOptions.paths block.");
  const entries = workspaceExportAliases(repoRoot)
    .map(({ specifier, source }) => `      ${JSON.stringify(specifier)}: [${JSON.stringify(`./${source}`)}]`)
    .join(",\n");
  return { actual, expected: actual.replace(block, (_match, open: string, close: string) => `${open}${entries}${close}`) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repoRoot = path.resolve(import.meta.dirname, "../..");
  const { actual, expected } = renderTsconfigAliases(repoRoot);
  if (actual === expected) {
    console.log("Workspace aliases match package manifests.");
  } else if (process.argv.includes("--check")) {
    console.error("tsconfig.base.json paths are stale. Run bun run aliases:sync.");
    process.exitCode = 1;
  } else {
    writeFileSync(path.join(repoRoot, "tsconfig.base.json"), expected);
    console.log("Updated tsconfig.base.json paths.");
  }
}
