import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import base from '@netspan/eslint-config';
import testing from '@netspan/eslint-config/testing';
import typescript from '@netspan/eslint-config/typescript';
import { describe, expect, it } from 'vitest';

import vitestConfig from '../../vitest.config.mjs';
import { createESLint, fixturesDir, lintFixture, lintSource } from './harness.mjs';

const eslint = createESLint([
  ...typescript,
  ...testing,
  { languageOptions: { parserOptions: { tsconfigRootDir: fixturesDir } } },
]);
const focused = {
  ruleId: 'no-restricted-syntax',
  messageId: 'restrictedSyntax',
  severity: 2,
  message: 'Focused tests are disallowed. Remove the focus modifier.',
};
const skipped = {
  ...focused,
  message: 'Skipped tests require a reviewed, line-scoped exception.',
};
const authorizedPath = join(fixturesDir, 'testing/authorized-skip.test.ts');
const authorizedSource = readFileSync(authorizedPath, 'utf8');
const jsTestPath = join(fixturesDir, 'testing/hygiene.test.js');

describe('testing hygiene', () => {
  it.each([
    ['focused.test.ts', [focused, focused]],
    ['unjustified-skip.test.ts', [skipped]],
    ['focus-modifiers.spec.js', [focused, focused, focused, focused]],
    ['skip-modifiers.spec.js', [skipped, skipped, skipped, skipped]],
    ['focus-options.spec.js', [focused, focused, focused, focused]],
    ['skip-options.spec.js', [skipped, skipped, skipped, skipped]],
    ['member-chains.test.ts', [focused, skipped, focused, skipped]],
    ['aliases.spec.js', [skipped, skipped, skipped]],
  ])('reports the expected diagnostic in %s', async (file, diagnostics) => {
    const filePath = join(fixturesDir, 'testing', file);
    await expect(lintFixture(eslint, filePath)).resolves.toEqual(
      diagnostics.map(({ ruleId }) => ruleId),
    );

    const source = readFileSync(filePath, 'utf8');
    const result = await lintSource(eslint, filePath, source);

    expect(result.messages).toMatchObject(
      diagnostics.map((diagnostic, index) => ({ ...diagnostic, line: index + 3 })),
    );
    expect(result.suppressedMessages).toEqual([]);
  });

  it('accepts the ordinary isolated test', async () => {
    const filePath = join(fixturesDir, 'testing/isolated.test.ts');
    await expect(lintFixture(eslint, filePath)).resolves.toEqual([]);
  });

  it('leaves unrelated properties and non-true options alone', async () => {
    const filePath = join(fixturesDir, 'testing/unrelated-properties.spec.js');
    await expect(lintFixture(eslint, filePath)).resolves.toEqual([]);
  });

  it('accepts a used, line-scoped directive and reports the skip without it', async () => {
    const result = await lintSource(eslint, authorizedPath, authorizedSource);
    expect(result.messages).toEqual([]);
    expect(result.suppressedMessages).toMatchObject([
      { ...skipped, suppressions: [{ kind: 'directive' }] },
    ]);

    const withoutDirective = authorizedSource.replace(
      /^\/\* eslint-disable-next-line[^\n]*\n/mu,
      '',
    );
    const unsuppressed = await lintSource(eslint, authorizedPath, withoutDirective);
    expect(unsuppressed.messages).toMatchObject([skipped]);
    expect(unsuppressed.suppressedMessages).toEqual([]);
  });

  it('allows ESLint to apply a used block directive whose scope is subject to review', async () => {
    const broad = authorizedSource.replace('eslint-disable-next-line', 'eslint-disable');
    const result = await lintSource(eslint, authorizedPath, broad);

    expect(result.messages).toEqual([]);
    expect(result.suppressedMessages).toMatchObject([skipped]);
  });

  it.each([
    [
      'block',
      '/* eslint-disable eqeqeq */\nexport const matches = (value) => value == 0;\n/* eslint-enable eqeqeq */',
    ],
    ['line', 'export const matches = (value) => value == 0; // eslint-disable-line eqeqeq'],
  ])('allows a used %s disable for an unrelated core rule', async (_form, source) => {
    const result = await lintSource(eslint, jsTestPath, source);

    expect(result.messages).toEqual([]);
    expect(result.suppressedMessages).toMatchObject([{ ruleId: 'eqeqeq', severity: 2 }]);
  });

  it('honours the import-order exception in test files, including during autofix', async () => {
    const source = `import { basename } from 'node:path';
import './setup.js';

export const label = basename('fixture');
`;
    const config = [...base, ...testing];
    const unsuppressed = await lintSource(createESLint(config), jsTestPath, source);
    expect(unsuppressed.messages).toMatchObject([
      { ruleId: 'simple-import-sort/imports', severity: 2 },
    ]);

    const directive =
      '/* eslint-disable simple-import-sort/imports -- Keep module evaluation order. */';
    const suppressed = await lintSource(
      createESLint(config, { fix: true }),
      jsTestPath,
      `${directive}\n${source}`,
    );
    expect(suppressed.messages).toEqual([]);
    expect(suppressed.suppressedMessages).toMatchObject([
      { ruleId: 'simple-import-sort/imports', severity: 2 },
    ]);
    expect(suppressed.output).toBeUndefined();
  });

  it.each([
    ['unused directive', authorizedSource.replace('it.skip(', 'it('), 'no-restricted-syntax', []],
    [
      'unused rule ID in a used directive',
      authorizedSource.replace('no-restricted-syntax --', 'no-restricted-syntax, eqeqeq --'),
      'eqeqeq',
      [skipped],
    ],
  ])('reports an error for an %s', async (_label, source, rule, suppressed) => {
    // ESLint assigns no rule or message ID to its built-in unused-directive diagnostic.
    const config = [{ rules: { eqeqeq: 'error' } }, ...testing];
    const results = await createESLint(config).lintText(source, {
      filePath: jsTestPath,
      warnIgnored: true,
    });

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      filePath: jsTestPath,
      fatalErrorCount: 0,
      errorCount: 1,
      suppressedMessages: suppressed,
      messages: [
        {
          ruleId: null,
          severity: 2,
          message: `Unused eslint-disable directive (no problems were reported from '${rule}').`,
        },
      ],
    });
    expect(results[0].messages[0].messageId).toBeUndefined();
  });

  it('keeps the Vitest runtime focused-test guard enabled', () => {
    expect(vitestConfig.test.allowOnly).toBe(false);
  });
});
