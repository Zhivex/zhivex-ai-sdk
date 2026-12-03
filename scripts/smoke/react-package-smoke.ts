import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
const root = resolve(import.meta.dirname, "../..");
const temporary = await mkdtemp(join(tmpdir(), "zhivex-react-consumer-"));
const packs = join(temporary, "packs");
const consumer = join(temporary, "consumer");
await mkdir(packs); await mkdir(consumer);
const run = async (cmd: string[], cwd: string) => {
  const process = Bun.spawn(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exit] = await Promise.all([new Response(process.stdout).text(), new Response(process.stderr).text(), process.exited]);
  if (exit) throw new Error(`${cmd.slice(0, 3).join(" ")} failed: ${stderr}\n${stdout}`);
  return stdout.trim();
};
const corePack = await run(["bun", "pm", "pack", "--destination", packs, "--quiet", "--ignore-scripts"], join(root, "packages/core"));
const reactPack = await run(["bun", "pm", "pack", "--destination", packs, "--quiet", "--ignore-scripts"], join(root, "packages/react"));
const resolvePack = (value: string) => value.startsWith("/") ? value : join(packs, value);
const coreDependency = `file:${resolvePack(corePack)}`;
const repo = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
await writeFile(join(consumer, "package.json"), JSON.stringify({ name: "react-consumer-smoke", private: true, type: "module", dependencies: {
  "@zhivex-ai/core": coreDependency, "@zhivex-ai/react": `file:${resolvePack(reactPack)}`,
  react: repo.devDependencies.react, "react-dom": repo.devDependencies["react-dom"],
  "@types/react": repo.devDependencies["@types/react"], "@types/react-dom": repo.devDependencies["@types/react-dom"]
}, overrides: {
  // Resolve React's transitive Core dependency from this checkout before publication.
  "@zhivex-ai/core": coreDependency
} }));
await run(["bun", "install", "--ignore-scripts"], consumer);
await writeFile(join(consumer, "smoke.mjs"), `
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
const reactCore = execFileSync(process.execPath, [
  "--input-type=module", "-e", 'console.log(import.meta.resolve("@zhivex-ai/core"))'
], { cwd: dirname(fileURLToPath(import.meta.resolve("@zhivex-ai/react"))), encoding: "utf8" }).trim();
assert.equal(
  realpathSync(fileURLToPath(reactCore)),
  realpathSync(fileURLToPath(import.meta.resolve("@zhivex-ai/core"))),
  "React must resolve the same locally packed Core as the consumer"
);
for (const subpath of ["", "/hooks", "/headless", "/transport", "/components", "/replay", "/realtime", "/realtime-server"]) {
  assert.ok(Object.keys(await import("@zhivex-ai/react" + subpath)).length);
}
for (const peer of ["react-markdown", "remark-gfm", "@tanstack/react-virtual"]) {
  await assert.rejects(import(peer));
}
console.log("Native React entrypoints load without optional UI peers.");
`);
console.log(await run(["node", "smoke.mjs"], consumer));
await writeFile(join(consumer, "compat.tsx"), `
import { ApprovalCard, ReviewCard, type ChatController, type ChatState, type ChatTransport,
  type ChatReconnectRequest, type UseZhivexChatResult } from "@zhivex-ai/react";
import { useExternalChat } from "@zhivex-ai/react/hooks";
declare const request: ChatReconnectRequest;
declare const oldResult: UseZhivexChatResult;
const legacyController: ChatController = oldResult;
const legacy: ChatTransport = { async *send() {}, async cancel() {} };
const delivery: Promise<void> = legacy.cancel!(request);
const stop: () => void = oldResult.stop;
const modern: ChatTransport = { ...legacy, async requestCancellation() { return { status: "confirmed" }; } };
declare const state: ChatState;
const store = { getSnapshot: () => state, getServerSnapshot: () => state, subscribe: () => () => {} };
function View() {
  const { controller } = useExternalChat({ store, selectState: snapshot => snapshot, actions: legacyController });
  const token = Symbol("opaque host token");
  const decide = async (_token: symbol, _approved: boolean) => {};
  return <><ReviewCard reviewId="host:review" heading="Review" onDecision={approved => decide(token, approved)} />
    <ApprovalCard title="Legacy HTML title" approval={{ id: "old", provider: "sdk", name: "Old approval", arguments: "{}", rawData: {} }} /></>;
}
`);
await run([join(root, "node_modules/.bin/tsc"), "--noEmit", "--strict", "--skipLibCheck", "--target", "ES2022",
  "--module", "NodeNext", "--jsx", "react-jsx", "compat.tsx"], consumer);
console.log("Packed legacy transport and controller types remain compatible with external presentation APIs.");
await run(["bun", "add", "--ignore-scripts", "react-markdown@10.1.0", "remark-gfm@4.0.1", "@tanstack/react-virtual@3.14.13"], consumer);
await writeFile(join(consumer, "optional.mjs"), `
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MarkdownContent } from "@zhivex-ai/react/markdown";
import { VirtualizedMessageList } from "@zhivex-ai/react/virtualized";
assert.match(renderToStaticMarkup(createElement(MarkdownContent, { children: "**packed**" })), /<strong>packed<\\/strong>/);
assert.equal(typeof VirtualizedMessageList, "function");
console.log("Packed optional Markdown and virtualized entrypoints load and render.");
`);
console.log(await run(["node", "optional.mjs"], consumer));
console.log(`Packed consumer evidence: ${temporary}`);
