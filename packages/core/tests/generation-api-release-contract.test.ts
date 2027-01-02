import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../../..');
// Changesets removes this pending feature file during real release preparation.
it.skipIf(!existsSync(join(root, '.changeset/generation-api.md')))('pending generation API changeset raises consumer Core dependency floors', () => {
  const fixture = mkdtempSync(join(tmpdir(), 'decision-release-contract-'));
  const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
  const before = read(join(root, 'packages/core/package.json')).version;
  try {
    writeFileSync(join(fixture, 'package.json'), readFileSync(join(root, 'package.json')));
    writeFileSync(join(fixture, 'bun.lock'), readFileSync(join(root, 'bun.lock')));
    mkdirSync(join(fixture, '.changeset'));
    // Only changelog rendering is disabled; the repository dependency-update
    // policy and its actual feature changeset drive this isolated simulation.
    writeFileSync(join(fixture, '.changeset/config.json'), JSON.stringify({ ...read(join(root, '.changeset/config.json')), changelog: false }));
    writeFileSync(join(fixture, '.changeset/generation-api.md'), readFileSync(join(root, '.changeset/generation-api.md')));
    for (const name of readdirSync(join(root, 'packages'))) {
      mkdirSync(join(fixture, 'packages', name), { recursive: true });
      writeFileSync(join(fixture, 'packages', name, 'package.json'), readFileSync(join(root, 'packages', name, 'package.json')));
    }
    execFileSync(process.execPath, [join(root, 'node_modules/@changesets/cli/bin.js'), 'version'], { cwd: fixture, stdio: 'pipe', timeout: 30000 });
    const after = read(join(fixture, 'packages/core/package.json')).version;
    const [major, minor] = before.split(".").map(Number);
    expect(after).toBe(`${major}.${minor + 1}.0`);
    for (const name of ['agents', 'gateway']) {
      const dependency = read(join(fixture, 'packages', name, 'package.json')).dependencies['@zhivex-ai/core'];
      expect(dependency).toBe(`^${after}`);
    }
    expect(read(join(fixture, 'packages/sdk/package.json')).dependencies['@zhivex-ai/core']).toBe(`~${after}`);
    expect(read(join(root, 'packages/core/package.json')).version).toBe(before);
  } finally { rmSync(fixture, { recursive: true, force: true }); }
}, 40000);

// After the release, the published floors must include the Core version that ships this API.
it.skipIf(existsSync(join(root, '.changeset/generation-api.md')))('released consumers require a Core with the generation API', () => {
  for (const name of ['agents', 'gateway', 'sdk']) {
    const manifest = JSON.parse(readFileSync(join(root, 'packages', name, 'package.json'), 'utf8'));
    const [major, minor] = String(manifest.dependencies['@zhivex-ai/core']).replace(/^[~^]/, '').split('.').map(Number);
    expect(major > 1 || (major === 1 && minor >= 45), `${name} floor`).toBe(true);
  }
});
