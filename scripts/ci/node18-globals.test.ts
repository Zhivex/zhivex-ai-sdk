import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vitest";

// Globals that DOM and @types/node declare but Node.js 18.18 does not define.
const guardedGlobals = new Set(["crypto", "File", "WebSocket"]);

// Browser-only client code that is never expected to run on a Node server.
const browserOnly = new Set(["react/src/realtime-transport.ts"]);

const packagesRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../packages");

const unwrap = (node: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) ||
  ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression(node) ? unwrap(node.expression) : node;

const isGlobalObject = (node: ts.Expression) => {
  const inner = unwrap(node);
  return ts.isIdentifier(inner) && ["globalThis", "global", "self", "window"].includes(inner.text);
};

/** Returns the guarded global that `node` reads, if any. */
const globalRead = (node: ts.Node): string | undefined => {
  if (ts.isPropertyAccessExpression(node)) {
    return guardedGlobals.has(node.name.text) && isGlobalObject(node.expression) ? node.name.text : undefined;
  }
  if (ts.isElementAccessExpression(node)) {
    const key = node.argumentExpression;
    return ts.isStringLiteralLike(key) && guardedGlobals.has(key.text) && isGlobalObject(node.expression) ? key.text : undefined;
  }
  if (!ts.isIdentifier(node) || !guardedGlobals.has(node.text)) return undefined;
  const parent = node.parent;
  if ((ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent) ||
    ts.isPropertyDeclaration(parent) || ts.isEnumMember(parent) || ts.isBindingElement(parent)) && parent.name === node) return undefined;
  if (ts.isBindingElement(parent) && parent.propertyName === node) return undefined;
  if ((ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isFunctionDeclaration(parent) ||
    ts.isClassDeclaration(parent)) && parent.name === node) return undefined;
  return node.text;
};

const declares = (name: ts.BindingName, text: string): boolean =>
  ts.isIdentifier(name) ? name.text === text
    : name.elements.some((element) => ts.isBindingElement(element) && declares(element.name, text));

const isShadowed = (node: ts.Node, text: string): boolean => {
  for (let scope: ts.Node | undefined = node.parent; scope; scope = scope.parent) {
    if (ts.isFunctionLike(scope) && scope.parameters.some((parameter) => declares(parameter.name, text))) return true;
    if (ts.isSourceFile(scope) || ts.isBlock(scope) || ts.isModuleBlock(scope) || ts.isCaseClause(scope) || ts.isDefaultClause(scope)) {
      for (const statement of scope.statements) {
        if (ts.isVariableStatement(statement) && statement.declarationList.declarations.some((d) => declares(d.name, text))) return true;
        if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name?.text === text) return true;
        if (ts.isImportDeclaration(statement) && statement.importClause && !statement.importClause.isTypeOnly) {
          const { name, namedBindings } = statement.importClause;
          if (name?.text === text) return true;
          if (namedBindings && ts.isNamespaceImport(namedBindings) && namedBindings.name.text === text) return true;
          if (namedBindings && ts.isNamedImports(namedBindings) &&
            namedBindings.elements.some((element) => !element.isTypeOnly && element.name.text === text)) return true;
        }
      }
    }
  }
  return false;
};

const contains = (root: ts.Node, predicate: (node: ts.Node) => boolean): boolean =>
  predicate(root) || (ts.forEachChild(root, (child) => contains(child, predicate) || undefined) ?? false);

const isTypePosition = (node: ts.Node) =>
  (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) || ts.isInterfaceDeclaration(node) ||
  ts.isTypeAliasDeclaration(node) || ts.isImportDeclaration(node) || ts.isExportDeclaration(node);

/** A guard is a `typeof` probe or an optional chain on the global. */
const hasGuard = (root: ts.Node, name: string) => contains(root, (node) => {
  if (isTypePosition(node) || globalRead(node) !== name) return false;
  const parent = node.parent;
  if (ts.isTypeOfExpression(parent)) return true;
  if (ts.isPropertyAccessExpression(node) && node.questionDotToken) return true;
  return (ts.isPropertyAccessExpression(parent) || ts.isCallExpression(parent)) &&
    parent.expression === node && parent.questionDotToken !== undefined;
});

