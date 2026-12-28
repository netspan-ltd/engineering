import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolvePnpmBinaryPath, resolveToolchainDir } from './check-toolchain.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const defaultLock = JSON.parse(readFileSync(join(root, 'toolchain.lock.json'), 'utf8'));
const hash = (file, algorithm, encoding) =>
  createHash(algorithm).update(readFileSync(file)).digest(encoding);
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
  const target = resolvePnpmBinaryPath(resolveToolchainDir(toolchainDir), lock.pnpm);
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
      let tarball = sourceTarball && resolve(sourceTarball);
      if (!tarball) {
        const config = join(temp, 'noauth.npmrc');
        writeFileSync(config, 'registry=https://registry.npmjs.org/\n');
        const name = execFileSync(
          'npm',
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
      execFileSync('tar', ['-xzf', tarball, '-C', temp, 'package/pnpm']);
      binary = join(temp, 'package', 'pnpm');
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
try {
  if (
    process.argv[1] &&
    realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  ) {
    const args = process.argv.slice(2);
    if (
      args.length &&
      (args.length !== 2 || !['--source-binary', '--source-tarball'].includes(args[0]))
    )
      throw new Error('Usage: provision-pnpm.mjs [--source-binary path | --source-tarball path]');
    console.log(
      provisionPnpm(
        args.length
          ? { [args[0] === '--source-binary' ? 'sourceBinary' : 'sourceTarball']: args[1] }
          : {},
      ),
    );
  }
} catch (error) {
  console.error(`pnpm provisioning failed: ${error.message}`);
  process.exitCode = 1;
}
