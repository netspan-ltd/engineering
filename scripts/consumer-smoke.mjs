import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  checkNodeVersion,
  checkNpmVersion,
  checkPnpmVersion,
  resolveNpmCli,
} from './check-toolchain.mjs';
import { controlledPnpm, packageFilenames, root, sha256 } from './lib/consumer-artifacts.mjs';

const lock = JSON.parse(readFileSync(join(root, 'toolchain.lock.json'), 'utf8'));
const TOOL_PACKAGE = { eslint: 'eslint', prettier: 'prettier', tsc: 'typescript', astro: 'astro' };

async function withConsumerTemp(action) {
  const cache = join(homedir(), '.cache');
  mkdirSync(cache, { recursive: true });
  const canonicalCache = realpathSync(cache);
  const systemTmp = process.platform === 'win32' ? undefined : realpathSync('/tmp');
  for (let dir = canonicalCache; ; dir = dirname(dir)) {
    if (systemTmp !== undefined) {
      assert.notEqual(dir, systemTmp, 'The consumer cache must be outside /tmp');
    }
    assert.ok(
      !existsSync(join(dir, 'pnpm-workspace.yaml')),
      `Cache is inside a workspace at ${dir}`,
    );
    if (dir === dirname(dir)) break;
  }
  const temp = mkdtempSync(join(canonicalCache, 'netspan-consumer-'));
  try {
    return await action(temp);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function parseArgs(args) {
  const options = new Map();
  for (let index = 0; index < args.length; index += 2) {
    options.set(args[index], args[index + 1]);
  }
  const artifacts = options.get('--artifacts');
  const pm = options.get('--pm');
  const example = options.get('--example') ?? 'node';
  if (
    ![4, 6].includes(args.length) ||
    options.size !== args.length / 2 ||
    [...options.keys()].some((flag) => !['--artifacts', '--pm', '--example'].includes(flag)) ||
    !artifacts ||
    artifacts.startsWith('-') ||
    !['npm', 'pnpm'].includes(pm) ||
    !['node', 'astro', 'both'].includes(example) ||
    !statSync(artifacts, { throwIfNoEntry: false })?.isDirectory()
  ) {
    throw new Error(
      'Usage: node scripts/consumer-smoke.mjs --artifacts <dir> --pm <npm|pnpm> [--example <node|astro|both>]',
    );
  }
  return { directory: resolve(artifacts), pm, example };
}

function expectedDigests() {
  // The pack job supplies the trusted SHA-256 values independently of the artifact download.
  return JSON.parse(process.env.NETSPAN_CONSUMER_ARTIFACT_DIGESTS ?? '{}');
}

function verifyDigest(directory, filename, digests) {
  let actual;
  try {
    actual = sha256(readFileSync(join(directory, filename)));
  } catch (error) {
    throw new Error(`digest mismatch for ${filename}: ${error.message}`, { cause: error });
  }
  assert.equal(actual, digests?.[filename], `digest mismatch for ${filename}`);
}

export function verifyArtifactDigests(directory) {
  const digests = expectedDigests();
  for (const filename of Object.values(packageFilenames())) {
    verifyDigest(directory, filename, digests);
  }
}

export function verifyNpmTarball(bytes, expected, version) {
  const actual = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
  if (actual !== expected) throw new Error(`npm tarball integrity mismatch for ${version}`);
}

function stageArtifact(temp, directory) {
  const destination = join(temp, 'artifacts');
  const filenames = packageFilenames();
  const digests = expectedDigests();
  // prepareConsumer calls this hook for each package and validates the staged archives afterward.
  return (args, cwd) => {
    assert.deepEqual(args, ['pack', '--pack-destination', destination]);
    const { name } = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
    assert.ok(Object.hasOwn(filenames, name), `Unknown consumer package ${name}`);
    const filename = filenames[name];
    copyFileSync(join(directory, filename), join(destination, filename));
    verifyDigest(destination, filename, digests);
  };
}

export function npmEnvironment(temp) {
  const userConfig = join(temp, 'user.npmrc');
  const globalConfig = join(temp, 'global.npmrc');
  for (const config of [userConfig, globalConfig]) writeFileSync(config, '', { mode: 0o600 });
  return {
    PATH: process.env.PATH,
    HOME: temp,
    TMPDIR: temp,
    NODE_DISABLE_COMPILE_CACHE: '1',
    NPM_CONFIG_USERCONFIG: userConfig,
    NPM_CONFIG_GLOBALCONFIG: globalConfig,
  };
}

function npmRunner(npmCli) {
  return (args, options) => execFileSync(process.execPath, [npmCli, ...args], options);
}

function pinConsumerTypescript(cwd, version) {
  const path = join(cwd, 'package.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  manifest.devDependencies.typescript = version;
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
}

export function assertTypescriptFloorIntegrity(resolved, version, pm = 'pnpm') {
  const id = `typescript@${version}`;
  const expected = lock.typescriptFloorIntegrity?.[version];
  if (!expected) throw new Error(`no recorded floor integrity for ${id}`);
  const actual =
    pm === 'npm'
      ? resolved?.packages?.['node_modules/typescript']?.integrity
      : resolved?.packages?.[id]?.resolution?.integrity;
  if (actual !== expected) {
    throw new Error(`typescript floor integrity mismatch: expected ${expected}, got ${actual}`);
  }
}

function assertInstalledTypescript(cwd, version) {
  const path = join(cwd, 'node_modules', 'typescript', 'package.json');
  const { version: actual } = JSON.parse(readFileSync(path, 'utf8'));
  if (actual !== version) {
    throw new Error(`typescript floor pin not honored: expected ${version}, got ${actual}`);
  }
  console.log(`TypeScript floor pin active: installed typescript@${actual}`);
}

function packNpmTarball(download, spec) {
  mkdirSync(download);
  const config = join(download, 'noauth.npmrc');
  writeFileSync(config, 'registry=https://registry.npmjs.org/\n', { mode: 0o600 });
  const pack =
    process.platform === 'win32'
      ? npmRunner(resolveNpmCli())
      : (args, options) => execFileSync('npm', args, options);
  const filename = pack(
    ['pack', spec, '--pack-destination', download, '--silent', '--ignore-scripts'],
    { cwd: download, env: { ...process.env, NPM_CONFIG_USERCONFIG: config }, encoding: 'utf8' },
  ).trim();
  return join(download, filename);
}

export function resolveYamlPin(lock) {
  if (!lock.yaml) throw new Error('toolchain.lock.json: missing yaml version pin');
  const integrity = lock.yamlTarballIntegrity?.[lock.yaml];
  if (!integrity) {
    throw new Error(`toolchain.lock.json: missing yaml tarball integrity for yaml@${lock.yaml}`);
  }
  return { version: lock.yaml, integrity };
}

export async function ensureYaml(
  temp,
  { toolchainLock = lock, pack = packNpmTarball, loadYaml = () => import('yaml') } = {},
) {
  try {
    await loadYaml();
    return;
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  }

  const { version, integrity } = resolveYamlPin(toolchainLock);
  const download = join(temp, 'yaml-download');
  const spec = `yaml@${version}`;
  const tarball = pack(download, spec);
  verifyNpmTarball(readFileSync(tarball), integrity, spec);
  execFileSync('tar', ['-xzf', basename(tarball)], { cwd: download });
  const modules = join(root, 'node_modules');
  mkdirSync(modules, { recursive: true });
  cpSync(join(download, 'package'), join(modules, 'yaml'), { recursive: true });
}

export function provisionNpm(temp, lock, { pack = packNpmTarball, createNpm = npmRunner } = {}) {
  const bundledCli = resolveNpmCli();
  const version = createNpm(bundledCli)(['--version'], { encoding: 'utf8' }).trim();
  if (version === lock.npm) return bundledCli;

  const download = join(temp, 'npm-download');
  const tarball = pack(download, `npm@${lock.npm}`);
  verifyNpmTarball(readFileSync(tarball), lock.npmTarballIntegrity[lock.npm], lock.npm);

  execFileSync('tar', ['-xzf', basename(tarball)], { cwd: download });
  return join(download, 'package', 'bin', 'npm-cli.js');
}

function resolveToolBin(cwd, tool) {
  const pkgDir = join(cwd, 'node_modules', TOOL_PACKAGE[tool]);
  const { bin } = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
  const relativeBin = typeof bin === 'string' ? bin : bin[tool];
  return join(pkgDir, relativeBin);
}

function consumerCli(cwd, env) {
  return (tool, ...args) => {
    const result = spawnSync(process.execPath, [resolveToolBin(cwd, tool), ...args], {
      cwd,
      env,
      encoding: 'utf8',
    });
    if (result.error) throw result.error;
    return result;
  };
}

function runExample(cwd, env) {
  const cli = consumerCli(cwd, env);
  for (const [tool, ...args] of [
    ['eslint', 'src/legacy.ts'],
    ['prettier', '--check', 'src/legacy.ts'],
    ['tsc', '-p', 'tsconfig.json', '--noEmit'],
  ]) {
    const { status, stdout, stderr } = cli(tool, ...args);
    assert.equal(status, 0, `${tool}\n${stdout}\n${stderr}`);
  }

  // The same code outside the override's file scope must trigger the base diagnostic.
  copyFileSync(join(cwd, 'src/legacy.ts'), join(cwd, 'src/regular.ts'));
  const { status, stdout, stderr } = cli('eslint', '--format', 'json', 'src/regular.ts');
  assert.equal(status, 1, `${stdout}\n${stderr}`);
  assert.deepEqual(
    JSON.parse(stdout).flatMap(({ messages }) => messages.map(({ ruleId }) => ruleId)),
    ['eqeqeq'],
  );
}

function runAstroExample(cwd, env) {
  const cli = consumerCli(cwd, { ...env, ASTRO_TELEMETRY_DISABLED: '1' });
  for (const [tool, ...args] of [
    ['astro', 'sync'],
    ['astro', 'check'],
    ['astro', 'build'],
    ['eslint', '.'],
    ['prettier', '--check', '.'],
  ]) {
    const { status, stdout, stderr } = cli(tool, ...args);
    assert.equal(status, 0, `${tool} ${args.join(' ')}\n${stdout}\n${stderr}`);
  }

  const component = readFileSync(join(cwd, 'src/components/Card.astro'), 'utf8');
  for (const [variant, fixture, rule] of [
    ['MissingAlt.astro', 'img-no-alt.astro', 'astro/jsx-a11y/alt-text'],
    ['ExplicitAny.astro', 'explicit-any-script.astro', '@typescript-eslint/no-explicit-any'],
  ]) {
    const file = `src/components/${variant}`;
    const invalid = readFileSync(join(root, 'tests/astro/fixtures/invalid', fixture), 'utf8');
    writeFileSync(join(cwd, file), `${component}\n${invalid}`);
    const { status, stdout, stderr } = cli('eslint', '--format', 'json', file);
    const diagnostic = `${file}\n${stdout}\n${stderr}`;
    assert.equal(status, 1, diagnostic);
    const ruleIds = JSON.parse(stdout).flatMap(({ messages }) =>
      messages.map(({ ruleId }) => ruleId),
    );
    assert.ok(ruleIds.includes(rule), `Expected ${rule} in ${diagnostic}`);
  }
}

export async function verifyPnpmConsumer(
  { temp, consumer, scenario, typescriptVersion },
  { createPnpm = controlledPnpm } = {},
) {
  const { installConsumer, resolveConsumerLock, resolveFreshConsumer } =
    await import('./lib/consumer-install.mjs');
  const { assertConsumerClosure, assertRegistrySources } = await import('./lib/consumer-lock.mjs');
  const { approved, cwd, expected } = consumer;
  const fresh = scenario === 'astro' || typescriptVersion !== undefined;
  const useProvisionedStore =
    process.env.NETSPAN_CONSUMER_PROVISION_DIR !== undefined ||
    process.env.npm_config_offline === 'true';
  const { pnpm, env, offline } =
    fresh && !useProvisionedStore
      ? createPnpm(temp, { populate: join(temp, 'astro-store') })
      : createPnpm(temp);
  checkPnpmVersion(pnpm(['--version'], temp).trim());
  if (fresh) {
    const { lock: resolved, bytes } = resolveFreshConsumer(pnpm, consumer, { offline });
    assertRegistrySources(resolved, expected);
    if (typescriptVersion !== undefined) {
      assertTypescriptFloorIntegrity(resolved, typescriptVersion);
      console.log(
        'TypeScript floor pin: this leg floats the full closure and relies on registry-source and recorded TypeScript integrity checks.',
      );
    }
    installConsumer(pnpm, consumer, bytes, { offline });
  } else {
    const { lock, bytes } = resolveConsumerLock(pnpm, consumer, { offline });
    assertConsumerClosure(lock, approved, expected);
    installConsumer(pnpm, consumer, bytes, { offline });
  }
  if (typescriptVersion !== undefined) assertInstalledTypescript(cwd, typescriptVersion);
  return env;
}

export function verifyNpmConsumer(
  { temp, consumer, typescriptVersion },
  { createNpm = (temp) => npmRunner(provisionNpm(temp, lock)) } = {},
) {
  const { cwd } = consumer;
  const npm = createNpm(temp);
  const env = npmEnvironment(temp);
  checkNpmVersion(npm(['--version'], { cwd: temp, env, encoding: 'utf8' }).trim());
  npm(['install', '--ignore-scripts', '--strict-peer-deps', '--no-audit', '--no-fund'], {
    cwd,
    env,
    stdio: 'inherit',
  });
  if (typescriptVersion !== undefined) {
    const resolved = JSON.parse(readFileSync(join(cwd, 'package-lock.json'), 'utf8'));
    assertTypescriptFloorIntegrity(resolved, typescriptVersion, 'npm');
    assertInstalledTypescript(cwd, typescriptVersion);
  }
  return env;
}

async function main(args) {
  const { directory, pm, example } = parseArgs(args);
  const typescriptVersion = process.env.NETSPAN_CONSUMER_TYPESCRIPT || undefined;
  if (typescriptVersion !== undefined && !/^\d+\.\d+\.\d+$/.test(typescriptVersion)) {
    throw new Error('Invalid NETSPAN_CONSUMER_TYPESCRIPT');
  }
  const expectedNode =
    (process.env.NETSPAN_CONSUMER_NODE || undefined) ??
    readFileSync(join(root, '.nvmrc'), 'utf8').trim();
  checkNodeVersion(process.version, expectedNode);
  await withConsumerTemp(ensureYaml);
  const { prepareConsumer } = await import('./lib/consumer-install.mjs');

  const examples = example === 'both' ? ['node', 'astro'] : [example];
  for (const scenario of examples) {
    await withConsumerTemp(async (temp) => {
      const astro = scenario === 'astro';
      const run = astro ? runAstroExample : runExample;
      const consumer = prepareConsumer(temp, stageArtifact(temp, directory), scenario);
      if (typescriptVersion !== undefined) pinConsumerTypescript(consumer.cwd, typescriptVersion);
      const options = { temp, consumer, scenario, typescriptVersion };
      const env = pm === 'pnpm' ? await verifyPnpmConsumer(options) : verifyNpmConsumer(options);
      run(consumer.cwd, env);
      console.log(`${astro ? 'docs/astro.md Astro' : 'README Node'} example passed with ${pm}.`);
    });
  }
}

const isMain =
  process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