const exits = (statement: ts.Statement): boolean =>
  ts.isReturnStatement(statement) || ts.isThrowStatement(statement) || ts.isContinueStatement(statement) ||
  ts.isBreakStatement(statement) || (ts.isBlock(statement) && statement.statements.some(exits));

const isGuarded = (node: ts.Node, name: string): boolean => {
  const parent = node.parent;
  // Reading the global into a local is safe; the local is then checked before use.
  if (!ts.isIdentifier(node) && ts.isVariableDeclaration(parent) && parent.initializer === node) return true;
  let child = node;
  for (let scope: ts.Node = parent; scope && !ts.isSourceFile(scope); child = scope, scope = scope.parent) {
    if (ts.isTypeOfExpression(scope)) return true;
    if (ts.isIfStatement(scope) && child !== scope.expression && hasGuard(scope.expression, name)) return true;
    if (ts.isConditionalExpression(scope) && child !== scope.condition && hasGuard(scope.condition, name)) return true;
    if (ts.isBinaryExpression(scope) && child === scope.right &&
      [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken].includes(scope.operatorToken.kind) &&
      hasGuard(scope.left, name)) return true;
    if (ts.isBlock(scope)) {
      for (const statement of scope.statements) {
        if (statement === child) break;
        if (ts.isIfStatement(statement) && exits(statement.thenStatement) && hasGuard(statement.expression, name)) return true;
      }
    }
  }
  return false;
};

const findUnguardedGlobals = (source: string, fileName: string): string[] => {
  const kind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const hits: string[] = [];
  const visit = (node: ts.Node): void => {
    if (isTypePosition(node)) return;
    const name = globalRead(node);
    if (name && !(ts.isIdentifier(node) && isShadowed(node, name)) && !isGuarded(node, name)) {
      hits.push(`${fileName}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1} ${name}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return hits;
};

const sourceFiles = (directory: string): string[] => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const full = path.join(directory, entry.name);
  if (entry.isDirectory()) return sourceFiles(full);
  return /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [full] : [];
});

describe("Node 18 global compatibility", () => {
  it("detects unguarded reads and accepts guarded or local ones", () => {
    const scan = (source: string) => findUnguardedGlobals(source, "x.ts").map((hit) => hit.split(" ")[1]);
    expect(scan("crypto.getRandomValues(a); new File([], 'a'); new WebSocket(u);")).toEqual(["crypto", "File", "WebSocket"]);
    expect(scan("globalThis.crypto.randomUUID(); x instanceof File; new globalThis['WebSocket'](u);")).toEqual(["crypto", "File", "WebSocket"]);
    expect(scan(`
      import crypto from "node:crypto";
      import type { File as F } from "node:buffer";
      type T = typeof WebSocket | File;
      const o: { File?: File } = { File: undefined };
      crypto.randomUUID(); o.File;
      async function f() { const { default: WebSocket } = await import("ws"); return new WebSocket(u); }
      function g() { if (typeof globalThis.crypto?.randomUUID !== "function") throw new Error(); return globalThis.crypto.randomUUID(); }
      const h = typeof File === "function" ? new File([], "a") : undefined;
      const Ctor = (globalThis as { WebSocket?: unknown }).WebSocket;
    `)).toEqual([]);
  });

  it("keeps unguarded crypto, File, and WebSocket globals out of packages that support Node 18", () => {
    const hits: string[] = [];
    let scanned = 0;
    for (const entry of readdirSync(packagesRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const manifest = JSON.parse(readFileSync(path.join(packagesRoot, entry.name, "package.json"), "utf8"));
      if (!String(manifest.engines?.node ?? "").startsWith(">=18")) continue;
      scanned += 1;
      for (const file of sourceFiles(path.join(packagesRoot, entry.name, "src"))) {
        const relative = path.relative(packagesRoot, file).split(path.sep).join("/");
        if (browserOnly.has(relative)) continue;
        hits.push(...findUnguardedGlobals(readFileSync(file, "utf8"), relative));
      }
    }
    expect(scanned).toBeGreaterThan(15);
    expect(hits).toEqual([]);
  }, 30_000);
});
