import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import base from '@netspan/eslint-config';
import node from '@netspan/eslint-config/node';
import typescript from '@netspan/eslint-config/typescript';
import { expect, it } from 'vitest';

import { apiSurface, apiSurfaceTree } from '../../scripts/api-surface.mjs';
import { readEffectiveConfig } from '../../scripts/effective-config.mjs';
import {
  controlledPnpm,
  packConsumerArtifacts,
  withConsumerTemp,
} from '../../scripts/lib/consumer-artifacts.mjs';
import { assertNoConfigDrift, classifySemver } from '../../scripts/semver-classify.mjs';
import { createESLint, fixturesDir, lintFixture } from '../eslint/harness.mjs';

const eslintPackage = '@netspan/eslint-config';
const nodeRange = '^22.23.4 || ^24.16.0 || ^26.3.0';
const packageJsonExport = { './package.json': './package.json' };
const recordedSurface = {
  [eslintPackage]: {
    name: eslintPackage,
    exports: {
      '.': './index.js',
      './typescript': './typescript.js',
      './node': './node.js',
      './browser': './browser.js',
      './testing': './testing.js',
      './astro': './astro.js',
      ...packageJsonExport,
    },
    peerDependencies: {
      eslint: '^10.17.0',
      typescript: '>=5.9.3 <6.1.0',
      astro: '^7',
      'eslint-plugin-astro': '~3.2.3',
      'astro-eslint-parser': '~3.2.0',
      'eslint-plugin-jsx-a11y-x': '~0.2.1',
    },
    peerDependenciesMeta: {
      astro: { optional: true },
      'eslint-plugin-astro': { optional: true },
      'astro-eslint-parser': { optional: true },
      'eslint-plugin-jsx-a11y-x': { optional: true },
    },
    dependencies: {
      'typescript-eslint': '8.77.0',
      globals: '17.15.1',
      'eslint-plugin-simple-import-sort': '14.0.0',
    },
    engines: { node: nodeRange },
    files: [
      'index.js',
      'typescript.js',
      'node.js',
      'browser.js',
      'testing.js',
      'astro.js',
      'globals.js',
      'imports.js',
      'architecture.js',
    ],
  },
  '@netspan/prettier-config': {
    name: '@netspan/prettier-config',
    exports: { '.': './index.js', './astro': './astro.js', ...packageJsonExport },
    peerDependencies: { prettier: '~3.10.3', 'prettier-plugin-astro': '~1.1.2' },
    peerDependenciesMeta: { 'prettier-plugin-astro': { optional: true } },
    engines: { node: nodeRange },
    files: ['index.js', 'astro.js'],
  },
  '@netspan/tsconfig': {
    name: '@netspan/tsconfig',
    exports: {
      '.': './base.json',
      './base.json': './base.json',
      './node.json': './node.json',
      './browser.json': './browser.json',
      './astro.json': './astro.json',
      ...packageJsonExport,
    },
    engines: { node: nodeRange },
    files: ['base.json', 'node.json', 'browser.json', 'astro.json'],
  },
};

it('matches the recorded API surface of the three packed packages', () => {
  const live = withConsumerTemp((temp) => {
    const { pnpm } = controlledPnpm(temp, { populate: temp });
    const offlinePnpm = (args, cwd) => pnpm(['--offline', ...args], cwd);
    return apiSurface(packConsumerArtifacts(join(temp, 'packed'), offlinePnpm));
  });

  expect(live).toStrictEqual(recordedSurface);
  for (const { engines } of Object.values(live)) {
    expect(engines.node).toBe(nodeRange);
  }
}, 180_000);

it('checks the v0.1.0 behavioural baseline without rewriting it', () => {
  const file = new URL('./baseline/v0.1.0-baseline.json', import.meta.url);
  const before = readFileSync(file);
  const baseline = JSON.parse(before.toString('utf8'));

  expect(baseline.snapshots).toStrictEqual([
    'eslint-effective.snapshot.json',
    'prettier-effective.snapshot.json',
    'tsconfig-effective.snapshot.json',
    'astro-diagnostics.snapshot.json',
    'node-diagnostics.snapshot.json',
  ]);
  for (const snapshot of baseline.snapshots) {
    const stats = statSync(new URL(snapshot, file), { throwIfNoEntry: false });
    expect(stats?.isFile(), snapshot).toBe(true);
  }

  expect(baseline.apiSurface).toStrictEqual(recordedSurface);
  expect(baseline.verifiedTuples).toStrictEqual({
    development: {
      os: 'Linux',
      node: '26.15.1',
      typescript: '6.0.3',
      eslint: '10.17.0',
      prettier: '3.10.3',
      pnpm: '12.31.0',
    },
    astro: { version: '7.5.4', verifiedIn: 'E04' },
  });
  expect(baseline.compatibilityMatrix).toStrictEqual({
    status: 'pending',
    workflow: '.github/workflows/compatibility.yml',
    targets: 'docs/COMPATIBILITY.md',
  });
  expect(readFileSync(file)).toEqual(before);
});

