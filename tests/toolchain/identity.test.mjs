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
// The exact coverage provider pin extends an accepted E02 invariant. Requires independent /cr review.
const expectedDevDependencies = {
  '@changesets/cli': '3.2.0',
  '@netspan/eslint-config': 'workspace:*',
  '@netspan/prettier-config': 'workspace:*',
  '@netspan/tsconfig': 'workspace:*',
  '@types/node': '26.6.12',
  '@vitest/coverage-v8': '5.1.2',
  eslint: '10.17.0',
  'eslint-config-prettier': '10.2.0',
  prettier: '3.10.3',
  publint: '0.3.25',
  'spdx-expression-parse': '4.0.0',
  typescript: '6.0.3',
  'typescript-eslint': '8.77.0',
  vitest: '5.1.2',
  yaml: '2.9.0',
};

function expectExactDevDependencyKeys(devDependencies) {
  expect(Object.keys(devDependencies).sort()).toEqual(Object.keys(expectedDevDependencies).sort());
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
        });
        expect(manifest).not.toHaveProperty('devDependencies');
        expect(manifest).not.toHaveProperty('optionalDependencies');
        expect(manifest).not.toHaveProperty('peerDependenciesMeta');
        continue;
      }
      if (name === 'prettier-config') {
        // This change to an accepted E02 identity invariant requires independent /cr review.
        expect(manifest.peerDependencies).toStrictEqual({ prettier: '~3.10.3' });
        expect(manifest).not.toHaveProperty('dependencies');
        expect(manifest).not.toHaveProperty('devDependencies');
        expect(manifest).not.toHaveProperty('optionalDependencies');
        expect(manifest).not.toHaveProperty('peerDependenciesMeta');
        continue;
      }
      for (const field of [
        'dependencies',
        'devDependencies',
        'optionalDependencies',
        'peerDependencies',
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
    expect(Object.keys(devDependencies)).toHaveLength(16);
    expect(() => expectExactDevDependencyKeys(devDependencies)).toThrow();
  });

  it('preserves workspace configuration and package directories', () => {
    const workspace = parse(readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8'));
    for (const field of [
      'overrides',
      'packageExtensions',
      'patchedDependencies',
      'peerDependencyRules',
    ]) {
      expect(workspace).not.toHaveProperty(field);
    }
    const directories = readdirSync(join(root, 'packages'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    expect(directories).toEqual(['eslint-config', 'prettier-config', 'tsconfig']);
  });
});
