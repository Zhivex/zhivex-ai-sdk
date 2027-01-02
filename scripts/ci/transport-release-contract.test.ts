import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { compareVersions } from "../release/check-release-readiness";
import { minimumFromRange, type PackageManifest } from "./minimum-core";

const root = resolve(import.meta.dirname, "../..");
const read = (base: string, name: string): PackageManifest =>
  JSON.parse(readFileSync(join(base, "packages", name, "package.json"), "utf8"));
const packages = readdirSync(join(root, "packages")).filter((name) => existsSync(join(root, "packages", name, "package.json")));

/** Last published version of each host before its protocol transport subpaths. */
const lastWithoutTransport: Record<string, string> = { openai: "0.21.1", gemini: "0.18.1" };

const sources = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) return sources(file);
    return /\.tsx?$/.test(entry.name) ? [readFileSync(file, "utf8")] : [];
  });

const consumers = packages.flatMap((consumer) => {
  const source = sources(join(root, "packages", consumer, "src")).join("\n");
  return Object.keys(lastWithoutTransport)
    .filter((host) => host !== consumer && new RegExp(`["']@zhivex-ai/${host}/(?:transport|profiles)["']`).test(source))
    .map((host) => ({ consumer, host }));
});

const floor = (base: string, consumer: string, host: string) => {
  const range = read(base, consumer).dependencies?.[`@zhivex-ai/${host}`];
  if (!range) throw new Error(`${consumer} imports a ${host} transport without depending on @zhivex-ai/${host}.`);
  return minimumFromRange(range);
};

/** Applies the pending changesets to a copy of the manifests. */
const withNextRelease = (check: (base: string) => void) => {
  const fixture = mkdtempSync(join(tmpdir(), "transport-release-contract-"));
  try {
    copyFileSync(join(root, "package.json"), join(fixture, "package.json"));
    copyFileSync(join(root, "bun.lock"), join(fixture, "bun.lock"));
    mkdirSync(join(fixture, ".changeset"));
    for (const file of readdirSync(join(root, ".changeset"))) {
      if (file === "README.md") continue;
      copyFileSync(join(root, ".changeset", file), join(fixture, ".changeset", file));
    }
    const config = JSON.parse(readFileSync(join(root, ".changeset/config.json"), "utf8"));
    writeFileSync(join(fixture, ".changeset/config.json"), JSON.stringify({ ...config, changelog: false }));
    for (const name of packages) {
      mkdirSync(join(fixture, "packages", name), { recursive: true });
      copyFileSync(join(root, "packages", name, "package.json"), join(fixture, "packages", name, "package.json"));
    }
    execFileSync(process.execPath, [join(root, "node_modules/@changesets/cli/bin.js"), "version"], { cwd: fixture, stdio: "pipe", timeout: 30000 });
    check(fixture);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
};

const edge = ({ consumer, host }: { consumer: string; host: string }) => `${consumer} -> ${host}`;

it("covers every protocol transport host and consumer", () => {
  const hosts = packages.filter((name) => {
    const manifest = JSON.parse(readFileSync(join(root, "packages", name, "package.json"), "utf8"));
    // `@zhivex-ai/react/transport` is a client transport for chat UIs.
    return name !== "react" && (manifest.exports?.["./transport"] || manifest.exports?.["./profiles"]);
  });
  expect(hosts.sort()).toEqual(Object.keys(lastWithoutTransport).sort());
  expect(consumers.map(edge).sort()).toEqual([
    "azure-openai -> openai",
    "vertex -> gemini",
    "vertex -> openai",
    "xai -> openai"
  ]);
});

it("requires a host release that ships the protocol transport subpaths", () => {
  const released = ({ consumer, host }: { consumer: string; host: string }, base = root) =>
    compareVersions(floor(base, consumer, host), lastWithoutTransport[host]!) > 0;
  const pending = consumers.filter((entry) => !released(entry));
  if (!pending.length) return;
  withNextRelease((base) => {
    for (const entry of pending) {
      expect(released(entry, base), `${entry.consumer} must require @zhivex-ai/${entry.host} above ${lastWithoutTransport[entry.host]}`).toBe(true);
    }
  });
}, 40000);
