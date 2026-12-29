import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { getVerifiedPnpm } from '../../scripts/check-toolchain.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PKGS = [
  { name: '@netspan/eslint-config', dir: 'packages/eslint-config' },
  { name: '@netspan/prettier-config', dir: 'packages/prettier-config' },
  { name: '@netspan/tsconfig', dir: 'packages/tsconfig' },
];
mkdirSync(join(homedir(), '.cache'), { recursive: true });
const packRoot = mkdtempSync(join(homedir(), '.cache', 'pack-'));
afterAll(() => rmSync(packRoot, { recursive: true, force: true }));

const pnpmEnv = {
  ...process.env,
  pnpm_config_manage_package_manager_versions: 'false',
  pnpm_config_verify_deps_before_run: 'false',
  pnpm_config_pm_on_fail: 'error',
};

const exportTargets = (value) => {
  if (typeof value === 'string') return value.startsWith('./') ? [value] : [];
  if (value && typeof value === 'object') return Object.values(value).flatMap(exportTargets);
  return [];
};

for (const pkg of PKGS) {
  describe(pkg.name, () => {
    it('passes publint, stays private, and packs its exports and license', () => {
      const cwd = join(root, pkg.dir);
      try {
        execFileSync(getVerifiedPnpm(), ['exec', 'publint', '--strict', '--pack', 'npm'], {
          cwd,
          encoding: 'utf8',
          env: pnpmEnv,
        });
      } catch (err) {
        throw new Error(
          `publint --strict failed for ${pkg.name}: ${err.stdout || ''}${err.stderr || ''}`,
        );
      }
      const manifest = JSON.parse(readFileSync(join(root, pkg.dir, 'package.json'), 'utf8'));
      expect(manifest.private).toBe(true);
      // `./package.json` is exported explicitly (ADR decision).
      expect(manifest.exports['./package.json']).toBe('./package.json');
      const output = execFileSync(getVerifiedPnpm(), ['pack', '--pack-destination', packRoot], {
        cwd,
        encoding: 'utf8',
        env: pnpmEnv,
      });
      const filename = output.trim().split('\n').at(-1).trim();
      const tgzPath = resolve(packRoot, filename);
      const entries = execFileSync('tar', ['-tzf', tgzPath], { encoding: 'utf8' })
        .split('\n')
        .filter(Boolean);
      // EXACT packed set (T-1-09): only the files allowlist + the always-included package.json and
      // the workspace LICENSE copied in by `pnpm pack`. Any unintended file (e.g. a leaked .env)
      // would make this fail.
      const expected = [
        'package/package.json',
        'package/LICENSE',
        ...manifest.files.map((f) => `package/${f}`),
      ].sort();
      expect(entries.slice().sort()).toEqual(expected);
      // every exports target resolves to a packed file (clear per-target message)
      for (const target of exportTargets(manifest.exports)) {
        expect(entries).toContain(`package/${target.slice(2)}`);
      }
    });
  });
}
