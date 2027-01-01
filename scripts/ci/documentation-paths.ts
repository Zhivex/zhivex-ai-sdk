import path from "node:path";

const ignoredDirectories = new Set([".git", "dist", "node_modules"]);
const generatedRoots = new Set([".cache", ".release", "coverage"]);
const mainSource = "https://github.com/Zhivex/zhivex-ai-sdk/blob/main/";

export const skipDocumentationDirectory = (name: string, atRoot: boolean) =>
  ignoredDirectories.has(name) || (atRoot && generatedRoots.has(name));

const outside = (directory: string, target: string) => {
  const relative = path.relative(directory, target);
  return relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative);
};

// Validate links to main against this checkout, including new guides in a PR.
// A URL pinned to another revision may legitimately refer to different content.
export function documentationTarget(root: string, file: string, destination: string) {
  const onMain = destination.startsWith(mainSource);
  if (!onMain && /^(https?:|mailto:)/.test(destination)) return;
  const [rawPath, anchor] = (onMain ? destination.slice(mainSource.length) : destination).split("#", 2);
  const target = decodeURIComponent(rawPath.split("?")[0]);
  const directory = path.dirname(file);
  const targetPath = target ? path.resolve(onMain ? root : directory, target) : file;
  if (outside(root, targetPath)) throw new Error("documentation target outside the repository");
  const packageReadme = path.basename(file) === "README.md" && path.dirname(directory) === path.join(root, "packages");
  return { targetPath, anchor, outsidePackage: !onMain && packageReadme && outside(directory, targetPath) };
}
