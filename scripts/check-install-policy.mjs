import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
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

import { getVerifiedPnpm, resolveToolchainDir } from './check-toolchain.mjs';
import { installPnpm } from './install-pnpm.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const toolchainDir = resolveToolchainDir();
const binary = getVerifiedPnpm(toolchainDir);
const cache = join(homedir(), '.cache');
mkdirSync(cache, { recursive: true });
const temp = mkdtempSync(join(cache, 'install-policy-'));
const run = (command, args, options) => {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  if (result.error) throw result.error;
  return result;
};
const fixture = (name, withDependency = false) => {
  const dir = join(temp, name);
  mkdirSync(dir, { recursive: true });
  cpSync(join(root, 'scripts'), join(dir, 'scripts'), { recursive: true });
  for (const file of ['package.json', 'toolchain.lock.json', '.nvmrc', 'pnpm-workspace.yaml'])
    copyFileSync(join(root, file), join(dir, file));
  for (const suite of ['check-toolchain-integrity.mjs', 'check-install-policy.mjs']) {
    writeFileSync(join(dir, 'scripts', suite), '// Nested suite intentionally omitted.\n');
  }
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  manifest.scripts = {};
  delete manifest.devDependencies;
  if (withDependency) {
    manifest.scripts.postinstall =
      "node -e \"require('node:fs').writeFileSync('ROOT_RAN', 'yes')\"";
    manifest.dependencies = { 'dep-a': 'file:./dep-a' };
    const postinstall = (marker) => {
      const code = `require("node:fs").writeFileSync(${JSON.stringify(join(dir, marker))}, "yes")`;
      return `node -e '${code.replaceAll("'", "'\\''")}'`;
    };
    mkdirSync(join(dir, 'dep-a'));
    mkdirSync(join(dir, 'dep-b'));
    writeFileSync(
      join(dir, 'dep-a/package.json'),
      JSON.stringify({
        name: 'dep-a',
        version: '1.0.0',
        scripts: { postinstall: postinstall('DEP_A_RAN') },
        dependencies: { 'dep-b': 'file:../dep-b' },
      }),
    );
    writeFileSync(
      join(dir, 'dep-b/package.json'),
      JSON.stringify({
        name: 'dep-b',
        version: '1.0.0',
        scripts: { postinstall: postinstall('DEP_B_RAN') },
      }),
    );
    writeFileSync(
      join(dir, '.pnpmfile.cjs'),
      "module.exports = { hooks: { readPackage(pkg) { require('node:fs').writeFileSync(require('node:path').join(__dirname, 'HOOK_RAN'), 'yes'); return pkg; } } };\n",
    );
  }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest, null, 2));
  const home = join(temp, `${name}-home`);
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^(npm|pnpm)_config_/i.test(key)) delete env[key];
  Object.assign(env, {
    HOME: home,
    XDG_DATA_HOME: join(home, 'data'),
    XDG_CONFIG_HOME: join(home, 'config'),
    XDG_CACHE_HOME: join(home, 'cache'),
    PNPM_CONFIG_HOME: join(home, 'pnpm-config'),
    NETSPAN_TOOLCHAIN_DIR: toolchainDir,
    pnpm_config_manage_package_manager_versions: 'false',
    pnpm_config_pm_on_fail: 'error',
  });
  for (const path of [
    home,
    env.XDG_DATA_HOME,
    env.XDG_CONFIG_HOME,
    env.XDG_CACHE_HOME,
    env.PNPM_CONFIG_HOME,
  ])
    mkdirSync(path, { recursive: true });
  return { dir, home, env };
};
const runner = (fixtureRepo, operation) =>
  run(process.execPath, [join(fixtureRepo.dir, 'scripts/toolchain.mjs'), operation], {
    cwd: fixtureRepo.dir,
    env: fixtureRepo.env,
  });
const success = (result, message) =>
  assert.equal(result.status, 0, `${message}: ${result.stdout}\n${result.stderr}`);
