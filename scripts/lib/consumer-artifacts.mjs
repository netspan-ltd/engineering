import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getVerifiedPnpm, resolveToolchainDir } from '../check-toolchain.mjs';
import { seedConsumerProvision } from './consumer-provision.mjs';

export const root = fileURLToPath(new URL('../../', import.meta.url));
const registry = 'https://registry.npmjs.org/';

const packageJson = { './package.json': './package.json' };
// The E04 additions to the accepted packed contract require independent /cr review.
const packages = [
  {
    name: '@netspan/eslint-config',
    dir: 'packages/eslint-config',
    dependencies: {
      'eslint-plugin-simple-import-sort': '14.0.0',
      globals: '17.15.1',
      'typescript-eslint': '8.77.0',
    },
    peerDependencies: {
      eslint: '^10.17.0',
      typescript: '>=5.9.3 <6.1.0',
      astro: '^7',
      'eslint-plugin-astro': '~3.2.3',
      'astro-eslint-parser': '~3.2.0',
      'eslint-plugin-jsx-a11y-x': '~0.2.1',
    },
    peerDependenciesMeta: {
      astro: { optional: true },
      'eslint-plugin-astro': { optional: true },
      'astro-eslint-parser': { optional: true },
      'eslint-plugin-jsx-a11y-x': { optional: true },
    },
    exports: {
      '.': './index.js',
      './typescript': './typescript.js',
      './node': './node.js',
      './browser': './browser.js',
      './testing': './testing.js',
      './astro': './astro.js',
      ...packageJson,
    },
    files: [
      'index.js',
      'typescript.js',
      'node.js',
      'browser.js',
      'testing.js',
      'astro.js',
      'globals.js',
      'imports.js',
      'architecture.js',
    ],
  },
  {
    name: '@netspan/prettier-config',
    dir: 'packages/prettier-config',
    peerDependencies: { prettier: '~3.10.3', 'prettier-plugin-astro': '~1.1.2' },
    peerDependenciesMeta: { 'prettier-plugin-astro': { optional: true } },
    exports: { '.': './index.js', './astro': './astro.js', ...packageJson },
    files: ['index.js', 'astro.js'],
  },
  {
    name: '@netspan/tsconfig',
    dir: 'packages/tsconfig',
    exports: {
      '.': './base.json',
      './base.json': './base.json',
      './node.json': './node.json',
      './browser.json': './browser.json',
      './astro.json': './astro.json',
      ...packageJson,
    },
    files: ['base.json', 'node.json', 'browser.json', 'astro.json'],
  },
];

export function assertPackedManifest(pkg, manifest) {
  assert.doesNotMatch(
    JSON.stringify(manifest),
    /"workspace:/,
    `${pkg.name} ships a workspace specifier`,
  );
  // Enforce the approved package contract independently of the source comparison.
  assert.equal(manifest.name, pkg.name, 'Packed package name');
  assert.equal(manifest.version, pkg.source.version, `${pkg.name} packed version`);
  assert.equal(manifest.private, true, `${pkg.name} must stay private`);
  assert.equal(manifest.type, 'module', `${pkg.name} package type`);
  assert.deepEqual(manifest.exports, pkg.exports, `${pkg.name} exported interfaces`);
  assert.deepEqual(manifest.files, pkg.files, `${pkg.name} packed file allowlist`);
  for (const field of [
    'dependencies',
    'peerDependencies',
    'optionalDependencies',
    'peerDependenciesMeta',
    'devDependencies',
    'bundledDependencies',
    'bundleDependencies',
  ]) {
    assert.deepEqual(manifest[field], pkg[field], `${pkg.name} packed ${field}`);
  }
  assert.deepEqual(manifest, pkg.source, `${pkg.name} packed manifest differs from source`);
}

function packageSources() {
  return packages.map((pkg) => {
    const sourceBytes = readFileSync(join(root, pkg.dir, 'package.json'));
    const source = JSON.parse(sourceBytes.toString('utf8'));
    const filename = `${pkg.name.slice(1).replace('/', '-')}-${source.version}.tgz`;
    return { ...pkg, source, sourceBytes, filename };
  });
}

export function packageFilenames() {
  return Object.fromEntries(packageSources().map(({ name, filename }) => [name, filename]));
}

