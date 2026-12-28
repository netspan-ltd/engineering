import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

import base from '@netspan/eslint-config';
import prettier from '@netspan/prettier-config';
import ts from 'typescript';
import { beforeAll, expect, it } from 'vitest';

import {
  readCompilerOptions,
  readEffectiveConfig,
  serializeSnapshot,
} from '../../scripts/effective-config.mjs';
import { assertNoConfigDrift } from '../../scripts/semver-classify.mjs';

const snapshotFiles = Object.fromEntries(
  ['eslint', 'prettier', 'tsconfig'].map((tool) => [
    tool,
    new URL(`./baseline/${tool}-effective.snapshot.json`, import.meta.url),
  ]),
);
const readBaseline = () =>
  Object.fromEntries(
    Object.entries(snapshotFiles).map(([tool, file]) => [
      tool,
      JSON.parse(readFileSync(file, 'utf8')).snapshot,
    ]),
  );

let live;
beforeAll(async () => {
  live = await readEffectiveConfig();
});

it('matches the ordered, committed initial baseline', () => {
  const baseline = readBaseline();
  assertNoConfigDrift(baseline, live);
  for (const file of Object.values(snapshotFiles)) {
    const raw = readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    expect(parsed.$comment).toContain('Initial E03');
    expect(raw).toBe(serializeSnapshot(parsed));
  }
});

it.each([
  [
    'compiler option',
    (candidate) => {
      candidate.tsconfig.node.compilerOptions.strict =
        !candidate.tsconfig.node.compilerOptions.strict;
    },
    'node / compilerOptions / strict',
  ],
  [
    'lint rule',
    (candidate) => {
      candidate.eslint.probes['base/source.js'].rules.eqeqeq = [0];
    },
    'base/source.js / rules / eqeqeq',
  ],
  [
    'formatter default',
    (candidate) => {
      candidate.prettier.resolved.printWidth += 1;
    },
    'prettier / resolved / printWidth',
  ],
])('rejects an in-memory change to a %s and preserves the baseline', (_name, mutate, path) => {
  const baseline = readBaseline();
  const candidate = structuredClone(live);
  mutate(candidate);
  const before = Object.values(snapshotFiles).map((file) => readFileSync(file, 'utf8'));

  expect(() => assertNoConfigDrift(baseline, candidate)).toThrow(path);
  expect(Object.values(snapshotFiles).map((file) => readFileSync(file, 'utf8'))).toEqual(before);
});

it('detects Prettier overrides and changes to their selectors and options', async () => {
  const capture = (override) =>
    readEffectiveConfig({ prettierExport: { ...prettier, overrides: [override] } });
  const typescript = await capture({ files: '*.ts', options: { semi: false } });
  expect(() => assertNoConfigDrift(readBaseline(), typescript)).toThrow(
    /drift \(major\)[\s\S]*prettier \/ shipped \/ overrides/,
  );
  for (const override of [
    { files: '*.md', options: { semi: false } },
    { files: '*.ts', options: { semi: true } },
  ]) {
    const candidate = await capture(override);
    expect(() => assertNoConfigDrift(typescript, candidate)).toThrow(
      'prettier / shipped / overrides',
    );
  }
});

it('detects an added Prettier export option outside the resolved script probe', async () => {
  const candidate = await readEffectiveConfig({
    prettierExport: { ...prettier, proseWrap: 'always' },
  });
  expect(candidate.prettier.resolved).toEqual(live.prettier.resolved);
  expect(() => assertNoConfigDrift(readBaseline(), candidate)).toThrow(
    'prettier / shipped / proseWrap',
  );
});

it('detects a newly scoped ESLint block outside the representative paths', async () => {
  const block = {
    name: 'late-scoped-block',
    files: ['generated-inputs/**/*.js'],
  };
  const candidate = await readEffectiveConfig({ eslintProfiles: { base: [...base, block] } });
  expect(candidate.eslint.probes).toEqual(live.eslint.probes);
  expect(() => assertNoConfigDrift(readBaseline(), candidate)).toThrow('eslint / scopes / base');
});

