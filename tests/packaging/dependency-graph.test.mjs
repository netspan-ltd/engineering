import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PKGS = [
  { name: '@netspan/eslint-config', dir: 'packages/eslint-config' },
  { name: '@netspan/prettier-config', dir: 'packages/prettier-config' },
  { name: '@netspan/tsconfig', dir: 'packages/tsconfig' },
];
const isDenied = (name) =>
  name.startsWith('@angular/') ||
  name.startsWith('@nestjs/') ||
  name === 'rxjs' ||
  name === 'nx' ||
  name === 'astro' ||
  name.startsWith('astro-') ||
  name.startsWith('@astrojs/');
const deniedNames = (manifest) =>
  [
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
    ...Object.keys(manifest.optionalDependencies ?? {}),
  ].filter(isDenied);
const readManifest = (path) => JSON.parse(readFileSync(path, 'utf8'));
const require = createRequire(import.meta.url);

describe('dependency and entry-point isolation', () => {
  for (const pkg of PKGS) {
    it(`${pkg.name} declares no out-of-scope dependencies`, () => {
      const manifest = readManifest(join(root, pkg.dir, 'package.json'));
      expect(deniedNames(manifest)).toEqual([]);
    });

    it(`${pkg.name} loads its main entry without an optional framework peer`, async () => {
      const manifest = readManifest(join(root, pkg.dir, 'package.json'));
      const target = resolve(root, pkg.dir, manifest.exports['.']);
      if (target.endsWith('.json')) {
        expect(() => JSON.parse(readFileSync(target, 'utf8'))).not.toThrow();
      } else {
        await expect(import(pathToFileURL(target).href)).resolves.toBeDefined();
      }
      expect(() => require.resolve('astro')).toThrow();
      // The full external-tarball consumer matrix is deferred to E05.
    });
  }

  it('detects denylisted frameworks in the negative fixture across dep fields', () => {
    const fixtureManifest = readManifest(
      join(root, 'tests/packaging/fixtures/angular-leak/package.json'),
    );
    // same walk as the real packages — proves non-vacuity across dependencies AND optionalDependencies
    expect(deniedNames(fixtureManifest)).toContain('@angular/core'); // dependencies
    expect(deniedNames(fixtureManifest)).toContain('rxjs'); // optionalDependencies
    expect(deniedNames(fixtureManifest).length).toBeGreaterThan(1);
  });
});
