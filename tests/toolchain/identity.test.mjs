import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const readManifest = (...parts) =>
  JSON.parse(readFileSync(join(root, ...parts, 'package.json'), 'utf8'));
const rootManifest = readManifest();
const packages = ['eslint-config', 'prettier-config', 'tsconfig'].map((name) => ({
  name,
  manifest: readManifest('packages', name),
}));
// This tightens the accepted E02/E03 identity invariant to 22 root devDependencies,
// including the explicit vite peer required by Vitest with autoInstallPeers: false.
// The owner-approved E05 04-04 addition is semver@7.8.6, pinned exactly for the
// release-planner version-ordering logic.
// Requires independent /cr review (reviewer ≠ implementer).
const expectedDevDependencies = {
  '@changesets/cli': '3.2.0',
  '@netspan/eslint-config': 'workspace:*',
  '@netspan/prettier-config': 'workspace:*',
  '@netspan/tsconfig': 'workspace:*',
  '@types/node': '26.6.12',
  '@vitest/coverage-v8': '5.1.2',
  'astro-eslint-parser': '3.2.0',
  eslint: '10.17.0',
  'eslint-config-prettier': '10.2.0',
  'eslint-plugin-astro': '3.2.3',
  'eslint-plugin-jsx-a11y-x': '0.2.1',
  prettier: '3.10.3',
  'prettier-plugin-astro': '1.1.2',
  'prettier-plugin-tailwindcss': '0.8.1',
  publint: '0.3.25',
  semver: '7.8.6',
  'spdx-expression-parse': '4.0.0',
  typescript: '6.0.3',
  'typescript-eslint': '8.77.0',
  vite: '8.4.6',
  vitest: '5.1.2',
  yaml: '2.9.0',
};

function expectExactDevDependencyKeys(devDependencies) {
  expect(Object.keys(devDependencies).sort()).toEqual(Object.keys(expectedDevDependencies).sort());
}

