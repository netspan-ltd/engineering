import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import base from '@netspan/eslint-config';
import typescript from '@netspan/eslint-config/typescript';
import { describe, expect, it } from 'vitest';

import { createESLint, fixturesDir, lintSource } from './harness.mjs';

const importsDir = join(fixturesDir, 'imports');
const tsConfig = [
  ...typescript,
  { languageOptions: { parserOptions: { tsconfigRootDir: fixturesDir } } },
];

describe('import organisation', () => {
  it('groups JS imports and sorts re-exports through the base profile', async () => {
    const filePath = join(importsDir, 'example.js');
    const source = `import { defineConfig } from 'vitest/config';
import { a } from './a.side.js';
import { helpers as internalHelpers } from '#helpers';
import { basename } from 'node:path';

export { b } from './b.side.js';
export { a } from './a.side.js';

export const helpers = { a, basename, defineConfig, internalHelpers };
`;
    const reported = await lintSource(createESLint(base), filePath, source);
    expect(reported.messages.map(({ ruleId }) => ruleId)).toEqual([
      'simple-import-sort/imports',
      'simple-import-sort/exports',
    ]);

    const autofix = createESLint(base, { fix: true });
    const fixed = await lintSource(autofix, filePath, source);
    expect(fixed.messages).toEqual([]);
    expect(fixed.output).toBe(`import { basename } from 'node:path';

import { defineConfig } from 'vitest/config';

import { helpers as internalHelpers } from '#helpers';

import { a } from './a.side.js';

export { a } from './a.side.js';
export { b } from './b.side.js';

export const helpers = { a, basename, defineConfig, internalHelpers };
`);

    const second = await lintSource(autofix, filePath, fixed.output);
    expect(second.messages).toEqual([]);
    expect(second.output).toBeUndefined();
  });

  it('fixes imports and type-only imports to a canonical order in TypeScript', async () => {
    const filePath = join(importsDir, 'unsorted.ts');
    const source = readFileSync(filePath, 'utf8');
    const reported = await lintSource(createESLint(tsConfig), filePath, source);
    expect(reported.messages.map(({ ruleId }) => ruleId)).toEqual([
      'simple-import-sort/imports',
      '@typescript-eslint/consistent-type-imports',
    ]);

    const autofix = createESLint(tsConfig, { fix: true });
    const first = await lintSource(autofix, filePath, source);
    expect(first.messages).toEqual([]);
    expect(first.output).toBe(`import type { Stats } from 'node:fs';
import { basename } from 'node:path';
import { format } from 'node:util';

import { defineConfig } from 'vitest/config';

import { a } from './a.side.js';
import { b } from './b.side.js';

export type FileStats = Stats;
export const helpers = { a, b, basename, defineConfig, format };
`);

    const second = await lintSource(autofix, filePath, first.output);
    expect(second.messages).toEqual([]);
    expect(second.output).toBeUndefined();
  });

  it('keeps the relative order of bare side-effect imports when fixing an unsorted block', async () => {
    const filePath = join(importsDir, 'side-effect-order.ts');
    const source = readFileSync(filePath, 'utf8');
    const autofix = createESLint(tsConfig, { fix: true });
    const fixed = await lintSource(autofix, filePath, source);

    expect(fixed.messages).toEqual([]);
    expect(fixed.output).toBe(`import './b.side.js';
import './a.side.js';

import { sep } from 'node:path';

export const separator = sep;
`);

    const second = await lintSource(autofix, filePath, fixed.output);
    expect(second.messages).toEqual([]);
    expect(second.output).toBeUndefined();
  });
});
