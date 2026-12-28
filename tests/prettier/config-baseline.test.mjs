import { readFileSync } from 'node:fs';

import baseline from '@netspan/prettier-config';
import { format } from 'prettier';
import { describe, expect, it } from 'vitest';

const editorconfig = new URL('../../.editorconfig', import.meta.url);
const sample = new URL('./fixtures/sample.ts', import.meta.url);

function readEditorConfigSections() {
  const sections = new Map();
  let settings;
  for (const rawLine of readFileSync(editorconfig, 'utf8').split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (line.startsWith('[') && line.endsWith(']')) {
      settings = {};
      sections.set(line.slice(1, -1), settings);
    } else if (settings && !line.startsWith('#') && !line.startsWith(';') && line.includes('=')) {
      const [key, value] = line.split('=', 2).map((part) => part.trim());
      settings[key] = value;
    }
  }
  return sections;
}

describe('Prettier baseline', () => {
  it('exports the approved formatting options', () => {
    expect(baseline).toStrictEqual({
      tabWidth: 2,
      useTabs: false,
      singleQuote: true,
      semi: true,
      printWidth: 100,
      trailingComma: 'all',
      arrowParens: 'always',
      endOfLine: 'lf',
    });
  });

  it('agrees with EditorConfig on indentation, LF, and the final newline', async () => {
    const sections = readEditorConfigSections();
    expect(sections.get('*')).toMatchObject({
      indent_style: baseline.useTabs ? 'tab' : 'space',
      indent_size: String(baseline.tabWidth),
      end_of_line: baseline.endOfLine,
      insert_final_newline: 'true',
      trim_trailing_whitespace: 'true',
    });
    expect(sections.get('*.md')).toMatchObject({ trim_trailing_whitespace: 'false' });

    const source = readFileSync(sample, 'utf8').trimEnd().replaceAll('\n', '\r\n');
    const options = { ...baseline, parser: 'typescript' };
    const formatted = await format(source, options);
    expect(formatted).not.toContain('\r');
    expect(formatted.endsWith('\n')).toBe(true);
    await expect(format(formatted, options)).resolves.toBe(formatted);
  });
});
