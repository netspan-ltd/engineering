import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildProbeEnv,
  checkNodeVersion,
  checkNpmVersion,
  checkPnpmVersion,
  checkToolchain,
  createProbeCwd,
  getVerifiedPnpm,
  resolvePnpmBinaryPath,
  resolveToolchainDir,
  verifyPnpmBinary,
} from './check-toolchain.mjs';
import { provisionPnpm } from './provision-pnpm.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const lock = JSON.parse(readFileSync(join(root, 'toolchain.lock.json'), 'utf8'));
const platform = `${process.platform}-${process.arch}`;
const good = getVerifiedPnpm(resolveToolchainDir());
const cache = join(homedir(), '.cache');
mkdirSync(cache, { recursive: true });
const temp = mkdtempSync(join(cache, 'toolchain-integrity-'));
const run = (cmd, args, opts = {}) => {
  const result = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (result.error) throw result.error;
  return result;
};
const hash = (file, algorithm, encoding) =>
  createHash(algorithm).update(readFileSync(file)).digest(encoding);
const put = (dir, source) => {
  const path = resolvePnpmBinaryPath(dir);
  mkdirSync(dirname(path), { recursive: true });
  copyFileSync(source, path);
  chmodSync(path, 0o755);
  return path;
};
// Nested runner tests retain the real runner and verifier, but replace this suite
// in the temporary copy to prevent verify recursively invoking itself.
const fixture = (dir) => {
  mkdirSync(dir, { recursive: true });
  cpSync(join(root, 'scripts'), join(dir, 'scripts'), { recursive: true });
  for (const f of ['package.json', 'toolchain.lock.json', '.nvmrc', 'pnpm-workspace.yaml'])
    copyFileSync(join(root, f), join(dir, f));
  writeFileSync(
    join(dir, 'scripts/check-toolchain-integrity.mjs'),
    '// Nested integrity suite intentionally omitted.\n',
  );
  return dir;
};
const runner = (dir, args, env = {}) =>
  run(process.execPath, [join(dir, 'scripts/toolchain.mjs'), ...args], {
    cwd: dir,
    env: { ...process.env, ...env },
  });