try {
  const positive = fixture('positive', true);
  success(
    run(binary, ['install', '--dangerously-allow-all-builds'], {
      cwd: positive.dir,
      env: positive.env,
    }),
    'direct install positive control',
  );
  for (const marker of ['ROOT_RAN', 'HOOK_RAN', 'DEP_A_RAN', 'DEP_B_RAN'])
    assert.ok(existsSync(join(positive.dir, marker)), `positive control did not write ${marker}`);
  const suppressed = fixture('suppressed', true);
  success(runner(suppressed, 'install'), 'controlled install');
  for (const marker of ['ROOT_RAN', 'HOOK_RAN', 'DEP_A_RAN', 'DEP_B_RAN'])
    assert.equal(
      existsSync(join(suppressed.dir, marker)),
      false,
      `controlled install wrote ${marker}`,
    );

  const frozen = fixture('frozen');
  const lockPath = join(frozen.dir, 'pnpm-lock.yaml');
  let result = runner(frozen, 'install:frozen');
  assert.notEqual(result.status, 0, 'frozen install accepted a missing lock');
  // The packageManager pin requires packageManagerDependencies to be recorded in the lockfile.
  assert.match(
    `${result.stderr}\n${result.stdout}`,
    /ERR_PNPM_FROZEN_LOCKFILE_WITH_OUTDATED_LOCKFILE/,
    'missing lock diagnostic',
  );
  assert.equal(existsSync(lockPath), false, 'frozen install created a lock');
  success(runner(frozen, 'install'), 'lock creation');
  assert.ok(existsSync(lockPath), 'install did not create a lock');
  const manifestPath = join(frozen.dir, 'package.json');
  const original = readFileSync(manifestPath, 'utf8');
  const changed = JSON.parse(original);
  changed.dependencies = { bogus: 'file:./missing-local-dep' };
  writeFileSync(manifestPath, JSON.stringify(changed));
  result = runner(frozen, 'install:frozen');
  assert.notEqual(result.status, 0, 'frozen install accepted a drifted manifest');
  assert.match(
    `${result.stderr}\n${result.stdout}`,
    /ERR_PNPM_OUTDATED_LOCKFILE/,
    'drifted lock diagnostic',
  );
  writeFileSync(manifestPath, original);
  success(runner(frozen, 'install:frozen'), 'matching frozen install');

  const mismatch = fixture('mismatch');
  const mismatchPath = join(mismatch.dir, 'package.json');
  const wrong = JSON.parse(readFileSync(mismatchPath, 'utf8'));
  wrong.packageManager = 'pnpm@0.0.0+sha512.bad';
  writeFileSync(mismatchPath, JSON.stringify(wrong));
  result = runner(mismatch, 'install');
  assert.notEqual(result.status, 0, 'mismatched packageManager accepted');
  assert.match(result.stderr, /packageManager mismatch/, 'identity rejection diagnostic');
  assert.equal(
    existsSync(join(mismatch.dir, 'pnpm-lock.yaml')),
    false,
    'identity rejection created a lock',
  );

  const fake = fixture('fake-path');
  const fakeBin = join(temp, 'fake-bin');
  mkdirSync(fakeBin);
  for (const name of ['pnpm', 'corepack']) {
    writeFileSync(
      join(fakeBin, name),
      `#!/bin/sh\nprintf ran > '${join(temp, `FAKE_${name.toUpperCase()}_RAN`)}'\nexit 1\n`,
      { mode: 0o755 },
    );
  }
  fake.env.PATH = `${fakeBin}:${process.env.PATH}`;
  success(runner(fake, 'install'), 'install with fake PATH');
  assert.ok(
    existsSync(join(fake.dir, 'pnpm-lock.yaml')),
    'install with fake PATH did not create a lock',
  );
  for (const name of ['PNPM', 'COREPACK'])
    assert.equal(existsSync(join(temp, `FAKE_${name}_RAN`)), false, `fake ${name} ran`);

  let configPath;
  const hostile = {
    ...fake.env,
    npm_config_userconfig: '/hostile',
    PNPM_CONFIG_BAD: 'bad',
    PnPm_CoNfIg_other: 'bad',
  };
  const code = installPnpm({
    root: fake.dir,
    binary,
    nowEnv: hostile,
    spawnImpl: (cmd, args, options) => {
      assert.equal(cmd, binary, 'install did not use the supplied absolute binary');
      assert.deepEqual(args, ['install', '--ignore-scripts', '--ignore-pnpmfile']);
      assert.equal(options.cwd, fake.dir);
      assert.equal(options.stdio, 'inherit');
      assert.equal(options.detached, undefined, 'install detached from the runner process group');
      configPath = options.env.NPM_CONFIG_USERCONFIG;
      assert.equal(
        readFileSync(configPath, 'utf8'),
        'registry=https://registry.npmjs.org/\n',
        'user config must contain only the no-auth registry',
      );
      const configKeys = Object.keys(options.env)
        .filter((key) => /^(npm|pnpm)_config_/i.test(key))
        .sort();
      assert.deepEqual(
        configKeys,
        [
          'NPM_CONFIG_USERCONFIG',
          'PNPM_CONFIG_HOME',
          'pnpm_config_manage_package_manager_versions',
          'pnpm_config_pm_on_fail',
        ].sort(),
        'ambient configuration was not stripped',
      );
      assert.equal(options.env.pnpm_config_manage_package_manager_versions, 'false');
      assert.equal(options.env.pnpm_config_pm_on_fail, 'error');
      for (const key of ['PATH', 'HOME', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'PNPM_CONFIG_HOME'])
        assert.equal(options.env[key], hostile[key], `${key} was not preserved`);
      return { status: 0, signal: null };
    },
  });
  assert.equal(code, 0);
  assert.equal(existsSync(configPath), false, 'temporary user config was not removed');
  console.log('Install policy checks passed');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
