import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PKGS = [
  { name: '@netspan/eslint-config', dir: 'packages/eslint-config' },
  { name: '@netspan/prettier-config', dir: 'packages/prettier-config' },
  { name: '@netspan/tsconfig', dir: 'packages/tsconfig' },
];
const isAlwaysDenied = (name) =>
  name.startsWith('@angular/') || name.startsWith('@nestjs/') || name === 'rxjs' || name === 'nx';
const isAstroDependency = (name) =>
  name === 'astro' ||
  name.startsWith('astro-') ||
  name.startsWith('@astrojs/') ||
  ['eslint-plugin-astro', 'eslint-plugin-jsx-a11y-x', 'prettier-plugin-astro'].includes(name);
const dependencyFields = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
];
const deniedNames = (manifest) =>
  dependencyFields.flatMap((field) =>
    Object.keys(manifest[field] ?? {}).filter((name) => {
      if (isAlwaysDenied(name)) return true;
      const isAllowedOptionalPeer =
        field === 'peerDependencies' &&
        ['@netspan/eslint-config', '@netspan/prettier-config'].includes(manifest.name) &&
        manifest.peerDependenciesMeta?.[name]?.optional === true;
      return isAstroDependency(name) && !isAllowedOptionalPeer;
    }),
  );
const readManifest = (path) => JSON.parse(readFileSync(path, 'utf8'));
const require = createRequire(import.meta.url);

function localImportGraph(entry) {
  const reachable = new Set();
  const astroImports = [];
  const pending = [entry];
  while (pending.length > 0) {
    const path = pending.pop();
    if (reachable.has(path)) continue;
    reachable.add(path);
    if (path.endsWith('.json')) continue;
    const { importedFiles } = ts.preProcessFile(readFileSync(path, 'utf8'), true, true);
    const fromFile = createRequire(path);
    for (const { fileName } of importedFiles) {
      if (isAstroDependency(fileName) || isAstroDependency(fileName.split('/')[0])) {
        astroImports.push({ path, specifier: fileName });
      }
      if (fileName.startsWith('.') || fileName.startsWith('@netspan/')) {
        pending.push(fromFile.resolve(fileName));
      }
    }
  }
  return { reachable, astroImports };
}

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
      // This static guard complements the authoritative effective proof in
      // tests/astro/profile-resolution.test.mjs.
    });

    if (pkg.name !== '@netspan/tsconfig') {
      it(`${pkg.name} exposes its Astro import graph only through ./astro`, () => {
        const manifest = readManifest(join(root, pkg.dir, 'package.json'));
        expect(manifest.exports['./astro']).toBe('./astro.js');
        const astroEntry = resolve(root, pkg.dir, 'astro.js');
        for (const [subpath, target] of Object.entries(manifest.exports)) {
          if (subpath === './astro') continue;
          const { reachable, astroImports } = localImportGraph(resolve(root, pkg.dir, target));
          expect(reachable.has(astroEntry), `${pkg.name} export ${subpath}`).toBe(false);
          expect(astroImports, `${pkg.name} export ${subpath}`).toEqual([]);
        }
      });
    }
  }

  it('detects denylisted frameworks in the negative fixture across dep fields', () => {
    const fixtureManifest = readManifest(
      join(root, 'tests/packaging/fixtures/angular-leak/package.json'),
    );
    expect(deniedNames(fixtureManifest)).toContain('@angular/core'); // dependencies
    expect(deniedNames(fixtureManifest)).toContain('rxjs'); // optionalDependencies
    expect(deniedNames(fixtureManifest).length).toBeGreaterThan(1);
  });

  it('rejects an Astro peer without optional metadata on an otherwise eligible package', () => {
    const fixtureManifest = readManifest(
      join(root, 'tests/packaging/fixtures/angular-leak/package.json'),
    );
    expect(deniedNames({ ...fixtureManifest, name: '@netspan/eslint-config' })).toContain('astro');
  });
});
