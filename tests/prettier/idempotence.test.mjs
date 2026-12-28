import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import baseline from '@netspan/prettier-config';
import { format } from 'prettier';
import { parsers } from 'prettier/plugins/markdown';
import tseslint from 'typescript-eslint';
import { expect, it } from 'vitest';

import { createESLint } from '../eslint/harness.mjs';
import consumerConfig from './fixtures/conflict/clean/eslint.config.mjs';

const cwd = fileURLToPath(new URL('./fixtures/', import.meta.url));
const eslint = createESLint(
  [{ languageOptions: { parserOptions: { tsconfigRootDir: cwd } } }, ...consumerConfig],
  { cwd, fix: true },
);

function codeMeaning(source, filePath) {
  const { ast } = tseslint.parser.parseForESLint(source, { filePath, sourceType: 'module' });
  const { body, comments } = ast;
  for (const statement of body) {
    if (statement.type === 'ImportDeclaration') {
      // Sorting bindings within one declaration keeps module evaluation order and bindings intact.
      statement.specifiers.sort((left, right) => left.local.name.localeCompare(right.local.name));
    }
  }
  return JSON.parse(
    JSON.stringify({ body, comments }, function (key, value) {
      if (key === 'loc' || key === 'range' || (key === 'raw' && this.type === 'Literal')) {
        return undefined;
      }
      return value;
    }),
  );
}

async function markdownMeaning(source) {
  const ast = await parsers.markdown.parse(source);
  return JSON.parse(JSON.stringify(ast, (key, value) => (key === 'position' ? undefined : value)));
}

async function lintThenFormat(source, filePath, linted) {
  const results = await eslint.lintText(source, { filePath, warnIgnored: false });
  // The shared ESLint profiles handle code. Markdown and JSON go through to Prettier.
  expect(results).toHaveLength(linted ? 1 : 0);
  const [result] = results;
  if (result) expect(result.messages).toEqual([]);
  const fixed = result?.output ?? source;
  const formatted = await format(fixed, { ...baseline, filepath: filePath });
  return { fixed, formatted };
}

it.each([
  { file: 'sample.ts', linted: true, meaning: codeMeaning },
  { file: 'sample.js', linted: true, meaning: codeMeaning },
  { file: 'sample.md', linted: false, meaning: markdownMeaning },
  { file: 'sample.json', linted: false, meaning: (source) => JSON.parse(source) },
])('ESLint fix and Prettier converge on $file without changing its meaning', async (fixture) => {
  const { file, linted, meaning } = fixture;
  const filePath = join(cwd, file);
  const originalBytes = readFileSync(filePath);
  const source = originalBytes.toString('utf8');
  const first = await lintThenFormat(source, filePath, linted);
  expect(first.formatted).not.toBe(source);
  expect(first.formatted).not.toBe(first.fixed);
  if (linted) expect(first.fixed).not.toBe(source);
  if (file === 'sample.js') expect(first.fixed).toMatch(/import\s*\{\s*basename,\s*sep\s*\}/u);
  if (file === 'sample.ts') {
    expect(first.fixed).toMatch(/import type\s*\{\s*FormatInputPathObject,\s*ParsedPath\s*\}/u);
  }

  const second = await lintThenFormat(first.formatted, filePath, linted);
  expect(second.fixed).toBe(first.formatted);
  expect(second.formatted).toBe(first.formatted);
  expect(await meaning(first.formatted, filePath)).toStrictEqual(
    await meaning(source, filePath),
  );
  if (file === 'sample.md') expect(first.formatted).toContain('First line.  \nSecond line.');
  expect(readFileSync(filePath)).toStrictEqual(originalBytes);
});
