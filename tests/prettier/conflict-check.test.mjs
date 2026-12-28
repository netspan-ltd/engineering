import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import base, { restrictImports } from '@netspan/eslint-config';
import browser from '@netspan/eslint-config/browser';
import node from '@netspan/eslint-config/node';
import testing from '@netspan/eslint-config/testing';
import typescript from '@netspan/eslint-config/typescript';
import { ESLint } from 'eslint';
import eslintConfigPrettier from 'eslint-config-prettier/flat';
import { expect, it } from 'vitest';

import { createESLint } from '../eslint/harness.mjs';

const require = createRequire(import.meta.url);
const manifestPath = require.resolve('eslint-config-prettier/package.json');
const cli = join(dirname(manifestPath), require(manifestPath).bin);
const fixturesDir = fileURLToPath(new URL('./fixtures/conflict/', import.meta.url));
const shippedConfigCwd = join(fixturesDir, 'clean');
const importRestrictions = restrictImports({
  files: ['**/sample.{js,ts}'],
  paths: ['node:child_process'],
});

it.each([
  ['base', 'sample.js', base, { rules: { 'no-undef': expect.any(Array) } }],
  [
    'typescript',
    'sample.ts',
    typescript,
    { languageOptions: { parserOptions: { projectService: true } } },
  ],
  ['typescript', 'sample.cts', typescript, { languageOptions: { sourceType: 'commonjs' } }],
  [
    'node',
    'sample.js',
    [...base, ...node],
    { languageOptions: { globals: { process: expect.anything() } } },
  ],
  [
    'node',
    'sample.cjs',
    [...base, ...node],
    { languageOptions: { globals: { __dirname: expect.anything() } } },
  ],
  [
    'browser',
    'sample.js',
    [...base, ...browser],
    { languageOptions: { globals: { window: expect.anything() } } },
  ],
  [
    'testing',
    'sample.test.js',
    [...base, ...testing],
    { languageOptions: { globals: { it: expect.anything() } } },
  ],
  [
    'restrictImports',
    'sample.js',
    [...base, ...importRestrictions],
    { rules: { 'no-restricted-imports': expect.arrayContaining([2]) } },
  ],
  [
    'restrictImports',
    'sample.ts',
    [...typescript, ...importRestrictions],
    { rules: { '@typescript-eslint/no-restricted-imports': expect.arrayContaining([2]) } },
  ],
])(
  'shipped %s enables no Prettier-conflicting rules for %s',
  async (profile, file, configs, applied) => {
    // Flat config resolution matches paths without reading fixture contents.
    const eslint = createESLint(configs, { cwd: shippedConfigCwd });
    const config = await eslint.calculateConfigForFile(file);
    expect(config, `${profile} should apply to ${file}`).toMatchObject(applied);

    // Check keys because Prettier marks regular rules with "off" and special rules with 0.
    const overlaps = Object.entries(config.rules)
      .filter(
        ([ruleId, [severity]]) =>
          severity !== 0 && Object.hasOwn(eslintConfigPrettier.rules, ruleId),
      )
      .map(([ruleId]) => ruleId);
    expect(overlaps).toEqual([]);
  },
);

it.each([
  ['clean', 'sample.js', 0],
  ['clean', 'sample.ts', 0],
  ['conflicting', 'sample.js', 2],
  ['conflicting', 'sample.ts', 2],
])('checks the %s configuration for %s (exit %i)', async (fixture, file, expectedStatus) => {
  const cwd = join(fixturesDir, fixture);
  const config = await new ESLint({ cwd }).calculateConfigForFile(file);
  expect(config?.rules?.eqeqeq?.[0]).toBe(2);
  const plugins = Object.entries(config.plugins ?? {}).flatMap(([name, plugin]) => [
    name,
    plugin.meta?.name,
  ]);
  expect(plugins).not.toContain('prettier');
  expect(plugins).not.toContain('eslint-plugin-prettier');

  const { error, signal, status, stderr, stdout } = spawnSync(process.execPath, [cli, file], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ESLINT_USE_FLAT_CONFIG: 'true' },
  });
  if (error) throw error;
  expect(status, [signal, stderr, stdout].filter(Boolean).join('\n')).toBe(expectedStatus);
});
