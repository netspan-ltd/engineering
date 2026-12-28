import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { resolvePnpmBinaryPath, resolveToolchainDir } from '../../scripts/check-toolchain.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const lock = JSON.parse(readFileSync(join(root, 'toolchain.lock.json'), 'utf8'));

describe('toolchain integrity', () => {
  it(
    'the accepted toolchain-integrity suite passes (regression reuse)',
    { timeout: 180000 },
    () => {
      const stdout = execFileSync(
        process.execPath,
        [join(root, 'scripts/check-toolchain-integrity.mjs')],
        {
          cwd: root,
          encoding: 'utf8',
        },
      );
      expect(stdout).toContain('Toolchain integrity checks passed');
    },
  );

  it('the binary-path resolver is a function of its explicit argument (W4)', () => {
    const alpha = resolvePnpmBinaryPath('/alpha');
    expect(alpha).not.toBe(resolvePnpmBinaryPath('/beta'));
    expect(alpha).toBe(resolvePnpmBinaryPath('/alpha'));
    expect(resolveToolchainDir('/alpha')).not.toBe(resolveToolchainDir('/beta'));
    expect(alpha.endsWith(join('pnpm', lock.pnpm, 'pnpm'))).toBe(true);
  });
});