const readWorkspace = () => parse(readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8'));

// Any new top-level workspace setting is a policy change that needs its own approval.
const approvedWorkspaceKeys = [
  'packages',
  'engineStrict',
  'minimumReleaseAge',
  'trustPolicy',
  'strictPeerDependencies',
  'autoInstallPeers',
  'hoist',
  'strictDepBuilds',
  'allowBuilds',
  'ignoredOptionalDependencies',
  'overrides',
];

// The only approved policy exceptions are the owner-approved 03-02 dev-closure remediations of
// 2026-12-30: the scoped svgo css-select override and the sharp exclusion
// (.planning/evidence/E04-03-02-preinstall-decision-packet.md).
// This change to an accepted E02 identity invariant requires independent /cr review.
function expectApprovedWorkspacePolicy(workspace) {
  for (const field of ['packageExtensions', 'patchedDependencies', 'peerDependencyRules']) {
    expect(workspace).not.toHaveProperty(field);
  }
  expect(Object.keys(workspace).sort()).toEqual([...approvedWorkspaceKeys].sort());
  expect(workspace.overrides).toStrictEqual({ 'svgo@4.1.0>css-select': '7.0.0' });
  expect(workspace.ignoredOptionalDependencies).toStrictEqual(['sharp']);
  expect(workspace.autoInstallPeers).toBe(false);
  expect(workspace.strictPeerDependencies).toBe(true);
}

describe('workspace identity', () => {
  it('preserves package names, repository identity, and publication gates', () => {
    for (const manifest of [rootManifest, ...packages.map(({ manifest }) => manifest)]) {
      expect(manifest.repository.url).toBe('git+https://github.com/netspan-ltd/engineering.git');
      expect(manifest.private).toBe(true);
    }
    for (const { name, manifest } of packages) {
      expect(manifest.name).toBe(`@netspan/${name}`);
      expect(manifest.repository.directory).toBe(`packages/${name}`);
      expect(manifest.publishConfig.access).toBe('public');
      expect(manifest.private).toBe(true);
      if (name === 'eslint-config') {
        // This change to an accepted E02 identity invariant requires independent /cr review.
        expect(manifest.dependencies).toStrictEqual({
          'typescript-eslint': '8.77.0',
          globals: '17.15.1',
          'eslint-plugin-simple-import-sort': '14.0.0',
        });
        expect(manifest.peerDependencies).toStrictEqual({
          eslint: '^10.17.0',
          typescript: '>=5.9.3 <6.1.0',
          astro: '^7',
          'eslint-plugin-astro': '~3.2.3',
          'astro-eslint-parser': '~3.2.0',
          'eslint-plugin-jsx-a11y-x': '~0.2.1',
        });
        expect(manifest.peerDependenciesMeta).toStrictEqual({
          astro: { optional: true },
          'eslint-plugin-astro': { optional: true },
          'astro-eslint-parser': { optional: true },
          'eslint-plugin-jsx-a11y-x': { optional: true },
        });
        expect(manifest).not.toHaveProperty('devDependencies');
        expect(manifest).not.toHaveProperty('optionalDependencies');
        continue;
      }
      if (name === 'prettier-config') {
        // This change to an accepted E02 identity invariant requires independent /cr review.
        expect(manifest.peerDependencies).toStrictEqual({
          prettier: '~3.10.3',
          'prettier-plugin-astro': '~1.1.2',
        });
        expect(manifest.peerDependenciesMeta).toStrictEqual({
          'prettier-plugin-astro': { optional: true },
        });
        expect(manifest).not.toHaveProperty('dependencies');
        expect(manifest).not.toHaveProperty('devDependencies');
        expect(manifest).not.toHaveProperty('optionalDependencies');
        continue;
      }
      for (const field of [
        'dependencies',
        'devDependencies',
        'optionalDependencies',
        'peerDependencies',
        'peerDependenciesMeta',
      ]) {
        expect(manifest).not.toHaveProperty(field);
      }
    }
  });

  it('preserves the exact root dependency policy', () => {
    expect(rootManifest).not.toHaveProperty('overrides');
    expect(rootManifest).not.toHaveProperty('resolutions');
    expect(rootManifest.pnpm ?? {}).not.toHaveProperty('overrides');
    expect(rootManifest).not.toHaveProperty('peerDependencyRules');
    expect(rootManifest.pnpm ?? {}).not.toHaveProperty('peerDependencyRules');
    expect(rootManifest).not.toHaveProperty('dependencies');
    expect(rootManifest).not.toHaveProperty('optionalDependencies');
    expect(rootManifest).not.toHaveProperty('peerDependencies');
    expectExactDevDependencyKeys(rootManifest.devDependencies);
    for (const [name, version] of Object.entries(expectedDevDependencies)) {
      expect(rootManifest.devDependencies[name]).toBe(version);
      if (version !== 'workspace:*') {
        expect(rootManifest.devDependencies[name]).not.toMatch(/[\^~]/);
      }
    }
  });

  it.each([
    ['unexpected-tool', '1.0.0'],
    ['@netspan/whatever', 'workspace:*'],
  ])('rejects an unexpected root devDependency %s', (name, version) => {
    const devDependencies = { ...expectedDevDependencies, [name]: version };
    expect(Object.keys(devDependencies)).toHaveLength(23);
    expect(() => expectExactDevDependencyKeys(devDependencies)).toThrow();
  });

  it('preserves workspace configuration and package directories', () => {
    expectApprovedWorkspacePolicy(readWorkspace());
    const directories = readdirSync(join(root, 'packages'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    expect(directories).toEqual(['eslint-config', 'prettier-config', 'tsconfig']);
  });

  it.each([
    [
      'an additional override',
      (workspace) => {
        workspace.overrides.lodash = '1.0.0';
      },
    ],
    [
      'a substituted override selector',
      (workspace) => {
        workspace.overrides = { 'svgo@4.1.0>css-what': '7.0.0' };
      },
    ],
    [
      'a changed override version',
      (workspace) => {
        workspace.overrides['svgo@4.1.0>css-select'] = '7.0.1';
      },
    ],
    [
      'an unauthorized dependency exclusion',
      (workspace) => {
        workspace.ignoredOptionalDependencies = ['sharp', 'esbuild'];
      },
    ],
    [
      'an unknown top-level key',
      (workspace) => {
        workspace.somethingNew = true;
      },
    ],
  ])('rejects %s in the workspace policy', (_name, mutate) => {
    const workspace = readWorkspace();
    expect(() => expectApprovedWorkspacePolicy(workspace)).not.toThrow();
    mutate(workspace);
    expect(() => expectApprovedWorkspacePolicy(workspace)).toThrow();
  });

  it('enforces strict peer dependencies with peer auto-installation disabled', () => {
    const workspace = readWorkspace();
    expect(workspace).toMatchObject({ strictPeerDependencies: true, autoInstallPeers: false });
  });
});
