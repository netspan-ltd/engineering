import { join } from 'node:path';

import base from '@netspan/eslint-config';
import node from '@netspan/eslint-config/node';
import { describe, expect, it } from 'vitest';

import { createESLint, fixturesDir, lintFixture, lintSource } from './harness.mjs';

const eslint = createESLint(base);
const filePath = join(fixturesDir, 'js', 'example.js');

describe('the JavaScript base profile', () => {
  it('reports only eqeqeq on loose equality', async () => {
    const invalid = join(fixturesDir, 'js/invalid/bad-core.js');
    await expect(lintFixture(eslint, invalid)).resolves.toEqual(['eqeqeq']);
    const clean = await lintSource(eslint, filePath, 'export const equal = (a, b) => a === b;');
    expect(clean.messages).toEqual([]);
  });

  it('accepts a clean JavaScript fixture with the Node overlay', async () => {
    const valid = join(fixturesDir, 'js/valid/config-script.js');
    await expect(lintFixture(createESLint([...base, ...node]), valid)).resolves.toEqual([]);
  });

  it('reports an unused eslint-disable directive as an error', async () => {
    const source = '/* eslint-disable-next-line eqeqeq */\nexport const equal = (a, b) => a === b;';
    // ESLint reports unused directives without a rule ID, so assert the diagnostic directly.
    const results = await eslint.lintText(source, { filePath, warnIgnored: true });

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      filePath,
      fatalErrorCount: 0,
      errorCount: 1,
      messages: [
        {
          ruleId: null,
          severity: 2,
          message: "Unused eslint-disable directive (no problems were reported from 'eqeqeq').",
        },
      ],
    });
  });

  it.each([
    ['no-debugger', 'debugger;', 'export const debug = false;'],
    ['no-dupe-else-if', 'if (true) {} else if (true) {}', 'if (true) {} else {}'],
    [
      'no-unsafe-finally',
      'function f() { try {} finally { return 1; } }',
      'function f() { return 1; }',
    ],
    ['no-undef', 'missingName();', 'function present() {} present();'],
  ])(
    'reports only %s on the invalid example and accepts the correction',
    async (rule, invalid, valid) => {
      const result = await lintSource(eslint, filePath, invalid);
      expect(result.messages.map(({ ruleId }) => ruleId)).toEqual([rule]);
      expect(result.errorCount).toBe(1);
      await expect(lintSource(eslint, filePath, valid)).resolves.toMatchObject({ messages: [] });
    },
  );

  it('rejects a parse error as fixture evidence', async () => {
    await expect(lintSource(eslint, filePath, 'export const = ;')).rejects.toThrow(/Parsing error/);
  });

  it('rejects an invalid flat config as fixture evidence', async () => {
    const invalid = createESLint([...base, { rules: { 'missing-rule': 'error' } }]);
    await expect(lintSource(invalid, filePath, '')).rejects.toThrow(
      /Could not find "missing-rule"/,
    );
  });
});
