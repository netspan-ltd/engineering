import { join, normalize } from 'node:path';

import typescript from '@netspan/eslint-config/typescript';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { createESLint, fixturesDir, lintFixture, lintSource } from './harness.mjs';

const tsFixtureDir = join(fixturesDir, 'ts');
const eslint = createESLint(
  [...typescript, { languageOptions: { parserOptions: { tsconfigRootDir: tsFixtureDir } } }],
  { cwd: tsFixtureDir },
);

const cases = [
  ['no-explicit-any.ts', 'no-explicit-any', 'clean.ts'],
  ['unsafe-assignment.ts', 'no-unsafe-assignment', 'clean.ts'],
  ['non-null-assertion.ts', 'no-non-null-assertion', 'clean.ts'],
  ['floating-promise.ts', 'no-floating-promises', 'promises-ok.ts'],
  ['misused-promise.ts', 'no-misused-promises', 'promises-ok.ts'],
  ['deprecated-api.ts', 'no-deprecated', 'clean.ts'],
  ['switch-exhaustiveness.ts', 'switch-exhaustiveness-check', 'switch-exhaustive-ok.ts'],
  ['module-boundary.ts', 'explicit-module-boundary-types', 'module-boundary-ok.ts'],
];

describe('the type-aware TypeScript profile', () => {
  it('resolves the fixture project and inherits the shared Node compiler settings', () => {
    const project = ts.getParsedCommandLineOfConfigFile(
      join(tsFixtureDir, 'tsconfig.json'),
      {},
      {
        ...ts.sys,
        onUnRecoverableConfigFileDiagnostic(diagnostic) {
          throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
        },
      },
    );
    const errors = project.errors.map(({ messageText }) =>
      ts.flattenDiagnosticMessageText(messageText, '\n'),
    );
    expect(errors).toEqual([]);
    expect(project.options.strict).toBe(true);
    expect(project.options.lib).toEqual(['lib.es2023.d.ts']);
    expect(project.fileNames.map((file) => normalize(file))).toContain(
      join(tsFixtureDir, 'valid', 'clean.ts'),
    );
  });

  it.each(cases)('%s reports exactly %s and %s is clean', async (invalid, rule, valid) => {
    const ruleIds = await lintFixture(eslint, join(tsFixtureDir, 'invalid', invalid));
    expect(ruleIds).toEqual([`@typescript-eslint/${rule}`]);
    await expect(lintFixture(eslint, join(tsFixtureDir, 'valid', valid))).resolves.toEqual([]);
  });

  it('rejects a TypeScript file outside the configured project', async () => {
    const filePath = join(tsFixtureDir, 'outside-project.ts');
    await expect(lintSource(eslint, filePath, 'export const value = 1;')).rejects.toThrow(
      /not found by the project service/i,
    );
  });
});
