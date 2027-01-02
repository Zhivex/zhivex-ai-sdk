import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const read = (name: string) =>
  readFileSync(path.resolve(import.meta.dirname, "../../packages", name, "src/reasoning-reader.ts"), "utf8");

// Remove these copies once react and ag-ui require a core release that ships the reader.
it.each(["react", "ag-ui"])("keeps the %s reasoning reader identical to core", (name) => {
  const copy = read(name);
  expect(copy.slice(copy.indexOf("\n") + 1)).toBe(read("core"));
});
