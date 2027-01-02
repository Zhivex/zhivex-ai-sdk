import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const sourceRoot = fileURLToPath(new URL("../src/", import.meta.url));

/** Follows static runtime imports; type-only imports are erased. */
const runtimeGraph = (entry: string) => {
  const files = new Set<string>();
  const builtins = new Set<string>();
  const visit = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/^(?:import|export)\s+(type\s+)?(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']/gm)) {
      if (match[1]) continue;
      const specifier = match[2]!;
      if (specifier.startsWith(".")) {
        const target = path.resolve(path.dirname(file), specifier.replace(/\.js$/, ".ts"));
        if (existsSync(target)) visit(target);
      } else builtins.add(`${path.relative(sourceRoot, file)} -> ${specifier}`);
    }
  };
  visit(path.join(sourceRoot, entry));
  return { files: [...files].map((file) => path.relative(sourceRoot, file)), builtins: [...builtins] };
};

it("loads the runner from core/a2a without filesystem backends", () => {
  const graph = runtimeGraph("a2a.ts");
  expect(graph.files).toContain("runner-runtime.ts");
  expect(graph.files).not.toContain("runner.ts");
  expect(graph.builtins.filter((edge) => /-> (node:)?fs(\/promises)?$/.test(edge))).toEqual([]);
  expect(runtimeGraph("runner.ts").builtins.some((edge) => /-> (node:)?fs/.test(edge))).toBe(true);
});