try {
  const repo = fixture(join(temp, 'repo'));
  const valid = join(temp, 'valid');
  put(valid, good);
  const env = { NETSPAN_TOOLCHAIN_DIR: valid };
  assert.equal(runner(repo, ['verify'], env).status, 0);
  for (const alias of ['verify:toolchain', 'provision']) {
    const result = run('npm', ['run', alias], { cwd: repo, env: { ...process.env, ...env } });
    assert.equal(result.status, 0, `${alias}: ${result.stdout}\n${result.stderr}`);
  }
  const nodePinRepo = fixture(join(temp, 'wrong-node-pin'));
  writeFileSync(join(nodePinRepo, '.nvmrc'), '0.0.0\n');
  const wrongNode = runner(nodePinRepo, ['verify'], env);
  assert.notEqual(wrongNode.status, 0);
  assert.match(wrongNode.stderr, /Node version mismatch/);
  assert.notEqual(
    run(process.execPath, [join(repo, 'scripts/check-toolchain.mjs'), '--print-binary', 'extra'], {
      env: { ...process.env, ...env },
    }).status,
    0,
  );
  for (const args of [[], ['unknown'], ['verify', '--version'], ['provision', 'install']]) {
    assert.notEqual(runner(repo, args, env).status, 0, `accepted ${args.join(' ')}`);
  }
  const marker = join(temp, 'executed');
  const evil = join(temp, 'evil');
  writeFileSync(evil, `#!/bin/sh\nprintf executed > '${marker}'\nprintf '12.31.0\\n'\n`, {
    mode: 0o755,
  });
  // Prove the substituted executable would produce the side effect if run.
  assert.equal(run(evil, []).status, 0);
  assert.ok(existsSync(marker));
  rmSync(marker);
  const bad = join(temp, 'bad');
  put(bad, evil);
  const rejected = runner(repo, ['verify'], { NETSPAN_TOOLCHAIN_DIR: bad });
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /digest mismatch/);
  const rejectedPath = run(
    process.execPath,
    [join(repo, 'scripts/check-toolchain.mjs'), '--print-binary'],
    { env: { ...process.env, NETSPAN_TOOLCHAIN_DIR: bad } },
  );
  assert.notEqual(rejectedPath.status, 0);
  assert.equal(rejectedPath.stdout.trim(), '');
  assert.match(rejectedPath.stderr, /digest mismatch/);
  assert.equal(existsSync(marker), false, 'unverified binary executed');
  assert.equal(checkNpmVersion(lock.npm), true);
  assert.throws(() => checkNpmVersion('0.0.0'), /mismatch/);
  assert.equal(checkPnpmVersion(lock.pnpm), true);
  assert.throws(() => checkPnpmVersion('0.0.0'), /mismatch/);
  assert.equal(checkNodeVersion(process.version, process.version.slice(1)), true);
  assert.throws(() => checkNodeVersion(process.version, '0.0.0'), /Node version mismatch/);
  assert.throws(() => checkToolchain({ expectedNode: '0.0.0' }), /Node version mismatch/);
  const hostileEnv = {
    PATH: '/test/path',
    pnpm_config_bad: '1',
    PNPM_CONFIG_BAD: '1',
    npm_config_bad: '1',
    PNPM_CONFIG_HOME: '/bad',
    XDG_CONFIG_HOME: '/bad',
  };
  const expectedEnv = {
    HOME: '/safe',
    PATH: '/test/path',
    pnpm_config_pm_on_fail: 'error',
    pnpm_config_manage_package_manager_versions: 'false',
    pnpm_config_globalconfig: '/dev/null',
  };
  assert.deepEqual(buildProbeEnv(hostileEnv, '/safe'), expectedEnv);
  const probeDir = createProbeCwd();
  try {
    assert.notEqual(probeDir, root);
    assert.equal(statSync(probeDir).mode & 0o077, 0);
  } finally {
    rmSync(probeDir, { recursive: true, force: true });
  }
  const priorDir = process.env.NETSPAN_TOOLCHAIN_DIR;
  const priorHostile = process.env.PNPM_CONFIG_HOME;
  process.env.NETSPAN_TOOLCHAIN_DIR = valid;
  process.env.PNPM_CONFIG_HOME = '/hostile';
  try {
    const probe = (binary, args, options) => {
      assert.equal(binary, resolvePnpmBinaryPath(valid));
      assert.deepEqual(args, ['--version']);
      assert.notEqual(options.cwd, root);
      assert.equal(statSync(options.cwd).mode & 0o077, 0);
      assert.deepEqual(options.env, buildProbeEnv(process.env, options.cwd));
      return '0.0.0\n';
    };
    assert.throws(() => checkToolchain({ probe }), /pnpm version mismatch/);
  } finally {
    if (priorDir === undefined) delete process.env.NETSPAN_TOOLCHAIN_DIR;
    else process.env.NETSPAN_TOOLCHAIN_DIR = priorDir;
    if (priorHostile === undefined) delete process.env.PNPM_CONFIG_HOME;
    else process.env.PNPM_CONFIG_HOME = priorHostile;
  }
  const fakeBin = join(temp, 'fake-bin');
  mkdirSync(fakeBin);
  writeFileSync(join(fakeBin, 'npm'), '#!/bin/sh\nprintf "0.0.0\\n"\n', { mode: 0o755 });
  const wrongNpm = runner(repo, ['verify'], { ...env, PATH: `${fakeBin}:${process.env.PATH}` });
  assert.notEqual(wrongNpm.status, 0);
  assert.match(wrongNpm.stderr, /npm version mismatch/);
  assert.throws(
    () => verifyPnpmBinary(valid, lock, 'unsupported-platform'),
    /Unsupported platform/,
  );
  assert.throws(
    () => verifyPnpmBinary(valid, { ...lock, pnpmNativeSha256: { [platform]: '0'.repeat(64) } }),
    /digest mismatch/,
  );
  assert.throws(() => verifyPnpmBinary(join(temp, 'missing')), /Cannot read/);
  assert.throws(
    () => provisionPnpm({ toolchainDir: valid, platform: 'unsupported-platform' }),
    /Unsupported platform/,
  );
  const manifestPath = join(repo, 'package.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  for (const change of [
    (m) => {
      m.packageManager = 'pnpm@0.0.0+sha512.bad';
    },
    (m) => {
      m.packageManager =
        lock.packageManager.slice(0, -1) + (lock.packageManager.endsWith('0') ? '1' : '0');
    },
    (m) => {
      m.devEngines = { packageManager: { name: 'pnpm', version: '0.0.0' } };
    },
  ]) {
    const changed = structuredClone(manifest);
    change(changed);
    writeFileSync(manifestPath, JSON.stringify(changed));
    const result = runner(repo, ['verify'], env);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /packageManager mismatch/);
  }
  for (const engine of ['node', 'pnpm']) {
    const changed = structuredClone(manifest);
    changed.engines[engine] = '0.0.0';
    writeFileSync(manifestPath, JSON.stringify(changed));
    const result = runner(repo, ['verify'], env);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, new RegExp(`engines\\.${engine} mismatch`));
  }
  const noEngines = structuredClone(manifest);
  delete noEngines.engines;
  writeFileSync(manifestPath, JSON.stringify(noEngines));
  assert.equal(runner(repo, ['verify'], env).status, 0);
  writeFileSync(manifestPath, JSON.stringify(manifest));
  const stage = join(temp, 'stage');
  mkdirSync(join(stage, 'package'), { recursive: true });
  copyFileSync(good, join(stage, 'package/pnpm'));
  const tarball = join(temp, 'good.tgz');
  execFileSync('tar', ['-czf', tarball, '-C', stage, 'package/pnpm']);
  const testLock = {
    ...lock,
    pnpmExeTarballIntegrity: { [platform]: `sha512-${hash(tarball, 'sha512', 'base64')}` },
  };
  // Exercise the actual download branch offline using only the staged verified binary.
  const packBin = join(temp, 'pack-bin');
  mkdirSync(packBin);
  const packLog = join(temp, 'pack-log');
  const configLog = join(temp, 'pack-config');
  writeFileSync(
    join(packBin, 'npm'),
    `#!/bin/sh
[ "$#" -eq 6 ] && [ "$1" = pack ] && [ "$2" = "$EXPECTED_PACKAGE" ] && [ "$3" = --pack-destination ] && [ "$5" = --silent ] && [ "$6" = --ignore-scripts ] || exit 2
printf '%s\n' "$@" > "$PACK_LOG"
[ "$NPM_CONFIG_USERCONFIG" = "$PWD/noauth.npmrc" ] || exit 3
cp "$NPM_CONFIG_USERCONFIG" "$CONFIG_LOG" || exit 4
cp "$STAGED_TARBALL" "$4/staged.tgz" || exit 5
printf 'staged.tgz\n'
`,
    { mode: 0o755 },
  );
  const packEnv = {
    ...process.env,
    PATH: `${packBin}:${process.env.PATH}`,
    STAGED_TARBALL: tarball,
    PACK_LOG: packLog,
    CONFIG_LOG: configLog,
    EXPECTED_PACKAGE: `${lock.pnpmExeNpmPackage}.${platform}@${lock.pnpm}`,
  };
  const downloadRepo = fixture(join(temp, 'download-repo'));
  writeFileSync(join(downloadRepo, 'toolchain.lock.json'), JSON.stringify(testLock));
  const downloadDir = join(temp, 'download-cold');
  const provisionEntry = (dir, extra = {}) =>
    run(process.execPath, [join(downloadRepo, 'scripts/provision-pnpm.mjs')], {
      cwd: downloadRepo,
      env: { ...packEnv, NETSPAN_TOOLCHAIN_DIR: dir, ...extra },
    });
  const downloaded = provisionEntry(downloadDir);
  assert.equal(downloaded.status, 0, downloaded.stderr);
  assert.equal(downloaded.stdout.trim(), resolvePnpmBinaryPath(downloadDir));
  assert.equal(verifyPnpmBinary(downloadDir), resolvePnpmBinaryPath(downloadDir));
  assert.match(readFileSync(packLog, 'utf8'), /(?:^|\n)--ignore-scripts(?:\n|$)/);
  assert.equal(readFileSync(configLog, 'utf8'), 'registry=https://registry.npmjs.org/\n');
  const wrongTarballLock = {
    ...testLock,
    pnpmExeTarballIntegrity: { [platform]: `sha512-${'0'.repeat(88)}` },
  };
  writeFileSync(join(downloadRepo, 'toolchain.lock.json'), JSON.stringify(wrongTarballLock));
  const rejectedDownload = provisionEntry(join(temp, 'download-bad-tar'));
  assert.notEqual(rejectedDownload.status, 0);
  assert.match(rejectedDownload.stderr, /tarball integrity mismatch/);
  const wrongBinaryLock = { ...testLock, pnpmNativeSha256: { [platform]: '0'.repeat(64) } };
  writeFileSync(join(downloadRepo, 'toolchain.lock.json'), JSON.stringify(wrongBinaryLock));
  const rejectedBinary = provisionEntry(join(temp, 'download-bad-binary'));
  assert.notEqual(rejectedBinary.status, 0);
  assert.match(rejectedBinary.stderr, /binary digest mismatch/i);
  const cold = join(temp, 'cold');
  assert.equal(
    provisionPnpm({ toolchainDir: cold, lock: testLock, sourceTarball: tarball }),
    resolvePnpmBinaryPath(cold),
  );
  assert.equal(verifyPnpmBinary(cold), resolvePnpmBinaryPath(cold));
  assert.equal(
    provisionPnpm({ toolchainDir: cold, lock: testLock, sourceTarball: join(temp, 'absent') }),
    resolvePnpmBinaryPath(cold),
  );
  chmodSync(resolvePnpmBinaryPath(cold), 0o644);
  assert.equal(
    provisionPnpm({ toolchainDir: cold, lock: testLock, sourceTarball: join(temp, 'absent') }),
    resolvePnpmBinaryPath(cold),
  );
  assert.equal(statSync(resolvePnpmBinaryPath(cold)).mode & 0o777, 0o755);
  copyFileSync(evil, resolvePnpmBinaryPath(cold));
  assert.throws(
    () => provisionPnpm({ toolchainDir: cold, lock: testLock, sourceBinary: evil }),
    /digest mismatch/,
  );
  assert.equal(existsSync(marker), false);
  const badTar = join(temp, 'bad.tgz');
  writeFileSync(badTar, 'bad');
  assert.throws(
    () =>
      provisionPnpm({ toolchainDir: join(temp, 'bad-tar'), lock: testLock, sourceTarball: badTar }),
    /integrity mismatch/,
  );
  assert.equal(existsSync(resolvePnpmBinaryPath(join(temp, 'bad-tar'))), false);
  copyFileSync(evil, join(stage, 'package/pnpm'));
  const evilTar = join(temp, 'evil.tgz');
  execFileSync('tar', ['-czf', evilTar, '-C', stage, 'package/pnpm']);
  const evilLock = {
    ...lock,
    pnpmExeTarballIntegrity: { [platform]: `sha512-${hash(evilTar, 'sha512', 'base64')}` },
  };
  assert.throws(
    () =>
      provisionPnpm({
        toolchainDir: join(temp, 'bad-extracted'),
        lock: evilLock,
        sourceTarball: evilTar,
      }),
    /digest mismatch/,
  );
  assert.equal(existsSync(resolvePnpmBinaryPath(join(temp, 'bad-extracted'))), false);
  assert.equal(existsSync(marker), false);

  // Each config home and ~/.npmrc has a plain-pnpm positive control. The
  // pnpm --version is inert to these settings; the structural assertions above
  // discriminate isolation, while this control proves ambient config is real.
  for (const location of ['pnpm', 'xdg', 'home']) {
    const base = join(temp, location);
    const home = join(base, 'home');
    const xdg = join(base, 'xdg');
    const pnpmHome = join(base, 'pnpm');
    const config =
      location === 'pnpm'
        ? pnpmHome
        : location === 'xdg'
          ? join(xdg, 'pnpm')
          : join(home, '.config/pnpm');
    mkdirSync(config, { recursive: true });
    mkdirSync(home, { recursive: true });
    writeFileSync(join(config, 'config.yaml'), 'minimumReleaseAge: 98765\n');
    writeFileSync(join(home, '.npmrc'), 'registry=https://hostile.invalid/\n');
    const hostile = {
      HOME: home,
      PATH: process.env.PATH,
      NETSPAN_TOOLCHAIN_DIR: valid,
      pnpm_config_pm_on_fail: 'error',
    };
    if (location === 'pnpm') hostile.PNPM_CONFIG_HOME = pnpmHome;
    if (location !== 'home') hostile.XDG_CONFIG_HOME = xdg;
    const plain = run(good, ['config', 'get', 'minimumReleaseAge'], { cwd: temp, env: hostile });
    assert.equal(plain.status, 0, plain.stderr);
    assert.equal(plain.stdout.trim(), '98765');
    const registry = run(good, ['config', 'get', 'registry'], { cwd: temp, env: hostile });
    assert.equal(registry.status, 0, registry.stderr);
    assert.equal(registry.stdout.trim(), 'https://hostile.invalid/');
    for (const key of [
      'pnpm_config_pm_on_fail',
      'PNPM_CONFIG_PM_ON_FAIL',
      'PnPm_CoNfIg_Pm_On_Fail',
    ])
      hostile[key] = 'hostile';
    hostile.pnpm_config_manage_package_manager_versions = 'true';
    hostile.PNPM_CONFIG_MANAGE_PACKAGE_MANAGER_VERSIONS = 'true';
    const safe = runner(repo, ['verify'], hostile);
    assert.equal(safe.status, 0, `${safe.stdout}\n${safe.stderr}`);
  }
  for (const key of ['pnpm_config_minimum_release_age', 'PNPM_CONFIG_MINIMUM_RELEASE_AGE']) {
    const plain = run(good, ['config', 'get', 'minimumReleaseAge'], {
      cwd: temp,
      env: { HOME: temp, PATH: process.env.PATH, [key]: '98765' },
    });
    assert.equal(plain.status, 0, plain.stderr);
    assert.equal(plain.stdout.trim(), '98765');
  }

  // The real runner propagates a child's precise status and forwards signals.
  const controlled = fixture(join(temp, 'controlled'));
  const check = join(controlled, 'scripts/check-toolchain.mjs');
  const wiring = join(temp, 'wiring');
  for (const script of ['check-toolchain.mjs', 'check-toolchain-integrity.mjs']) {
    writeFileSync(
      join(controlled, 'scripts', script),
      `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(wiring)}, ${JSON.stringify(script + '\n')});\n`,
    );
  }
  assert.equal(runner(controlled, ['verify']).status, 0);
  assert.deepEqual(readFileSync(wiring, 'utf8').trim().split('\n'), [
    'check-toolchain.mjs',
    'check-toolchain-integrity.mjs',
  ]);
  rmSync(wiring);
  writeFileSync(
    join(controlled, 'scripts/provision-pnpm.mjs'),
    `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(wiring)}, 'provision-pnpm.mjs\\n');\n`,
  );
  assert.equal(runner(controlled, ['provision']).status, 0);
  assert.deepEqual(readFileSync(wiring, 'utf8').trim().split('\n'), [
    'provision-pnpm.mjs',
    'check-toolchain.mjs',
  ]);
  writeFileSync(
    join(controlled, 'scripts/check-toolchain-integrity.mjs'),
    '// Nested suite omitted.\n',
  );
  writeFileSync(check, 'process.exit(37);\n');
  assert.equal(runner(controlled, ['verify']).status, 37);
  const ready = join(temp, 'child-ready');
  const ended = join(temp, 'child-ended');
  const grandReady = join(temp, 'grandchild-ready');
  const grandScript = join(controlled, 'scripts/grandchild.mjs');
  writeFileSync(
    grandScript,
    `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(grandReady)}, String(process.pid));\nsetInterval(() => {}, 1000);\n`,
  );
  writeFileSync(
    check,
    `import { writeFileSync } from 'node:fs';\nimport { spawn } from 'node:child_process';\nwriteFileSync(${JSON.stringify(ready)}, String(process.pid));\nconst grand = spawn(process.execPath, [${JSON.stringify(grandScript)}], { stdio: 'ignore' });\nlet cancelled = false;\ngrand.on('exit', () => { if (cancelled) process.exit(0); });\nfor (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGQUIT']) process.on(signal, () => { cancelled = true; writeFileSync(${JSON.stringify(ended)}, signal); if (grand.exitCode !== null || grand.signalCode !== null) process.exit(0); });\nsetInterval(() => {}, 1000);\n`,
  );
  // Record the detached child group synchronously at spawn, including if it never becomes ready.
  const runnerPath = join(controlled, 'scripts/toolchain.mjs');
  const groupFile = join(temp, 'child-group');
  const runnerSource = readFileSync(runnerPath, 'utf8');
  const spawnStatement =
    /\bchild\s*=\s*spawn\(\s*process\.execPath\s*,\s*\[\s*join\(\s*scripts\s*,\s*script\s*,?\s*\)\s*,?\s*\]\s*,\s*\{\s*stdio\s*:\s*'inherit'\s*,\s*detached\s*:\s*true\s*,?\s*\}\s*,?\s*\)\s*;/;
  assert.match(runnerSource, spawnStatement);
  const recordPid = `if (child.pid) writeFileSync(${JSON.stringify(groupFile)}, String(child.pid));`;
  const withPid = runnerSource.replace(spawnStatement, (match) => `${match}\n      ${recordPid}`);
  writeFileSync(runnerPath, `import { writeFileSync } from 'node:fs';\n${withPid}`);
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGQUIT']) {
    rmSync(ready, { force: true });
    rmSync(ended, { force: true });
    rmSync(grandReady, { force: true });
    rmSync(groupFile, { force: true });
    const child = spawn(process.execPath, [runnerPath, 'verify'], {
      stdio: 'ignore',
      detached: true,
    });
    const exit = new Promise((resolveExit, reject) => {
      child.once('error', reject);
      child.once('exit', (code, sig) => resolveExit({ code, sig }));
    });
    const cleanup = () => {
      for (const pid of [
        child.pid,
        ...(existsSync(groupFile) ? [Number(readFileSync(groupFile, 'utf8'))] : []),
      ]) {
        if (pid) {
          try {
            process.kill(-pid, 'SIGKILL');
          } catch (error) {
            if (error.code !== 'ESRCH') throw error;
          }
        }
      }
    };
    let timer;
    let stopped = false;
    let interrupt;
    const interrupted = new Promise((_, reject) => {
      interrupt = (signal) => reject(new Error(`integrity suite interrupted by ${signal}`));
    });
    const handlers = new Map(
      ['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGQUIT'].map((sig) => [sig, () => interrupt(sig)]),
    );
    for (const [sig, handler] of handlers) process.on(sig, handler);
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('cancellation timed out')), 10000);
      });
      const exercise = async () => {
        while (!stopped && (!existsSync(ready) || !existsSync(grandReady)))
          await new Promise((r) => setTimeout(r, 25));
        if (stopped) return;
        child.kill(signal);
        const result = await exit;
        assert.notEqual(result.code, 0);
        assert.equal(readFileSync(ended, 'utf8'), signal);
        for (const file of [ready, grandReady])
          assert.throws(() => process.kill(Number(readFileSync(file, 'utf8')), 0), /ESRCH/);
      };
      await Promise.race([exercise(), timeout, interrupted]);
    } finally {
      stopped = true;
      clearTimeout(timer);
      // Let the runner record and forward to any just-spawned child before forcing cleanup.
      child.kill('SIGTERM');
      let grace;
      try {
        await Promise.race([
          exit.catch(() => {}),
          new Promise((r) => {
            grace = setTimeout(r, 1000);
          }),
        ]);
      } finally {
        clearTimeout(grace);
        cleanup();
        await exit.catch(() => {});
        for (const [sig, handler] of handlers) process.removeListener(sig, handler);
      }
    }
  }
  writeFileSync(runnerPath, runnerSource);
  // The copy has the current worktree's entry points overlaid on a fresh clone;
  // its nested integrity suite is stubbed solely to avoid recursion.
  const clone = join(temp, 'clone');
  execFileSync('git', ['clone', '--quiet', '--no-hardlinks', root, clone]);
  fixture(clone);
  const home = join(temp, 'identity-home');
  mkdirSync(home);
  writeFileSync(join(home, '.gitconfig'), '[user]\n\tname = Toolchain Identity\n');
  const workflowEnv = {
    ...process.env,
    HOME: home,
    NETSPAN_TOOLCHAIN_DIR: valid,
    GIT_CONFIG_NOSYSTEM: '1',
    XDG_CONFIG_HOME: join(temp, 'identity-xdg'),
  };
  const beforeIdentity = run('git', ['config', '--global', 'user.name'], { env: workflowEnv });
  assert.equal(beforeIdentity.stdout.trim(), 'Toolchain Identity');
  const workflow = run(process.execPath, [join(clone, 'scripts/toolchain.mjs'), 'verify'], {
    cwd: clone,
    env: workflowEnv,
  });
  assert.equal(workflow.status, 0, `${workflow.stdout}\n${workflow.stderr}`);
  assert.equal(
    run('git', ['config', '--global', 'user.name'], { env: workflowEnv }).stdout.trim(),
    'Toolchain Identity',
  );
  // Observe HOME and git identity inside a runner child as well.
  writeFileSync(
    check,
    `import { execFileSync } from 'node:child_process';\nif (process.env.HOME !== ${JSON.stringify(home)} || execFileSync('git', ['config', '--global', 'user.name'], {encoding:'utf8'}).trim() !== 'Toolchain Identity') process.exit(1);\n`,
  );
  assert.equal(runner(controlled, ['verify'], workflowEnv).status, 0);
  const status = () =>
    execFileSync('git', ['status', '--short', '--untracked-files=all'], {
      cwd: clone,
      encoding: 'utf8',
    });
  const before = status();
  const bootstrap = run('bash', [join(clone, 'scripts/bootstrap-toolchain.sh')], {
    cwd: clone,
    env: workflowEnv,
  });
  assert.equal(bootstrap.status, 0, `${bootstrap.stdout}\n${bootstrap.stderr}`);
  assert.equal(status(), before);
  console.log('Toolchain integrity checks passed');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
