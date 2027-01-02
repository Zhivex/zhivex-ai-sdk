import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "@typescript/typescript6";

/** `@zhivex-ai/core/node` re-exports the same aggregate as the root. */
const aggregateSpecifiers = new Set(["@zhivex-ai/core", "@zhivex-ai/core/node"]);

/**
 * Reviewed exceptions, keyed by repository-relative path. A trailing slash
 * exempts a whole directory.
 */
export const coreRootImportExceptions: Readonly<Record<string, string>> = {
  "packages/sdk/src/index.ts": "The SDK root is the application facade over the Core root.",
  "packages/sdk/src/cli.ts": "The SDK CLI is a server-only command that spans many Core domains.",
  "packages/sandbox-docker/": "Server-only package; `isPrivateNetworkHostname` is exported only from the Core root."
};

const isExempt = (relativePath: string) =>
  Object.keys(coreRootImportExceptions).some((entry) =>
    entry.endsWith("/") ? relativePath.startsWith(entry) : relativePath === entry
  );

/** Line numbers of runtime imports and re-exports of the Core aggregate. Type-only edges are erased. */
export function findCoreRootImports(source: string, fileName: string): number[] {
  if (!source.includes("@zhivex-ai/core")) return [];
  const kind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const lines: number[] = [];
  const record = (specifier: ts.Node | undefined) => {
    if (specifier && ts.isStringLiteralLike(specifier) && aggregateSpecifiers.has(specifier.text)) {
      lines.push(file.getLineAndCharacterOfPosition(specifier.getStart(file)).line + 1);
    }
  };

  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      if (clause?.isTypeOnly) continue;
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings) && !clause?.name &&
        bindings.elements.length > 0 && bindings.elements.every((element) => element.isTypeOnly)) continue;
      record(statement.moduleSpecifier);
    } else if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) continue;
      const clause = statement.exportClause;
      if (clause && ts.isNamedExports(clause) &&
        clause.elements.length > 0 && clause.elements.every((element) => element.isTypeOnly)) continue;
      record(statement.moduleSpecifier);
    }
  }

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) record(node.arguments[0]);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return lines.sort((a, b) => a - b);
}

const sourceFiles = async (directory: string): Promise<string[]> => {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(fullPath);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [fullPath] : [];
  }));
  return nested.flat().sort();
};

export async function checkCoreImports(repoRoot: string): Promise<string[]> {
  const errors: string[] = [];
  const packages = (await readdir(path.join(repoRoot, "packages"), { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && entry.name !== "core")
    .map((entry) => entry.name)
    .sort();
  for (const name of packages) {
    const sourceRoot = path.join(repoRoot, "packages", name, "src");
    if (!existsSync(sourceRoot)) continue;
    for (const file of await sourceFiles(sourceRoot)) {
      const relativePath = path.relative(repoRoot, file).split(path.sep).join("/");
      if (isExempt(relativePath)) continue;
      for (const line of findCoreRootImports(await readFile(file, "utf8"), file)) {
        errors.push(`${relativePath}:${line} loads the Core root at runtime. Import from a focused subpath such as @zhivex-ai/core/provider.`);
      }
    }
  }
  return errors;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = await checkCoreImports(path.resolve(import.meta.dirname, "../.."));
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else {
    console.log("Workspace packages load Core through focused subpaths.");
  }
}