it.each([
  ['settings', { testPlugin: { mode: 'strict' } }],
  ['languageOptions', { globals: { injectedGlobal: 'readonly' }, ecmaVersion: 2020 }],
])('detects %s changes in an ESLint block outside the probes', async (field, value) => {
  const block = { name: 'late-scoped-block', files: ['generated-inputs/**/*.js'] };
  const capture = (scoped) => readEffectiveConfig({ eslintProfiles: { base: [...base, scoped] } });
  const before = await capture(block);
  const candidate = await capture({ ...block, [field]: value });
  expect(candidate.eslint.probes).toEqual(before.eslint.probes);
  expect(candidate.eslint.scopes.base.at(-1)[field]).toEqual(value);
  expect(() => assertNoConfigDrift(before, candidate)).toThrow('eslint / scopes / base');
});

it.each([
  ['exclude', ['generated/**']],
  ['include', ['src/**/*.ts']],
  ['files', ['src/start.ts']],
  ['references', [{ path: './shared' }]],
])(
  'detects a shipped tsconfig %s declaration even with a fixed compiler probe',
  async (field, value) => {
    const candidate = await readEffectiveConfig({
      readConfigFile(path, readFile) {
        const result = ts.readConfigFile(path, readFile);
        if (basename(path) === 'base.json' && !result.error) result.config[field] = value;
        return result;
      },
    });
    expect(candidate.tsconfig.base.compilerOptions).toEqual(live.tsconfig.base.compilerOptions);
    expect(() => assertNoConfigDrift(readBaseline(), candidate)).toThrow(
      `tsconfig / base / declarations / ${field}`,
    );
  },
);

it('sorts nested keys while preserving rule option and selector order', () => {
  const rule = [2, { z: null, a: ['second', 'first'] }];
  expect(serializeSnapshot({ z: 1, a: rule })).toBe(
    JSON.stringify({ a: [2, { a: ['second', 'first'], z: null }], z: 1 }, null, 2) + '\n',
  );
});

it('resolves rules and language settings in the shipped overlay scopes', () => {
  const { probes } = live.eslint;
  expect(probes['base/source.js'].rules['simple-import-sort/imports'][0]).toBe(2);
  expect(probes['typescript/source.tsx'].rules['@typescript-eslint/no-floating-promises'][0]).toBe(
    2,
  );
  expect(probes['typescript/source.cts'].languageOptions.sourceType).toBe('commonjs');
  expect(probes['node/eslint.config.mjs'].languageOptions.globals).toHaveProperty('process');
  expect(probes['node/source.cts'].languageOptions.globals).toHaveProperty('__dirname');
  expect(probes['browser/source.tsx'].languageOptions.globals).toHaveProperty('window');
  expect(probes['browser/vite.config.mjs'].languageOptions.globals).not.toHaveProperty('window');
  expect(probes['testing/source.spec.ts'].rules['no-restricted-syntax'][0]).toBe(2);
  expect(probes['restricted/source.js'].rules['no-restricted-imports'][0]).toBe(2);
  expect(probes['restricted/source.ts'].rules['@typescript-eslint/no-restricted-imports'][0]).toBe(
    2,
  );
  expect(probes['unrestricted/source.ts'].rules).not.toHaveProperty('no-restricted-imports');
});

it('uses the real TypeScript extends chain and normalizes paths under the checkout', () => {
  expect(live.tsconfig.root.compilerOptions).toMatchObject({
    noEmit: true,
    strict: true,
    types: ['node'],
  });
  expect(live.tsconfig.browser.compilerOptions.lib).toContain('lib.dom.d.ts');
  expect(live.tsconfig.node.compilerOptions.lib).not.toContain('lib.dom.d.ts');
  const options = readCompilerOptions({
    extends: '@netspan/tsconfig/base.json',
    compilerOptions: { outDir: './dist' },
    files: ['types/placeholder.ts'],
  });
  expect(options.outDir).toBe('dist');
  expect(options).not.toHaveProperty('configFilePath');
});

it('fails when an extends target is missing instead of snapshotting fallback options', () => {
  expect(() =>
    readCompilerOptions({ extends: './missing-config.json', files: ['types/placeholder.ts'] }),
  ).toThrow('missing-config.json');
});

it('fails when a shipped tsconfig declaration cannot be read', async () => {
  const candidate = readEffectiveConfig({
    readConfigFile: (path) => ts.readConfigFile(path, () => undefined),
  });
  await expect(candidate).rejects.toThrow(/Cannot read file.*base\.json/);
});
