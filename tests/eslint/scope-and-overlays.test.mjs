import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import base from '@netspan/eslint-config';
import browser from '@netspan/eslint-config/browser';
import node from '@netspan/eslint-config/node';
import testing from '@netspan/eslint-config/testing';
import typescript from '@netspan/eslint-config/typescript';
import { describe, expect, it } from 'vitest';

import { createESLint, fixturesDir, lintFixture, lintSource } from './harness.mjs';

const requireFromConfig = createRequire(import.meta.resolve('@netspan/eslint-config'));
const globals = requireFromConfig('globals');

describe('flat config scope and environment overlays', () => {
  it('keeps config scripts on the JavaScript parser in the composed TypeScript profile', async () => {
    const filePath = join(fixturesDir, 'js/valid/config-script.js');
    const eslint = createESLint([...typescript, ...node]);
    const config = await eslint.calculateConfigForFile(filePath);

    expect(config.languageOptions.parser.name).toBe('espree');
    expect(config.languageOptions.parserOptions.projectService).toBeUndefined();
    expect(config.rules).not.toHaveProperty('@typescript-eslint/no-floating-promises');
    expect(config.languageOptions.globals).toHaveProperty('process');
    expect(config.languageOptions.globals).toHaveProperty('Buffer');
    expect(config.languageOptions.globals).not.toHaveProperty('__dirname');
    await expect(lintFixture(eslint, filePath)).resolves.toEqual([]);
    await expect(lintFixture(createESLint(base), filePath)).resolves.toEqual([
      'no-undef',
      'no-undef',
    ]);
  });

  it('lints the repository Vitest config as Node JavaScript', async () => {
    const cwd = fileURLToPath(new URL('../../', import.meta.url));
    const filePath = join(cwd, 'vitest.config.mjs');
    const eslint = createESLint([...typescript, ...browser, ...node], { cwd });
    const config = await eslint.calculateConfigForFile(filePath);

    expect(config.languageOptions.parser.name).toBe('espree');
    expect(config.languageOptions.globals).toHaveProperty('process');
    expect(config.languageOptions.globals).not.toHaveProperty('window');
    await expect(lintFixture(eslint, filePath)).resolves.toEqual([]);
  });

  it.each(['ts', 'tsx', 'mts', 'cts'])(
    'uses the TypeScript parser and type-aware project service on .%s files',
    async (extension) => {
      const filePath = join(fixturesDir, 'ts/valid', `clean.${extension}`);
      await expect(createESLint(base).calculateConfigForFile(filePath)).resolves.toBeUndefined();

      const config = await createESLint(typescript).calculateConfigForFile(filePath);
      expect(config.languageOptions.parser.meta.name).toBe('typescript-eslint/parser');
      expect(config.languageOptions.parserOptions.projectService).toBe(true);
      expect(config.plugins).toHaveProperty('@typescript-eslint');
      expect(config.rules['@typescript-eslint/no-floating-promises']?.[0]).toBe(2);
      expect(config.rules).toHaveProperty('eqeqeq');
      expect(config.rules).not.toHaveProperty('no-undef');
    },
  );

  it('uses CommonJS source type and globals for explicit CommonJS TypeScript files', async () => {
    const filePath = join(fixturesDir, 'ts/entry.cts');
    const config = await createESLint([...typescript, ...node]).calculateConfigForFile(filePath);
    expect(config.languageOptions.parser.meta.name).toBe('typescript-eslint/parser');
    expect(config.languageOptions.sourceType).toBe('commonjs');
    expect(config.languageOptions.globals).toHaveProperty('__dirname');
  });

  it.each([
    {
      environment: 'Node CommonJS',
      overlay: node,
      source: 'module.exports = __dirname;',
      allowed: 'entry.cjs',
      denied: 'entry.mjs',
      expected: ['no-undef', 'no-undef'],
    },
    {
      environment: 'browser',
      overlay: browser,
      source: 'window.document.title;',
      allowed: 'src/runtime.config.js',
      denied: 'vite.config.js',
      expected: ['no-undef'],
    },
    {
      environment: 'Vitest',
      overlay: testing,
      source: 'it("works", () => expect(true).toBe(true));',
      allowed: 'entry.test.js',
      denied: 'entry.js',
      expected: ['no-undef', 'no-undef'],
    },
  ])(
    'scopes $environment globals and preserves the JavaScript parser',
    async ({ overlay, source, allowed, denied, expected }) => {
      const eslint = createESLint([...base, ...overlay]);
      const filePath = join(fixturesDir, 'js', allowed);
      const config = await eslint.calculateConfigForFile(filePath);
      expect(config.languageOptions.parser.name).toBe('espree');
      await expect(lintSource(eslint, filePath, source)).resolves.toMatchObject({ messages: [] });

      const result = await lintSource(eslint, join(fixturesDir, 'js', denied), source);
      expect(result.messages.map(({ ruleId }) => ruleId)).toEqual(expected);
    },
  );

  it.each(['test', 'spec'])(
    'adds exactly the package Vitest globals to *.%s.js files',
    async (suffix) => {
      const filePath = join(fixturesDir, 'js', `entry.${suffix}.js`);
      const config = await createESLint([...base, ...testing]).calculateConfigForFile(filePath);
      expect(config.languageOptions.globals).toEqual(globals.vitest);
    },
  );

  it.each(['js', 'mjs', 'ts', 'tsx', 'mts'])(
    'adds browser globals to .%s files',
    async (extension) => {
      const filePath = join(fixturesDir, 'src', `entry.${extension}`);
      const config = await createESLint([...typescript, ...browser]).calculateConfigForFile(
        filePath,
      );
      expect(config.languageOptions.globals).toHaveProperty('window');
    },
  );

  it('keeps the browser and Node environments separate', async () => {
    const filePath = join(fixturesDir, 'js/entry.js');
    const nodeConfig = await createESLint([...base, ...node]).calculateConfigForFile(filePath);
    const browserConfig = await createESLint([...base, ...browser]).calculateConfigForFile(
      filePath,
    );

    expect(nodeConfig.languageOptions.globals).not.toHaveProperty('window');
    expect(browserConfig.languageOptions.globals).toHaveProperty('document');
    expect(browserConfig.languageOptions.globals).not.toHaveProperty('process');
  });

  it('excludes generated and consumer-ignored paths while linting ordinary source', async () => {
    const eslint = createESLint([...base, { ignores: ['**/vendor/'] }]);
    const source = 'export const invalid = missingName;';
    for (const file of ['dist/output.js', 'coverage/output.js', 'vendor/output.js']) {
      const filePath = join(fixturesDir, 'js', file);
      await expect(eslint.isPathIgnored(filePath)).resolves.toBe(true);
      await expect(eslint.lintText(source, { filePath, warnIgnored: false })).resolves.toEqual([]);
      await expect(lintSource(eslint, filePath, source)).rejects.toThrow(/File ignored/u);
    }

    const filePath = join(fixturesDir, 'js/src/output.js');
    await expect(eslint.isPathIgnored(filePath)).resolves.toBe(false);
    const result = await lintSource(eslint, filePath, source);
    expect(result.messages.map(({ ruleId }) => ruleId)).toEqual(['no-undef']);
  });
});
