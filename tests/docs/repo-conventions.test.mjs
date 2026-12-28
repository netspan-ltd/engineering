import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('repository conventions', () => {
  it('defines the editor settings', () => {
    const config = read('.editorconfig');
    expect(config).toMatch(/^root\s*=\s*true\s*$/m);
    for (const [key, value] of Object.entries({
      charset: 'utf-8',
      end_of_line: 'lf',
      insert_final_newline: 'true',
      trim_trailing_whitespace: 'true',
      indent_style: 'space',
      indent_size: '2',
    })) {
      expect(config).toMatch(new RegExp(`^${key}\\s*=\\s*${value}\\s*$`, 'm'));
    }
  });

  it('provides implementer and reviewer guidance', () => {
    for (const path of ['AGENTS.md', 'CLAUDE.md']) {
      const guide = read(path);
      expect(guide).toContain('verify:foundation');
      expect(guide).toContain('reviewer is not the implementer');
    }
  });

  it('disables focused tests in Vitest', () => {
    const config = read('vitest.config.mjs');
    expect(config).toContain('allowOnly');
    expect(config).toMatch(/allowOnly\s*:\s*false/);
  });

  it('has no focused tests in tracked test files', () => {
    const files = execFileSync('git', ['ls-files', '-z', '--', 'tests/'], {
      cwd: root,
      encoding: 'utf8',
    })
      .split('\0')
      .filter((path) => path.endsWith('.test.mjs'));
    const markers = ['.only' + '(', 'describe' + '.only', 'it' + '.only', 'test' + '.only'];
    const violations = [];
    for (const path of files) {
      read(path)
        .split(/\r?\n/)
        .forEach((line, index) => {
          if (markers.some((marker) => line.includes(marker)))
            violations.push(`${path}:${index + 1}`);
        });
    }
    expect(violations, `Focused tests found:\n${violations.join('\n')}`).toEqual([]);
  });
});