export function withConsumerTemp(action) {
  const cache = join(homedir(), '.cache');
  mkdirSync(cache, { recursive: true });
  const canonicalCache = realpathSync(cache);
  const systemTmp = realpathSync('/tmp');
  for (let dir = canonicalCache; ; dir = dirname(dir)) {
    assert.notEqual(dir, systemTmp, 'The consumer cache must be outside /tmp');
    assert.ok(
      !existsSync(join(dir, 'pnpm-workspace.yaml')),
      `Cache is inside a workspace at ${dir}`,
    );
    if (dir === dirname(dir)) break;
  }
  const temp = mkdtempSync(join(canonicalCache, 'netspan-consumer-'));
  try {
    return action(temp);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export function controlledPnpm(temp, { populate } = {}) {
  const provision = populate === undefined ? process.env.NETSPAN_CONSUMER_PROVISION_DIR : undefined;
  if (process.env.npm_config_offline === 'true' && populate === undefined && !provision)
    throw new Error('Offline consumer verification requires NETSPAN_CONSUMER_PROVISION_DIR');
  const binary = getVerifiedPnpm();
  const config = join(temp, 'noauth.npmrc');
  writeFileSync(config, `registry=${registry}\n`, { mode: 0o600 });
  const offline = provision !== undefined;
  const isolated = offline || populate !== undefined;
  const env = isolated
    ? {
        PATH: process.env.PATH,
        HOME: join(temp, 'home'),
        NETSPAN_TOOLCHAIN_DIR: resolveToolchainDir(),
      }
    : { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(?:(npm|pnpm)_config_|node_(options|path)$)/i.test(key)) delete env[key];
  }
  Object.assign(env, {
    NPM_CONFIG_USERCONFIG: config,
    PNPM_CONFIG_HOME: join(temp, 'pnpm-config'),
    XDG_CONFIG_HOME: join(temp, 'config'),
    pnpm_config_globalconfig: '/dev/null',
    pnpm_config_ignore_pnpmfile: 'true',
    pnpm_config_ignore_scripts: 'true',
    pnpm_config_manage_package_manager_versions: 'false',
    pnpm_config_pm_on_fail: 'error',
  });
  if (isolated) {
    const globalConfig = join(temp, 'global.npmrc');
    writeFileSync(globalConfig, '', { mode: 0o600 });
    mkdirSync(env.HOME, { mode: 0o700 });
    if (offline) seedConsumerProvision(provision, temp, root);
    const depot = populate ?? temp;
    Object.assign(env, {
      NPM_CONFIG_GLOBALCONFIG: globalConfig,
      pnpm_config_globalconfig: globalConfig,
      pnpm_config_store_dir: join(depot, 'store'),
      pnpm_config_cache_dir: join(depot, 'cache'),
      pnpm_config_verify_store_integrity: 'true',
      pnpm_config_offline: String(offline),
    });
  }
  // Without provisioning, retain the E02 data/store location for ordinary CI and development.
  const pnpm = (args, cwd) => execFileSync(binary, args, { cwd, encoding: 'utf8', env });
  return { pnpm, env, offline };
}

export function readConsumerArtifacts(directory) {
  return packageSources().map((pkg) => {
    const path = join(directory, pkg.filename);
    const bytes = readFileSync(path);
    const tarOptions = { encoding: 'utf8', input: bytes };
    const entries = execFileSync('tar', ['-tzf', '-'], tarOptions).split(/\r?\n/);
    while (entries.at(-1) === '') entries.pop();
    const expected = ['package.json', 'LICENSE', ...pkg.source.files].map(
      (file) => `package/${file}`,
    );
    assert.deepEqual(entries.sort(), expected.sort(), `${pkg.name} packed file set`);
    const embedded = execFileSync('tar', ['-xOzf', '-', 'package/package.json'], { input: bytes });
    const manifest = JSON.parse(embedded.toString('utf8'));
    assertPackedManifest(pkg, manifest);
    // pnpm 12.31.0 pack removes the final LF from each of the three retained manifests.
    const { sourceBytes } = pkg;
    const expectedManifest =
      sourceBytes.at(-1) === 0x0a ? sourceBytes.subarray(0, -1) : sourceBytes;
    assert.ok(embedded.equals(expectedManifest), `${pkg.name} packed manifest byte format`);
    for (const target of Object.values(manifest.exports)) {
      assert.ok(
        entries.includes(`package/${target.slice(2)}`),
        `${pkg.name} missing export target ${target}`,
      );
    }
    return { ...pkg, path, bytes, manifest };
  });
}

export function packConsumerArtifacts(directory, pnpm) {
  mkdirSync(directory);
  for (const { dir } of packages) {
    pnpm(['pack', '--pack-destination', directory], join(root, dir));
  }
  return readConsumerArtifacts(directory);
}

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function assertArtifactInputs({ name, dir, source, sourceBytes, bytes }, inputs) {
  assert.equal(
    sha256(sourceBytes),
    inputs[join(dir, 'package.json')],
    `Packed manifest source input mismatch for ${name}`,
  );
  const members = [['LICENSE', 'LICENSE'], ...source.files.map((file) => [file, join(dir, file)])];
  for (const [member, input] of members) {
    const content = execFileSync('tar', ['-xOzf', '-', `package/${member}`], { input: bytes });
    assert.equal(sha256(content), inputs[input], `Packed content mismatch for ${name}/${member}`);
  }
}

export function packagingInputs() {
  const paths = [
    '.npmrc',
    '.nvmrc',
    'LICENSE',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'toolchain.lock.json',
  ];
  for (const pkg of packageSources()) {
    paths.push(
      join(pkg.dir, 'package.json'),
      ...pkg.source.files.map((file) => join(pkg.dir, file)),
    );
  }
  return Object.fromEntries(
    paths.sort().map((path) => [path, sha256(readFileSync(join(root, path)))]),
  );
}

export function packingToolchain() {
  return {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    pnpmSha256: sha256(readFileSync(getVerifiedPnpm())),
  };
}
