import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  assertPackageManagerIdentity,
  getVerifiedPnpm,
  resolveNpmCli,
  resolvePnpmBinaryPath,
  resolveToolchainDir,
} from './check-toolchain.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const defaultLock = JSON.parse(readFileSync(join(root, 'toolchain.lock.json'), 'utf8'));
const hash = (file, algorithm, encoding) =>
  createHash(algorithm).update(readFileSync(file)).digest(encoding);

const npmPack = (args, options) =>
  process.platform === 'win32'
    ? execFileSync(process.execPath, [resolveNpmCli(), ...args], options)
    : execFileSync('npm', args, options);

export function provisionPnpm({
  toolchainDir,
  platform = `${process.platform}-${process.arch}`,
  lock = defaultLock,
  sourceTarball,
  sourceBinary,
} = {}) {
  const integrity = lock.pnpmExeTarballIntegrity?.[platform];
  const digest = lock.pnpmNativeSha256?.[platform];
  if (!integrity || !digest) throw new Error(`Unsupported platform: ${platform}`);
  if (sourceTarball && sourceBinary) throw new Error('Choose one source');
  const target = resolvePnpmBinaryPath(resolveToolchainDir(toolchainDir), lock.pnpm, platform);
  if (existsSync(target) && hash(target, 'sha256', 'hex') === digest) {
    chmodSync(target, 0o755);
    return target;
  }
  const cache = join(homedir(), '.cache');
  mkdirSync(cache, { recursive: true });
  const temp = mkdtempSync(join(cache, 'pnpm-provision-'));
  try {
    let binary = sourceBinary && resolve(sourceBinary);
    if (!binary) {
      let tarball;
      if (sourceTarball) {
        tarball = join(temp, 'pnpm.tgz');
        copyFileSync(resolve(sourceTarball), tarball);
      } else {
        const config = join(temp, 'noauth.npmrc');
        writeFileSync(config, 'registry=https://registry.npmjs.org/\n');
        const name = npmPack(
          [
            'pack',
            `${lock.pnpmExeNpmPackage}.${platform}@${lock.pnpm}`,
            '--pack-destination',
            temp,
            '--silent',
            '--ignore-scripts',
          ],
          { cwd: temp, env: { ...process.env, NPM_CONFIG_USERCONFIG: config }, encoding: 'utf8' },
        ).trim();
        tarball = join(temp, name);
      }
      if (`sha512-${hash(tarball, 'sha512', 'base64')}` !== integrity)
        throw new Error('pnpm tarball integrity mismatch');
      const binaryName = basename(target);
      execFileSync('tar', ['-xzf', basename(tarball), '-C', '.', `package/${binaryName}`], {
        cwd: temp,
      });
      binary = join(temp, 'package', binaryName);
    }
    if (hash(binary, 'sha256', 'hex') !== digest)
      throw new Error('Native pnpm binary digest mismatch');
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(binary, target);
    chmodSync(target, 0o755);
    return target;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

async function provisionInstallPolicyWrapper(store) {
  assertPackageManagerIdentity();
  getVerifiedPnpm(resolveToolchainDir());
  // This operation follows native bootstrap. The YAML reader is an existing pinned dependency.
  const { readWrapperPin, readVerifiedWrapper, registry, wrapperArchivePath } =
    await import('./lib/install-policy-pnpm.mjs');
  const pin = readWrapperPin(root);
  const target = wrapperArchivePath(resolve(store), pin);
  mkdirSync(dirname(target), { recursive: true });
  const temp = mkdtempSync(join(dirname(target), '.provision-'));
  try {
    const config = join(temp, 'noauth.npmrc');
    writeFileSync(config, `registry=${registry}\nstrict-ssl=true\n`, { mode: 0o600 });
    const name = npmPack(
      [
        'pack',
        pin.tarball,
        '--pack-destination',
        temp,
        '--prefix',
        temp,
        '--workspaces=false',
        '--silent',
        '--ignore-scripts',
      ],
      {
        cwd: temp,
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          HOME: temp,
          NPM_CONFIG_USERCONFIG: config,
          NPM_CONFIG_GLOBALCONFIG: '/dev/null',
        },
      },
    ).trim();
    if (name !== pin.filename) throw new Error('Unexpected pnpm wrapper tarball filename');
    const source = join(temp, name);
    readVerifiedWrapper(source, pin);
    chmodSync(source, 0o444);
    renameSync(source, target);
    return target;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

async function provisionConsumer(directory) {
  assertPackageManagerIdentity();
  const { controlledPnpm, withConsumerTemp } = await import('./lib/consumer-artifacts.mjs');
  const { installConsumer, prepareConsumer, resolveConsumerLock, resolveFreshConsumer } =
    await import('./lib/consumer-install.mjs');
  const { assertConsumerClosure, assertPatchedDependency } =
    await import('./lib/consumer-lock.mjs');
  const { sealConsumerProvision } = await import('./lib/consumer-provision.mjs');

  const target = resolve(directory);
  if (existsSync(target)) throw new Error(`Consumer provisioning target already exists: ${target}`);
  mkdirSync(dirname(target), { recursive: true });
  const stage = mkdtempSync(join(dirname(target), '.consumer-provision-'));
  try {
    withConsumerTemp((temp) => {
      const { pnpm } = controlledPnpm(temp, { populate: stage });
      const consumer = prepareConsumer(temp, pnpm);
      const { lock, bytes } = resolveConsumerLock(pnpm, consumer, { populate: true });
      assertConsumerClosure(lock, consumer.approved, consumer.expected);
      installConsumer(pnpm, consumer, bytes, { offline: false });
    });
    withConsumerTemp((temp) => {
      const { pnpm } = controlledPnpm(temp, { populate: stage });
      const consumer = prepareConsumer(temp, pnpm, 'astro');
      const { lock, bytes } = resolveFreshConsumer(pnpm, consumer);
      assertPatchedDependency(lock, 'domutils', '4.1.0');
      const sharpFamily = /^(?:sharp@|@img\/)/;
      assert.deepEqual(
        Object.keys(lock.packages).filter((id) => sharpFamily.test(id)),
        [],
        'Provisioned Astro consumer must exclude sharp',
      );
      installConsumer(pnpm, consumer, bytes, { offline: false });
    });
    const digest = sealConsumerProvision(stage, root);
    renameSync(stage, target);
    return { target, digest };
  } finally {
    if (existsSync(stage)) {
      // A failure during sealing or publishing can leave some directories read-only.
      chmodSync(stage, 0o700);
      for (const entry of readdirSync(stage, { recursive: true, withFileTypes: true })) {
        if (entry.isDirectory()) chmodSync(join(entry.parentPath, entry.name), 0o700);
      }
      rmSync(stage, { recursive: true, force: true });
    }
  }
}

try {
  if (
    process.argv[1] &&
    realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  ) {
    const args = process.argv.slice(2);
    if (
      args.length &&
      (args.length !== 2 ||
        !args[1] ||
        ![
          '--source-binary',
          '--source-tarball',
          '--install-policy-store',
          '--consumer-provision-dir',
        ].includes(args[0]))
    )
      throw new Error(
        'Usage: provision-pnpm.mjs [--source-binary path | --source-tarball path | --install-policy-store dir | --consumer-provision-dir dir]',
      );
    if (args[0] === '--consumer-provision-dir') {
      const { target, digest } = await provisionConsumer(args[1]);
      console.log(target);
      console.log(`NETSPAN_CONSUMER_PROVISION_MANIFEST_SHA256=${digest}`);
    } else if (args[0] === '--install-policy-store') {
      console.log(await provisionInstallPolicyWrapper(args[1]));
    } else {
      const source = args[0] === '--source-binary' ? 'sourceBinary' : 'sourceTarball';
      console.log(provisionPnpm(args.length ? { [source]: args[1] } : {}));
    }
  }
} catch (error) {
  console.error(`pnpm provisioning failed: ${error.message}`);
  process.exitCode = 1;
}
