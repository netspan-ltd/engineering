import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  assertPackageManagerIdentity,
  getVerifiedPnpm,
  resolveToolchainDir,
} from './check-toolchain.mjs';
import { installPnpm } from './install-pnpm.mjs';
import {
  readLockDocuments,
  readVerifiedWrapper,
  readWrapperPin,
  wrapperArchivePath,
} from './lib/install-policy-pnpm.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const toolchainDir = resolveToolchainDir();
assertPackageManagerIdentity();
const binary = getVerifiedPnpm(toolchainDir);
const storeRoot = process.env.NETSPAN_INSTALL_POLICY_STORE;
assert.ok(storeRoot, 'Set NETSPAN_INSTALL_POLICY_STORE to the provisioned install-policy store');
const pin = readWrapperPin(root);
const archivePath = wrapperArchivePath(resolve(storeRoot), pin);
const wrapper = readVerifiedWrapper(archivePath, pin);
const provisionedEntries = readdirSync(dirname(archivePath)).sort();
const cache = join(homedir(), '.cache');
mkdirSync(cache, { recursive: true });
const temp = mkdtempSync(join(cache, 'install-policy-'));
const run = (command, args, options) => {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  if (result.error) throw result.error;
  return result;
};
const success = (result, message) =>
  assert.equal(result.status, 0, `${message}: ${result.stdout}\n${result.stderr}`);

function seedOfflineStore(home, env, storeDir) {
  const archive = join(home, pin.filename);
  writeFileSync(archive, wrapper.bytes, { mode: 0o400 });
  success(
    run(binary, ['store', 'add', `file:${archive}`], {
      cwd: home,
      env: {
        ...env,
        pnpm_config_offline: 'true',
        pnpm_config_store_dir: storeDir,
        pnpm_config_ignore_scripts: 'true',
        pnpm_config_ignore_pnpmfile: 'true',
      },
    }),
    'seed isolated pnpm store from verified wrapper',
  );

  // pnpm 12's indexed metadata cache. Each packument exposes only the version
  // and resolution already approved in the package-manager lock document.
  const cacheDir = join(env.XDG_CACHE_HOME, 'pnpm', 'v12');
  for (const { manifest, publishedAt } of wrapper.manifests) {
    const body = JSON.stringify(manifest);
    const header = '{}';
    const index = JSON.stringify({
      name: manifest.name,
      distTags: {},
      time: { [manifest.version]: publishedAt },
      versions: [[manifest.version, 0, Buffer.byteLength(body)]],
    });
    const sizes = `${Buffer.byteLength(header)} ${Buffer.byteLength(index)}`;
    const record = `pnpm-meta-v1 ${sizes}\n${header}${index}${body}`;
    for (const kind of ['metadata', 'metadata-full', 'metadata-full-filtered']) {
      const path = join(cacheDir, kind, 'https%3A+registry.npmjs.org', `${manifest.name}.jsonl`);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, record);
    }
  }
}

const fixture = (name, withDependency = false, { sourceEnv = process.env, seed = true } = {}) => {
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
  const globalConfig = join(home, 'global.npmrc');
  const env = {
    PATH: sourceEnv.PATH,
    HOME: home,
    XDG_DATA_HOME: join(home, 'data'),
    XDG_CONFIG_HOME: join(home, 'config'),
    XDG_CACHE_HOME: join(home, 'cache'),
    PNPM_HOME: join(home, 'pnpm'),
    PNPM_CONFIG_HOME: join(home, 'pnpm-config'),
    NETSPAN_TOOLCHAIN_DIR: toolchainDir,
    NPM_CONFIG_USERCONFIG: join(home, 'user.npmrc'),
    NPM_CONFIG_GLOBALCONFIG: globalConfig,
    pnpm_config_globalconfig: globalConfig,
    pnpm_config_manage_package_manager_versions: 'false',
    pnpm_config_pm_on_fail: 'error',
  };
  for (const path of [
    home,
    env.XDG_DATA_HOME,
    env.XDG_CONFIG_HOME,
    env.XDG_CACHE_HOME,
    env.PNPM_HOME,
    env.PNPM_CONFIG_HOME,
  ])
    mkdirSync(path, { recursive: true });
  writeFileSync(env.NPM_CONFIG_USERCONFIG, '');
  writeFileSync(env.NPM_CONFIG_GLOBALCONFIG, '');
  const storeDir = join(home, 'store');
  const workspacePath = join(dir, 'pnpm-workspace.yaml');
  writeFileSync(
    workspacePath,
    `${readFileSync(workspacePath, 'utf8').trimEnd()}\n` +
      `offline: true\nstoreDir: ${JSON.stringify(storeDir)}\n` +
      'verifyStoreIntegrity: true\nvirtualStoreDir: node_modules/.pnpm\n',
  );
  if (seed) seedOfflineStore(home, env, storeDir);
  return { dir, home, env };
};
const runner = (fixtureRepo, operation, env = fixtureRepo.env) =>
  run(process.execPath, [join(fixtureRepo.dir, 'scripts/toolchain.mjs'), operation], {
    cwd: fixtureRepo.dir,
    env,
  });
