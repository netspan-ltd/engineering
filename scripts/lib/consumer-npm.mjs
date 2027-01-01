import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';

import { checkNpmVersion, resolveNpmCli } from '../check-toolchain.mjs';
import { root } from './consumer-artifacts.mjs';

// E05's consumer-lock baseline was approved on 2026-12-31. The accepted pnpm-lock.yaml
// on main (4ff34994) contains no packages published after that date. The host spike
// installed the three pnpm tarballs with npm 11.21.3 and confirmed the cutoff for the key tools.
export const NPM_RESOLUTION_BEFORE = '2026-12-31';

const toolchain = JSON.parse(readFileSync(join(root, 'toolchain.lock.json'), 'utf8'));
const registry = 'https://registry.npmjs.org/';
const require = createRequire(import.meta.url);

// These ranges also match releases within the cutoff that the approved workspace lock did not select.
const nodeOverrides = {
  minimatch: '11.0.27',
  '@isaacs/nonrecursive-glob-match': '1.1.13',
  'ts-api-utils': '2.5.0',
};
const astroOverrides = {
  '@typescript-eslint/scope-manager': '8.77.0',
  '@typescript-eslint/types': '8.77.0',
  'ajv@8.21.0': { 'json-schema-traverse': '1.0.0' },
  '@astrojs/yaml2ts': { yaml: '2.9.0' },
  '@astrojs/runtime': '0.1.6',
  '@clack/prompts': '1.9.0',
  'magic-string': '1.5.3',
  'package-manager-detector': '1.10.0',
  'iron-webcrypto': '1.2.2',
  vfile: '6.0.3',
  'unist-util-is': '6.0.1',
  unified: '11.0.5',
};

export function npmEnvironment(temp) {
  const userConfig = join(temp, 'user.npmrc');
  const globalConfig = join(temp, 'global.npmrc');
  for (const config of [userConfig, globalConfig]) writeFileSync(config, '', { mode: 0o600 });
  return {
    PATH: process.env.PATH,
    ...(process.platform === 'win32' && { SystemRoot: process.env.SystemRoot, USERPROFILE: temp }),
    HOME: temp,
    TMPDIR: temp,
    TEMP: temp,
    TMP: temp,
    NODE_DISABLE_COMPILE_CACHE: '1',
    npm_config_cache: join(temp, 'npm-cache'),
    NPM_CONFIG_USERCONFIG: userConfig,
    NPM_CONFIG_GLOBALCONFIG: globalConfig,
  };
}

export function npmRunner(npmCli) {
  return (args, options) => execFileSync(process.execPath, [npmCli, ...args], options);
}

function registryFlags(env) {
  return [
    `--registry=${registry}`,
    `--userconfig=${env.NPM_CONFIG_USERCONFIG}`,
    `--globalconfig=${env.NPM_CONFIG_GLOBALCONFIG}`,
  ];
}

export function verifyNpmTarball(bytes, expected, version) {
  const actual = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
  if (actual !== expected) throw new Error(`npm tarball integrity mismatch for ${version}`);
}

export function assertTypescriptFloorIntegrity(resolved, version, pm = 'pnpm') {
  const id = `typescript@${version}`;
  const expected = toolchain.typescriptFloorIntegrity?.[version];
  if (!expected) throw new Error(`no recorded floor integrity for ${id}`);
  const actual =
    pm === 'npm'
      ? resolved?.packages?.['node_modules/typescript']?.integrity
      : resolved?.packages?.[id]?.resolution?.integrity;
  if (actual !== expected) {
    throw new Error(`typescript floor integrity mismatch: expected ${expected}, got ${actual}`);
  }
}

export function packNpmTarball(download, spec, env) {
  mkdirSync(download);
  const filename = npmRunner(resolveNpmCli())(
    [
      'pack',
      spec,
      '--pack-destination',
      download,
      '--silent',
      '--ignore-scripts',
      ...registryFlags(env),
    ],
    { cwd: download, env, encoding: 'utf8' },
  ).trim();
  return join(download, filename);
}

export function provisionNpm(
  temp,
  lock,
  {
    pack = packNpmTarball,
    createNpm = npmRunner,
    env = npmEnvironment(temp),
    forceDownload = false,
  } = {},
) {
  const bundledCli = resolveNpmCli();
  if (!forceDownload) {
    const version = createNpm(bundledCli)(['--version'], {
      cwd: temp,
      env,
      encoding: 'utf8',
    }).trim();
    if (version === lock.npm) return bundledCli;
  }
  const download = join(temp, 'npm-download');
  const tarball = pack(download, `npm@${lock.npm}`, env);
  verifyNpmTarball(readFileSync(tarball), lock.npmTarballIntegrity[lock.npm], lock.npm);
  execFileSync('tar', ['-xzf', basename(tarball)], { cwd: download, env });
  return join(download, 'package', 'bin', 'npm-cli.js');
}

