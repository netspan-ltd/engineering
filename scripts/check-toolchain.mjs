import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const lock = JSON.parse(readFileSync(join(root, 'toolchain.lock.json'), 'utf8'));
export function resolveToolchainDir(dir = process.env.NETSPAN_TOOLCHAIN_DIR) {
  return resolve(
    dir ??
      join(
        process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'),
        'netspan-engineering',
        'toolchain',
      ),
  );
}
export function resolvePnpmBinaryPath(
  toolchainDir,
  version = lock.pnpm,
  platform = `${process.platform}-${process.arch}`,
) {
  const binary = platform.startsWith('win32') ? 'pnpm.exe' : 'pnpm';
  return join(resolveToolchainDir(toolchainDir), 'pnpm', version, binary);
}
export function resolveNpmCli() {
  const nodeDir = dirname(process.execPath);
  return process.platform === 'win32'
    ? join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js')
    : join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
}
export function assertPackageManagerIdentity() {
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  if (typeof lock.packageManager !== 'string' || manifest.packageManager !== lock.packageManager) {
    throw new Error('packageManager mismatch');
  }
  // pnpm prefers packageManager when both declarations exist. Reject a conflicting
  // devEngines declaration as well, so removing either cannot change identity.
  const dev = manifest.devEngines?.packageManager;
  if (dev && (dev.name !== 'pnpm' || dev.version !== lock.pnpm))
    throw new Error('devEngines.packageManager mismatch');
  if (
    manifest.engines?.node !== undefined &&
    manifest.engines.node !== readFileSync(join(root, '.nvmrc'), 'utf8').trim()
  )
    throw new Error('engines.node mismatch');
  if (manifest.engines?.pnpm !== undefined && manifest.engines.pnpm !== lock.pnpm)
    throw new Error('engines.pnpm mismatch');
}
export function checkPnpmVersion(actual) {
  if (actual !== lock.pnpm)
    throw new Error(`pnpm version mismatch: expected ${lock.pnpm}, got ${actual}`);
  return true;
}
export function checkNpmVersion(actual) {
  if (actual !== lock.npm)
    throw new Error(`npm version mismatch: expected ${lock.npm}, got ${actual}`);
  return true;
}
export function checkNodeVersion(actual, expected) {
  if (actual !== `v${expected}`)
    throw new Error(`Node version mismatch: expected v${expected}, got ${actual}`);
  return true;
}
export function buildProbeEnv(sourceEnv, home) {
  return {
    HOME: home,
    PATH: sourceEnv.PATH,
    pnpm_config_pm_on_fail: 'error',
    pnpm_config_manage_package_manager_versions: 'false',
    pnpm_config_globalconfig: '/dev/null',
  };
}
export function createProbeCwd() {
  const cache = join(homedir(), '.cache');
  mkdirSync(cache, { recursive: true });
  return mkdtempSync(join(cache, 'toolchain-check-'));
}
export function verifyPnpmBinary(
  toolchainDir,
  pin = lock,
  platform = `${process.platform}-${process.arch}`,
) {
  const expected = pin.pnpmNativeSha256?.[platform];
  if (!expected) throw new Error(`Unsupported platform: ${platform}`);
  const binary = resolvePnpmBinaryPath(toolchainDir, pin.pnpm, platform);
  let bytes;
  try {
    bytes = readFileSync(binary);
  } catch (error) {
    throw new Error(`Cannot read pnpm binary ${binary}: ${error.message}`);
  }
  if (createHash('sha256').update(bytes).digest('hex') !== expected)
    throw new Error(`Native pnpm binary digest mismatch: ${platform}`);
  return binary;
}
export function getVerifiedPnpm(toolchainDir) {
  return verifyPnpmBinary(toolchainDir);
}
// The probe and expected Node pin are injectable so the integrity suite can observe the real verification path.
export function checkToolchain({
  expectedNode = readFileSync(join(root, '.nvmrc'), 'utf8').trim(),
  probe = execFileSync,
} = {}) {
  checkNodeVersion(process.version, expectedNode);
  checkNpmVersion(execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim());
  assertPackageManagerIdentity();
  const bin = verifyPnpmBinary(resolveToolchainDir());
  const temp = createProbeCwd();
  try {
    const actual = probe(bin, ['--version'], {
      cwd: temp,
      env: buildProbeEnv(process.env, temp),
      encoding: 'utf8',
    }).trim();
    checkPnpmVersion(actual);
    console.log(`Toolchain verified (${actual})`);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
try {
  if (
    process.argv[1] &&
    realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  ) {
    if (process.argv.length === 3 && process.argv[2] === '--print-binary') {
      assertPackageManagerIdentity();
      console.log(getVerifiedPnpm(resolveToolchainDir()));
    } else if (process.argv.length === 2) checkToolchain();
    else throw new Error('Unknown argument');
  }
} catch (error) {
  console.error(`Toolchain verification failed: ${error.message}`);
  process.exitCode = 1;
}