function assertWrapperLock(dir) {
  const [actual] = readLockDocuments(join(dir, 'pnpm-lock.yaml'));
  assert.deepEqual(
    actual.importers['.'].packageManagerDependencies,
    pin.lock.importers['.'].packageManagerDependencies,
    'fixture changed the package-manager dependency pin',
  );
  assert.deepEqual(
    actual.packages,
    pin.lock.packages,
    'fixture changed package-manager resolutions',
  );
  assert.deepEqual(
    actual.snapshots,
    pin.lock.snapshots,
    'fixture changed package-manager snapshots',
  );
}

try {
  const positive = fixture('positive', true);
  success(
    run(binary, ['install', '--offline', '--dangerously-allow-all-builds'], {
      cwd: positive.dir,
      env: positive.env,
    }),
    'direct install positive control',
  );
  for (const marker of ['ROOT_RAN', 'HOOK_RAN', 'DEP_A_RAN', 'DEP_B_RAN'])
    assert.ok(existsSync(join(positive.dir, marker)), `positive control did not write ${marker}`);
  assertWrapperLock(positive.dir);
  const suppressed = fixture('suppressed', true);
  success(runner(suppressed, 'install'), 'controlled install');
  assertWrapperLock(suppressed.dir);
  assert.ok(
    existsSync(join(suppressed.dir, 'node_modules', 'dep-a', 'package.json')),
    'controlled install did not install the local dependency',
  );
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
  assertWrapperLock(frozen.dir);
  const frozenLock = readFileSync(lockPath);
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
  assert.deepEqual(readFileSync(lockPath), frozenLock, 'frozen install rewrote the lock');

  const unseeded = fixture('unseeded', false, { seed: false });
  result = runner(unseeded, 'install');
  assert.notEqual(result.status, 0, 'unseeded offline install succeeded');
  const unseededOutput = `${result.stderr}\n${result.stdout}`;
  assert.match(
    unseededOutput,
    /ERR_PNPM_BAD_CONFIG_DEP|ERR_PNPM_NO_OFFLINE_META|not cached for offline resolution|metadata[^\n]*offline/i,
    'unseeded offline install must fail because required provisioning input is unavailable',
  );
  assert.equal(
    existsSync(join(unseeded.dir, 'pnpm-lock.yaml')),
    false,
    'unseeded offline install created a lock',
  );

  const staleStore = join(temp, 'stale-store');
  const stalePath = wrapperArchivePath(staleStore, pin);
  mkdirSync(dirname(stalePath), { recursive: true });
  assert.throws(() => readVerifiedWrapper(stalePath, pin), /Cannot read provisioned pnpm wrapper/);
  writeFileSync(join(dirname(stalePath), 'pnpm-0.0.0.tgz'), wrapper.bytes);
  assert.throws(() => readVerifiedWrapper(stalePath, pin), /Cannot read provisioned pnpm wrapper/);
  writeFileSync(stalePath, Buffer.concat([wrapper.bytes, Buffer.from([0])]));
  assert.throws(() => readVerifiedWrapper(stalePath, pin), /wrapper integrity mismatch/);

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

  const hostileHome = join(temp, 'hostile-home');
  mkdirSync(hostileHome);
  const hostileConfig = join(hostileHome, '.npmrc');
  const hostileGlobal = join(hostileHome, 'global.npmrc');
  const hostileRegistry = 'http://127.0.0.1:1/';
  writeFileSync(hostileConfig, `registry=${hostileRegistry}\n//127.0.0.1:1/:_authToken=fake\n`);
  writeFileSync(hostileGlobal, `registry=${hostileRegistry}\nlockfile-only=true\n`);
  writeFileSync(join(hostileHome, 'config.yaml'), 'minimumReleaseAge: 98765\n');
  const sourceEnv = {
    HOME: hostileHome,
    XDG_CONFIG_HOME: hostileHome,
    XDG_CACHE_HOME: hostileHome,
    XDG_DATA_HOME: hostileHome,
    PNPM_HOME: hostileHome,
    PNPM_CONFIG_HOME: hostileHome,
    NPM_CONFIG_GLOBALCONFIG: hostileGlobal,
    pnpm_config_globalconfig: hostileGlobal,
    NPM_CONFIG_USERCONFIG: hostileConfig,
    NPM_TOKEN: 'fake',
    NODE_AUTH_TOKEN: 'fake',
    NODE_OPTIONS: '--unknown-host-option',
    pnpm_config_offline: 'false',
    PATH: process.env.PATH,
  };
  const isolated = fixture('isolated', true, { sourceEnv });
  // Establish that pnpm sees the hostile settings when given the inherited environment.
  const config = (key, env, cwd = isolated.home) => {
    const report = run(binary, ['config', 'get', key], { cwd, env });
    success(report, `read effective pnpm ${key}`);
    return report.stdout.trim();
  };
  const hostileProbe = { ...sourceEnv, pnpm_config_pm_on_fail: 'error' };
  delete hostileProbe.NODE_OPTIONS;
  assert.equal(config('minimumReleaseAge', hostileProbe), '98765');
  assert.equal(config('registry', hostileProbe), hostileRegistry);
  // Select the hostile global file explicitly through pnpm's npmrc reader.
  assert.equal(
    config('registry', { ...isolated.env, NPM_CONFIG_USERCONFIG: hostileGlobal }),
    hostileRegistry,
    'direct pnpm did not read the explicitly selected hostile global npmrc',
  );
  assert.notEqual(config('minimumReleaseAge', isolated.env), '98765');
  assert.equal(config('registry', isolated.env), 'https://registry.npmjs.org/');

  const inherited = run(
    process.execPath,
    [
      '-p',
      'JSON.stringify([process.env.HOME, process.env.NPM_TOKEN, process.env.NODE_AUTH_TOKEN])',
    ],
    { cwd: isolated.dir, env: isolated.env },
  );
  success(inherited, 'spawn with isolated fixture environment');
  assert.deepEqual(JSON.parse(inherited.stdout), [isolated.home, null, null]);

  // Give both installs the same hostile config paths to exercise the runner's isolation.
  const hostileInstallEnv = {
    ...isolated.env,
    NPM_CONFIG_USERCONFIG: hostileConfig,
    NPM_CONFIG_GLOBALCONFIG: hostileGlobal,
    pnpm_config_globalconfig: hostileGlobal,
    pnpm_config_lockfile_only: 'true',
  };
  assert.equal(
    config('registry', hostileInstallEnv, isolated.dir),
    hostileRegistry,
    'direct pnpm did not read the hostile user npmrc in the install fixture',
  );
  result = run(binary, ['install', '--ignore-scripts', '--ignore-pnpmfile'], {
    cwd: isolated.dir,
    env: hostileInstallEnv,
  });
  assert.notEqual(result.status, 0, 'direct install accepted the hostile registry');
  assert.match(
    `${result.stderr}\n${result.stdout}`,
    /ERR_PNPM_BAD_CONFIG_DEP|ERR_PNPM_NO_OFFLINE_META/,
    'direct install did not fail on offline resolution at the hostile registry',
  );
  assert.equal(
    existsSync(join(isolated.dir, 'pnpm-lock.yaml')),
    false,
    'direct install with hostile configuration created a lock',
  );
  success(
    runner(isolated, 'install', hostileInstallEnv),
    'install with hostile inherited npm configuration',
  );
  assertWrapperLock(isolated.dir);
  assert.ok(
    existsSync(join(isolated.dir, 'node_modules', 'dep-a', 'package.json')),
    'hostile install configuration prevented the actual install',
  );

  let configPath;
  const hostile = {
    ...hostileInstallEnv,
    npm_config_userconfig: hostileConfig,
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
          'NPM_CONFIG_GLOBALCONFIG',
          'PNPM_CONFIG_HOME',
          'pnpm_config_globalconfig',
          'pnpm_config_manage_package_manager_versions',
          'pnpm_config_pm_on_fail',
        ].sort(),
        'ambient configuration was not stripped',
      );
      const globalConfig = options.env.NPM_CONFIG_GLOBALCONFIG;
      assert.equal(dirname(globalConfig), dirname(configPath));
      assert.equal(options.env.pnpm_config_globalconfig, globalConfig);
      assert.equal(
        readFileSync(globalConfig, 'utf8'),
        '',
        'spawn must use the isolated empty global npmrc',
      );
      assert.equal(config('registry', options.env), 'https://registry.npmjs.org/');
      assert.notEqual(config('lockfile-only', options.env), 'true');
      assert.equal(options.env.pnpm_config_manage_package_manager_versions, 'false');
      assert.equal(options.env.pnpm_config_pm_on_fail, 'error');
      for (const key of ['PATH', 'HOME', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'PNPM_CONFIG_HOME'])
        assert.equal(options.env[key], hostile[key], `${key} was not preserved`);
      return { status: 0, signal: null };
    },
  });
  assert.equal(code, 0);
  assert.equal(existsSync(configPath), false, 'temporary user config was not removed');
  assert.deepEqual(
    readdirSync(dirname(archivePath)).sort(),
    provisionedEntries,
    'fixture changed provisioned store entries',
  );
  const after = lstatSync(archivePath);
  for (const field of ['dev', 'ino', 'mode', 'size', 'mtimeMs', 'ctimeMs'])
    assert.equal(after[field], wrapper.status[field], `provisioned archive changed ${field}`);
  assert.deepEqual(readFileSync(archivePath), wrapper.bytes, 'fixture changed provisioned archive');
  console.log('Install policy checks passed');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