function npmConsumerManifest({ cwd, ignoredOptionalDependencies, overrides }) {
  const path = join(cwd, 'package.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  manifest.overrides = { ...nodeOverrides };
  if (ignoredOptionalDependencies) {
    assert.deepEqual(ignoredOptionalDependencies, ['sharp']);
    // An unsatisfiable optional dependency is pruned by npm. Keep platform-specific
    // optional binaries eligible, and carry over the documented SVG dependency override.
    Object.assign(manifest.overrides, astroOverrides, {
      astro: { sharp: '<0.0.0-0' },
      'svgo@4.1.0': { 'css-select': overrides['svgo@4.1.0>css-select'] },
    });
  }
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

export function assertNpmConsumerClosure(lock, consumer, manifest, { typescriptVersion } = {}) {
  // Smoke can bootstrap the pinned YAML parser on artifact-only CI legs before loading this module.
  const { approvedConsumerLock, assertConsumerClosure, baseId } = require('./consumer-lock.mjs');
  const approved = approvedConsumerLock();
  const { artifacts, expected } = consumer;
  const { tools, locals, snapshots } = expected;
  assert.equal(lock.lockfileVersion, 3, 'npm consumer lockfile version');
  assert.deepEqual(
    lock.packages['']?.devDependencies,
    manifest.devDependencies,
    'npm consumer imports',
  );
  assert.deepEqual(
    Object.keys(manifest.devDependencies).sort(),
    [...Object.keys(tools), ...Object.keys(locals)].sort(),
    'npm consumer root dependency names',
  );

  // The floor leg already checks its independently recorded tarball integrity. Use the
  // baseline TypeScript graph position to validate all other entries against the same closure.
  const typescriptId = `typescript@${baseId(tools.typescript.version)}`;
  if (typescriptVersion !== undefined) {
    const integrity = toolchain.typescriptFloorIntegrity[typescriptVersion];
    assert.ok(integrity, `no recorded floor integrity for typescript@${typescriptVersion}`);
    approved.packages[typescriptId] = {
      ...approved.packages[typescriptId],
      resolution: { integrity },
    };
  }

  const packages = {};
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (path === '') continue;
    const match =
      /^(?:node_modules\/(?:@[^/]+\/)?[^/]+\/)*node_modules\/((?:@[^/]+\/)?[^/]+)$/.exec(path);
    assert.ok(match, `Unexpected npm package path ${path}`);
    const [, name] = match;
    const { version, resolved, integrity, os, cpu, libc } = entry;
    const id = `${name}@${version}`;
    if (Object.hasOwn(locals, name)) {
      const local = locals[name];
      const artifact = artifacts.find((artifact) => artifact.name === name);
      assert.equal(path, `node_modules/${name}`, `Unexpected local installation path for ${id}`);
      assert.equal(entry.name ?? name, name, `Packed package name for ${id}`);
      assert.equal(version, local.version, `Packed package version for ${id}`);
      assert.equal(resolved, local.file, `Unexpected local tarball for ${id}`);
      verifyNpmTarball(artifact.bytes, integrity, id);
      packages[`${name}@${local.file}`] = { resolution: { integrity, tarball: resolved } };
      continue;
    }

    const canonicalTarball = `${registry}${name}/-/${basename(name)}-${version}.tgz`;
    const resolution = { integrity };
    if (entry.link || resolved !== canonicalTarball) resolution.tarball = resolved;
    const key =
      typescriptVersion !== undefined && id === `typescript@${typescriptVersion}`
        ? typescriptId
        : id;
    const metadata = {
      resolution,
      os,
      cpu,
      libc,
      name: entry.name === name ? undefined : entry.name,
    };
    if (Object.hasOwn(packages, key)) {
      assert.deepEqual(metadata, packages[key], `Inconsistent external resolution for ${id}`);
    }
    packages[key] = metadata;
  }

  // npm stores a physical tree, while the shared checker accepts pnpm snapshot IDs.
  // Supply the approved graph as the reference and the npm lock's package records as
  // observations. This checks their exact coverage without treating npm hoisting as a new graph.
  const devDependencies = { ...tools };
  const localSnapshots = { ...snapshots };
  for (const [name, local] of Object.entries(locals)) {
    devDependencies[name] = { specifier: local.file, version: local.file };
    localSnapshots[`${name}@${local.file}`] = local;
  }
  assertConsumerClosure(
    {
      lockfileVersion: approved.lockfileVersion,
      settings: approved.settings,
      devDependencies,
      packages,
      snapshots: localSnapshots,
    },
    approved,
    expected,
  );
  for (const [name, tool] of Object.entries(tools)) {
    const version =
      name === 'typescript' && typescriptVersion !== undefined
        ? typescriptVersion
        : baseId(tool.version);
    assert.equal(
      lock.packages[`node_modules/${name}`]?.version,
      version,
      `Substituted consumer tool ${name}`,
    );
  }
}

export function installConsumerNpm(
  temp,
  consumer,
  {
    createNpm = (temp, env) =>
      npmRunner(provisionNpm(temp, toolchain, { env, forceDownload: true })),
    typescriptVersion,
  } = {},
) {
  const env = npmEnvironment(temp);
  const npm = createNpm(temp, env);
  const { cwd } = consumer;
  checkNpmVersion(npm(['--version'], { cwd: temp, env, encoding: 'utf8' }).trim());
  const manifestPath = join(cwd, 'package.json');
  const manifest = existsSync(manifestPath) ? npmConsumerManifest(consumer) : undefined;
  npm(
    [
      'install',
      '--ignore-scripts',
      '--strict-peer-deps',
      '--no-audit',
      '--no-fund',
      `--before=${NPM_RESOLUTION_BEFORE}`,
      ...registryFlags(env),
    ],
    { cwd, env, encoding: 'utf8' },
  );
  const lock = JSON.parse(readFileSync(join(cwd, 'package-lock.json'), 'utf8'));
  if (typescriptVersion !== undefined)
    assertTypescriptFloorIntegrity(lock, typescriptVersion, 'npm');
  assert.ok(manifest, 'Missing npm consumer manifest');
  assertNpmConsumerClosure(lock, consumer, manifest, { typescriptVersion });
  return { env, lock };
}