it('classifies a new export subpath as minor', () => {
  const candidate = structuredClone(recordedSurface);
  const target = { import: './extra.mjs', require: './extra.cjs' };
  candidate[eslintPackage].exports['./extra'] = target;
  candidate[eslintPackage].files.push('extra.mjs', 'extra.cjs');

  expect(classifySemver(apiSurfaceTree(recordedSurface), apiSurfaceTree(candidate))).toEqual({
    level: 'minor',
    changes: [
      {
        path: `apiSurface / ${eslintPackage} / exports / ./extra`,
        before: undefined,
        after: target,
        level: 'minor',
      },
      {
        path: `apiSurface / ${eslintPackage} / files`,
        before: recordedSurface[eslintPackage].files,
        after: candidate[eslintPackage].files,
        level: 'minor',
      },
    ],
  });
});

it('classifies removing an export subpath and its file as major', () => {
  const candidate = structuredClone(recordedSurface);
  const pkg = candidate[eslintPackage];
  delete pkg.exports['./node'];
  pkg.files = pkg.files.filter((file) => file !== 'node.js');

  const report = classifySemver(apiSurfaceTree(recordedSurface), apiSurfaceTree(candidate));
  expect(report.level).toBe('major');
  expect(report.changes).toEqual([
    {
      path: `apiSurface / ${eslintPackage} / exports / ./node`,
      before: './node.js',
      after: undefined,
      level: 'major',
    },
    {
      path: `apiSurface / ${eslintPackage} / files`,
      before: recordedSurface[eslintPackage].files,
      after: pkg.files,
      level: 'major',
    },
  ]);
});

it.each([
  [
    'a removed export',
    (pkg) => {
      delete pkg.exports['./node'];
    },
    'exports / ./node',
  ],
  [
    'a changed export target',
    (pkg) => {
      pkg.exports['./node'] = './node-v2.js';
    },
    'exports / ./node',
  ],
  [
    'a narrowed peer dependency range',
    (pkg) => {
      pkg.peerDependencies.typescript = '>=6.0.3 <6.1.0';
    },
    'peerDependencies / typescript',
  ],
  [
    'a new peer dependency',
    (pkg) => {
      pkg.peerDependencies['@types/node'] = '^26';
    },
    'peerDependencies / @types/node',
  ],
  [
    'a narrowed Node engine range',
    (pkg) => {
      pkg.engines.node = '^24.16.0 || ^26.3.0';
    },
    'engines / node',
  ],
  [
    'a new engine constraint',
    (pkg) => {
      pkg.engines.pnpm = '^12.31.0';
    },
    'engines / pnpm',
  ],
])('classifies %s as major with a migration note', (_name, mutate, path) => {
  const candidate = structuredClone(recordedSurface);
  mutate(candidate[eslintPackage]);

  const report = classifySemver(apiSurfaceTree(recordedSurface), apiSurfaceTree(candidate));
  expect(report.level).toBe('major');
  expect(report.migrationNote).toContain(`apiSurface / ${eslintPackage} / ${path}`);
});

const nodeDiagnosticsFile = new URL('./baseline/node-diagnostics.snapshot.json', import.meta.url);

async function readNodeDiagnostics() {
  const tsFixtureDir = join(fixturesDir, 'ts');
  const js = createESLint([...base, ...node]);
  const ts = createESLint(
    [
      ...typescript,
      ...node,
      { languageOptions: { parserOptions: { tsconfigRootDir: tsFixtureDir } } },
    ],
    { cwd: tsFixtureDir },
  );
  const diagnostics = {};
  for (const [directory, extension, eslint] of [
    ['js/invalid', '.js', js],
    ['ts/invalid', '.ts', ts],
  ]) {
    const files = readdirSync(join(fixturesDir, directory)).filter((file) =>
      file.endsWith(extension),
    );
    for (const file of files) {
      const ruleIds = await lintFixture(eslint, join(fixturesDir, directory, file));
      diagnostics[`${directory}/${file}`] = [...new Set(ruleIds)].sort();
    }
  }
  return diagnostics;
}

it('matches the committed Node and TypeScript lint diagnostics baseline', async () => {
  const { snapshot } = JSON.parse(readFileSync(nodeDiagnosticsFile, 'utf8'));
  const diagnostics = await readNodeDiagnostics();

  expect(Object.values(diagnostics).flat().length).toBeGreaterThan(0);
  expect(diagnostics).toEqual(snapshot);
}, 180_000);

it('classifies a simulated new Node lint error as major and preserves the baseline', async () => {
  const before = readFileSync(nodeDiagnosticsFile);
  const fixture = join(fixturesDir, 'js/valid/config-script.js');
  const rule = 'no-restricted-globals';
  const updatedNode = node.map((block) =>
    block.name === 'netspan/node'
      ? { ...block, rules: { ...block.rules, [rule]: ['error', 'process'] } }
      : block,
  );
  await expect(lintFixture(createESLint([...base, ...node]), fixture)).resolves.toEqual([]);
  await expect(lintFixture(createESLint([...base, ...updatedNode]), fixture)).resolves.toEqual([
    rule,
  ]);

  const baseline = await readEffectiveConfig();
  const candidate = await readEffectiveConfig({ eslintProfiles: { node: updatedNode } });
  const path = `eslint / probes / node/eslint.config.mjs / rules / ${rule}`;
  const report = classifySemver(baseline, candidate);
  expect(report.level).toBe('major');
  expect(report.migrationNote).toContain(path);
  expect(() => assertNoConfigDrift(baseline, candidate)).toThrow(path);
  expect(readFileSync(nodeDiagnosticsFile)).toEqual(before);
}, 180_000);
