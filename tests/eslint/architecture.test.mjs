import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import base, { restrictImports } from '@netspan/eslint-config';
import browser from '@netspan/eslint-config/browser';
import typescript from '@netspan/eslint-config/typescript';
import { describe, expect, it } from 'vitest';

import { createESLint, fixturesDir, lintFixture, lintSource } from './harness.mjs';

const files = ['architecture/**/*'];
const message = 'Use the platform-neutral adapter in this code.';
const deniedPath = join(fixturesDir, 'architecture/denied-import.ts');
const permittedPath = join(fixturesDir, 'architecture/permitted-import.ts');
const fixtureProject = { languageOptions: { parserOptions: { tsconfigRootDir: fixturesDir } } };

describe('configurable import restrictions', () => {
  it('applies the core rule only to JavaScript files in the requested zone', async () => {
    const policy = restrictImports({ files, paths: [{ name: 'node:fs', message }] });
    const eslint = createESLint([...base, ...policy]);
    const source = "import 'node:fs';\n";
    const inZone = join(fixturesDir, 'architecture/browser.js');
    const outsideZone = join(fixturesDir, 'js/server.js');

    const denied = await lintSource(eslint, inZone, source);
    expect(denied.messages).toMatchObject([
      { ruleId: 'no-restricted-imports', messageId: 'pathWithCustomMessage', severity: 2 },
    ]);
    expect(denied.messages[0].message).toBe(
      `'node:fs' import is restricted from being used. ${message}`,
    );
    await expect(lintSource(eslint, outsideZone, source)).resolves.toMatchObject({ messages: [] });
  });

  it('uses the TypeScript rule for type-only imports and permits the alternative', async () => {
    const policy = restrictImports({ files, paths: [{ name: 'node:fs', message }] });
    const eslint = createESLint([...typescript, fixtureProject, ...policy]);
    const denied = await lintSource(eslint, deniedPath, readFileSync(deniedPath, 'utf8'));

    expect(denied.messages).toMatchObject([
      {
        ruleId: '@typescript-eslint/no-restricted-imports',
        messageId: 'pathWithCustomMessage',
        severity: 2,
        message: `'node:fs' import is restricted from being used. ${message}`,
      },
    ]);
    await expect(lintFixture(eslint, permittedPath)).resolves.toEqual([]);
  });

  it('applies TypeScript restrictions with the base profile alone', async () => {
    const policy = restrictImports({ files: ['architecture/**/*.ts'], paths: ['node:fs'] });
    const eslint = createESLint([...base, ...policy]);

    await expect(lintFixture(eslint, deniedPath)).resolves.toEqual([
      '@typescript-eslint/no-restricted-imports',
    ]);
    await expect(lintFixture(eslint, permittedPath)).resolves.toEqual([]);
  });

  it('applies an AND glob only where both patterns match', async () => {
    const policy = restrictImports({ files: [['architecture/**', '**/*.ts']], paths: ['node:fs'] });
    const eslint = createESLint([...typescript, fixtureProject, ...policy]);
    const source = "import 'node:fs';\n";

    await expect(lintFixture(eslint, deniedPath)).resolves.toEqual([
      '@typescript-eslint/no-restricted-imports',
    ]);
    for (const file of ['architecture/browser.js', 'imports/unsorted.ts']) {
      await expect(lintSource(eslint, join(fixturesDir, file), source)).resolves.toMatchObject({
        messages: [],
      });
    }
  });

  it('reverses which fixture passes when the consumer replaces the policy with a pattern', async () => {
    const policy = restrictImports({ files, patterns: [{ group: ['node:url'], message }] });
    const eslint = createESLint([...typescript, fixtureProject, ...policy]);
    const denied = await lintSource(eslint, permittedPath, readFileSync(permittedPath, 'utf8'));

    expect(denied.messages).toMatchObject([
      {
        ruleId: '@typescript-eslint/no-restricted-imports',
        messageId: 'patternWithCustomMessage',
        severity: 2,
        message: `'node:url' import is restricted from being used by a pattern. ${message}`,
      },
    ]);
    await expect(lintFixture(eslint, deniedPath)).resolves.toEqual([]);
  });

  it('enforces the documented browser policy on prefixed built-ins in web source', async () => {
    const policy = restrictImports({
      files: ['web/**/*.{js,mjs,ts,tsx,mts}'],
      patterns: [{ group: ['node:*'], message: 'Use a browser-compatible dependency here.' }],
    });
    const eslint = createESLint([...typescript, ...browser, ...policy]);
    const filePath = join(fixturesDir, 'web/client.js');
    const source = "import 'node:fs';\n\ndocument.querySelector('main');\n";

    const denied = await lintSource(eslint, filePath, source);
    expect(denied.messages).toMatchObject([
      {
        ruleId: 'no-restricted-imports',
        messageId: 'patternWithCustomMessage',
        severity: 2,
        message:
          "'node:fs' import is restricted from being used by a pattern. Use a browser-compatible dependency here.",
      },
    ]);
    await expect(
      lintSource(eslint, filePath, source.replace('node:fs', './adapter.js')),
    ).resolves.toMatchObject({ messages: [] });
    const outsideZone = join(fixturesDir, 'js/server.js');
    await expect(lintSource(eslint, outsideZone, source)).resolves.toMatchObject({ messages: [] });
  });
});
