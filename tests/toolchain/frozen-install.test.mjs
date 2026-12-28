import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { resolveToolchainDir } from '../../scripts/check-toolchain.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const rootManifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

function shellQuote(value) {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function makeFixture({ engineDep = false, extraDep = false, scriptsHooks = false } = {}) {
  const dir = mkdtempSync(join(homedir(), '.cache', 'frozen-install-'));
  try {
    cpSync(join(root, 'scripts'), join(dir, 'scripts'), { recursive: true });
    for (const name of ['toolchain.lock.json', '.nvmrc', 'pnpm-workspace.yaml']) {
      cpSync(join(root, name), join(dir, name));
    }
    for (const name of ['check-toolchain-integrity.mjs', 'check-install-policy.mjs']) {
      writeFileSync(join(dir, 'scripts', name), '// omitted\n');
    }

    const manifest = {
      name: 'frozen-fixture',
      version: '0.0.0',
      private: true,
      type: 'module',
      packageManager: rootManifest.packageManager,
      engines: rootManifest.engines,
    };
    if (engineDep) {
      manifest.dependencies = { ...manifest.dependencies, 'dep-eng': 'file:./dep-eng' };
      mkdirSync(join(dir, 'dep-eng'));
      writeFileSync(
        join(dir, 'dep-eng', 'package.json'),
        JSON.stringify({
          name: 'dep-eng',
          version: '1.0.0',
          engines: { node: '>=999.0.0' },
        }),
      );
    }
    if (extraDep) {
      manifest.dependencies = { ...manifest.dependencies, 'dep-extra': 'file:./dep-extra' };
      mkdirSync(join(dir, 'dep-extra'));
      writeFileSync(
        join(dir, 'dep-extra', 'package.json'),
        JSON.stringify({
          name: 'dep-extra',
          version: '1.0.0',
        }),
      );
    }
    if (scriptsHooks) {
      const markerScript = `require('node:fs').writeFileSync(${JSON.stringify(join(dir, 'ROOT_RAN'))}, 'y')`;
      manifest.scripts = { postinstall: `node -e ${shellQuote(markerScript)}` };
      manifest.dependencies = { ...manifest.dependencies, 'dep-x': 'file:./dep-x' };
      mkdirSync(join(dir, 'dep-x'));
      writeFileSync(
        join(dir, 'dep-x', 'package.json'),
        JSON.stringify({
          name: 'dep-x',
          version: '1.0.0',
        }),
      );
      writeFileSync(
        join(dir, '.pnpmfile.cjs'),
        `module.exports = { hooks: { readPackage(pkg) { require('node:fs').writeFileSync(${JSON.stringify(join(dir, 'HOOK_RAN'))}, 'y'); return pkg; } } };\n`,
      );
    }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest));
    // This pnpm-generated lock matches the no-deps fixture and packageManager pin; regenerate if the pin changes.
    cpSync(
      join(root, 'tests/toolchain/fixtures/frozen-fixture.pnpm-lock.yaml'),
      join(dir, 'pnpm-lock.yaml'),
    );

    const env = { ...process.env };
    for (const key of Object.keys(env)) {
      if (/^(npm|pnpm)_config_/i.test(key)) delete env[key];
    }
    for (const [key, name] of Object.entries({
      HOME: 'home',
      XDG_DATA_HOME: 'data',
      XDG_CONFIG_HOME: 'config',
      XDG_CACHE_HOME: 'cache',
      PNPM_CONFIG_HOME: 'pnpm-config',
    })) {
      env[key] = join(dir, name);
      mkdirSync(env[key], { recursive: true });
    }
    env.NETSPAN_TOOLCHAIN_DIR = resolveToolchainDir();
    env.pnpm_config_manage_package_manager_versions = 'false';
    env.pnpm_config_pm_on_fail = 'error';
    return { dir, env };
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

function runInstall({ dir, env }, op) {
  return spawnSync(process.execPath, [join(dir, 'scripts/toolchain.mjs'), op], {
    cwd: dir,
    env,
    encoding: 'utf8',
  });
}

describe('controlled frozen installs', () => {
  it('a valid frozen install succeeds without mutating the lockfile', { timeout: 120000 }, () => {
    const fixture = makeFixture();
    try {
      const lockPath = join(fixture.dir, 'pnpm-lock.yaml');
      expect(existsSync(lockPath)).toBe(true);
      const before = readFileSync(lockPath);
      const beforeHash = createHash('sha256').update(before).digest('hex');
      const frozen = runInstall(fixture, 'install:frozen');
      expect(frozen.status, `${frozen.stderr}\n${frozen.stdout}`).toBe(0);
      expect(readFileSync(lockPath)).toEqual(before);
      expect(createHash('sha256').update(readFileSync(lockPath)).digest('hex')).toBe(beforeHash);
    } finally {
      rmSync(fixture.dir, { recursive: true, force: true });
    }
  });

  it(
    'an unsatisfiable dependency engine is rejected through the controlled path',
    { timeout: 120000 },
    () => {
      const fixture = makeFixture({ engineDep: true });
      try {
        const result = runInstall(fixture, 'install');
        expect(result.status).not.toBe(0);
        expect(`${result.stderr}\n${result.stdout}`).toMatch(/ERR_PNPM_UNSUPPORTED_ENGINE/);
      } finally {
        rmSync(fixture.dir, { recursive: true, force: true });
      }
    },
  );

  it(
    'an outdated lockfile is rejected through the controlled frozen path',
    { timeout: 120000 },
    () => {
      const fixture = makeFixture({ extraDep: true });
      try {
        const result = runInstall(fixture, 'install:frozen');
        expect(result.status).not.toBe(0);
        expect(`${result.stderr}\n${result.stdout}`).toMatch(/ERR_PNPM_OUTDATED_LOCKFILE/);
      } finally {
        rmSync(fixture.dir, { recursive: true, force: true });
      }
    },
  );

  it(
    'lifecycle scripts and pnpmfile hooks are suppressed by the controlled install',
    { timeout: 120000 },
    () => {
      const fixture = makeFixture({ scriptsHooks: true });
      try {
        const result = runInstall(fixture, 'install');
        expect(result.status, `${result.stderr}\n${result.stdout}`).toBe(0);
        expect(existsSync(join(fixture.dir, 'ROOT_RAN'))).toBe(false);
        expect(existsSync(join(fixture.dir, 'HOOK_RAN'))).toBe(false);
      } finally {
        rmSync(fixture.dir, { recursive: true, force: true });
      }
    },
  );

  it(
    'the controlled install never falls back to a pnpm or corepack on PATH',
    { timeout: 120000 },
    () => {
      const fixture = makeFixture();
      try {
        const fakeBin = join(fixture.dir, 'fake-bin');
        mkdirSync(fakeBin);
        for (const [name, marker] of [
          ['pnpm', 'FAKE_PNPM'],
          ['corepack', 'FAKE_COREPACK'],
        ]) {
          writeFileSync(
            join(fakeBin, name),
            `#!/bin/sh\nprintf y > ${shellQuote(join(fixture.dir, marker))}\nexit 1\n`,
            { mode: 0o755 },
          );
        }
        fixture.env.PATH = `${fakeBin}:${fixture.env.PATH}`;
        const result = runInstall(fixture, 'install:frozen');
        expect(result.status, `${result.stderr}\n${result.stdout}`).toBe(0);
        expect(existsSync(join(fixture.dir, 'FAKE_PNPM'))).toBe(false);
        expect(existsSync(join(fixture.dir, 'FAKE_COREPACK'))).toBe(false);
      } finally {
        rmSync(fixture.dir, { recursive: true, force: true });
      }
    },
  );
});
