import path from "node:path";
import { describe, expect, it } from "vitest";
import { documentationTarget, skipDocumentationDirectory } from "./documentation-paths.js";

const root = path.resolve("repo");
const readme = path.join(root, "packages/qwen/README.md");
const guide = path.join(root, "docs/README.md");
const github = "https://github.com/Zhivex/zhivex-ai-sdk/blob";

describe("documentation paths", () => {
  it.each([".cache", ".release", "coverage"])("skips generated %s only at the root", (name) => {
    expect(skipDocumentationDirectory(name, true)).toBe(true);
    expect(skipDocumentationDirectory(name, false)).toBe(false);
  });

  it("still scans guides and pending changesets", () => {
    expect(skipDocumentationDirectory("docs", true)).toBe(false);
    expect(skipDocumentationDirectory(".changeset", true)).toBe(false);
    expect(skipDocumentationDirectory("node_modules", false)).toBe(true);
  });

  it("validates main links locally without remapping other releases or hosts", () => {
    expect(documentationTarget(root, readme, `${github}/main/docs/README.md#guides`)).toEqual({
      targetPath: guide, anchor: "guides", outsidePackage: false
    });
    expect(documentationTarget(root, readme, `${github}/v1/docs/README.md`)).toBeUndefined();
    expect(documentationTarget(root, readme, "https://example.org/help")).toBeUndefined();
  });

  it("rejects paths outside the repository and malformed URL escapes", () => {
    expect(() => documentationTarget(root, readme, `${github}/main/%2E%2E/README.md`)).toThrow(/outside/);
    expect(() => documentationTarget(root, guide, "./%zz")).toThrow(URIError);
  });

  it("requires a public URL only when a package README leaves the package", () => {
    expect(documentationTarget(root, readme, "../../docs/README.md")?.outsidePackage).toBe(true);
    expect(documentationTarget(root, readme, "../core/README.md")?.outsidePackage).toBe(true);
    expect(documentationTarget(root, readme, "#install")?.targetPath).toBe(readme);
    expect(documentationTarget(root, readme, "./screenshot.png")?.outsidePackage).toBe(false);
    expect(documentationTarget(root, guide, "../README.md")?.outsidePackage).toBe(false);
  });
});
