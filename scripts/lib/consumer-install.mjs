import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { parse, stringify } from 'yaml';

import {
  packConsumerArtifacts,
  readConsumerArtifacts,
  root,
  sha256,
} from './consumer-artifacts.mjs';
import {
  approvedConsumerLock,
  baseId,
  consumerSeed,
  readConsumerLock,
  requiredPeerEntries,
} from './consumer-lock.mjs';

const install = ['install', '--ignore-scripts', '--ignore-pnpmfile'];
// Every root workspace key must be classified here before a consumer can be prepared.
const devOnlyPolicyKeys = ['overrides', 'ignoredOptionalDependencies'];
const forwardedPolicyKeys = [
  'packages',
  'engineStrict',
  'minimumReleaseAge',
  'trustPolicy',
  'strictPeerDependencies',
  'autoInstallPeers',
  'hoist',
  'strictDepBuilds',
  'allowBuilds',
];
const nodeExampleFiles = {
  'package.json': 'json',
  'eslint.config.mjs': 'js',
  'tsconfig.json': 'json',
  'src/legacy.ts': 'ts',
};
const astroImporter = 'tests/astro/fixtures/site';
const astroExampleFiles = {
  'package.json': 'json',
  'eslint.config.mjs': 'js',
  'prettier.config.mjs': 'js',
  'tsconfig.json': 'json',
  'astro.config.mjs': 'js',
  'src/pages/index.astro': 'astro',
  'src/components/Card.astro': 'astro',
  '.prettierignore': '',
};
const astroTools = [
  'astro',
  '@astrojs/check',
  'astro-eslint-parser',
  'eslint-plugin-astro',
  'eslint-plugin-jsx-a11y-x',
  'prettier-plugin-astro',
];

export function exampleSection(example, examplePath, file, language) {
  const opening = `### \`${file}\`\n\n\`\`\`${language}\n`;
  const [body, after] = example.split(opening)[1]?.split('\n```') ?? [];
  assert.ok(body && after !== undefined, `Missing runnable ${examplePath} example for ${file}`);
  return body;
}

function copyConsumerArtifacts(source, destination, artifactDigests) {
  const sourceDigests = new Map();
  mkdirSync(destination);
  for (const { filename, path, bytes } of readConsumerArtifacts(source)) {
    const expected = artifactDigests === undefined ? sha256(bytes) : artifactDigests[filename];
    sourceDigests.set(filename, expected);
    copyFileSync(path, join(destination, filename));
  }
  const artifacts = readConsumerArtifacts(destination);
  for (const { filename, bytes } of artifacts) {
    assert.equal(sha256(bytes), sourceDigests.get(filename), `digest mismatch for ${filename}`);
  }
  return artifacts;
}

export function prepareConsumer(
  temp,
  pnpm,
  scenario = 'node',
  { artifactsDir, artifactDigests } = {},
) {
  assert.ok(scenario === 'node' || scenario === 'astro', `Unknown consumer scenario ${scenario}`);
  const astro = scenario === 'astro';
  const destination = join(temp, 'artifacts');
  const artifacts =
    artifactsDir === undefined
      ? packConsumerArtifacts(destination, pnpm)
      : copyConsumerArtifacts(artifactsDir, destination, artifactDigests);
  const approved = approvedConsumerLock();
  const peers = Object.fromEntries(
    artifacts.flatMap(({ manifest }) => requiredPeerEntries(manifest)),
  );
  const nodeTypesMajor =
    approved.importers['.'].devDependencies['@types/node'].version.split('.')[0];
  const cwd = join(temp, 'consumer');
  const examplePath = astro ? 'docs/astro.md' : 'README.md';
  const exampleFiles = astro ? astroExampleFiles : nodeExampleFiles;
  const example = readFileSync(join(root, examplePath), 'utf8');
  for (const [file, language] of Object.entries(exampleFiles)) {
    const body = exampleSection(example, examplePath, file, language);
    const destination = join(cwd, file);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, `${body}\n`);
  }
  const manifestPath = join(cwd, 'package.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const ranges = {
    ...peers,
    '@types/node': `^${nodeTypesMajor}.0.0`,
    'eslint-config-prettier': '^10.2.0',
  };
  if (astro) {
    const fixture = JSON.parse(readFileSync(join(root, astroImporter, 'package.json'), 'utf8'));
    for (const name of astroTools) {
      const specifier = `^${fixture.devDependencies[name]}`;
      assert.equal(
        manifest.devDependencies[name],
        fixture.devDependencies[name],
        `Documented Astro pin for ${name}`,
      );
      ranges[name] = specifier;
    }
    for (const name of [
      'eslint',
      'prettier',
      'typescript',
      'eslint-config-prettier',
      '@types/node',
    ]) {
      assert.equal(
        manifest.devDependencies[name],
        baseId(approved.importers['.'].devDependencies[name].version),
        `Documented Astro pin for ${name}`,
      );
    }
  }
  const expected = consumerSeed(approved, ranges, artifacts, {
    importers: astro ? ['.', astroImporter] : ['.'],
  });
  if (astro) {
    for (const [name, local] of Object.entries(expected.locals)) {
      manifest.devDependencies[name] = local.file;
    }
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  } else {
    manifest.devDependencies = {
      ...Object.fromEntries(
        Object.entries(expected.tools).map(([name, { specifier }]) => [name, specifier]),
      ),
      ...Object.fromEntries(
        Object.entries(expected.locals).map(([name, { file }]) => [name, file]),
      ),
    };
    writeFileSync(manifestPath, JSON.stringify(manifest));
  }

  const policy = parse(readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8'));
  assert.equal(policy.strictDepBuilds, true);
  assert.deepEqual(policy.allowBuilds, {});
  // Monorepo-internal dev remediations are not consumer-facing. Strip EXACTLY the approved ones and
  // fail closed on any other key, override or exclusion (do not silently strip or forward settings).
  assert.deepEqual(
    Object.keys(policy).filter(
      (key) => !devOnlyPolicyKeys.includes(key) && !forwardedPolicyKeys.includes(key),
    ),
    [],
    'Unexpected workspace policy keys',
  );
  assert.deepEqual(
    policy.overrides ?? {},
    { 'svgo@4.1.0>css-select': '7.0.0' },
    'Unexpected workspace overrides',
  );
  assert.deepEqual(
    policy.ignoredOptionalDependencies ?? [],
    ['sharp'],
    'Unexpected ignoredOptionalDependencies',
  );
  const consumerPolicy = Object.fromEntries(
    Object.entries(policy).filter(([key]) => forwardedPolicyKeys.includes(key)),
  );
  const consumerExclusions = {};
  if (astro) {
    const documented = parse(exampleSection(example, examplePath, 'pnpm-workspace.yaml', 'yaml'));
    assert.deepEqual(
      documented?.ignoredOptionalDependencies,
      ['sharp'],
      `Unexpected ignoredOptionalDependencies in ${examplePath} pnpm-workspace.yaml`,
    );
    assert.deepEqual(
      documented?.overrides,
      { 'svgo@4.1.0>css-select': '7.0.0' },
      `Unexpected overrides in ${examplePath} pnpm-workspace.yaml`,
    );
    consumerExclusions.ignoredOptionalDependencies = documented.ignoredOptionalDependencies;
    consumerExclusions.overrides = documented.overrides;
  }
  writeFileSync(
    join(cwd, 'pnpm-workspace.yaml'),
    astro
      ? stringify({ ...consumerExclusions, packages: [] })
      : stringify({ ...consumerPolicy, ...consumerExclusions, packages: [] }),
  );

  return {
    artifacts,
    approved,
    expected,
    cwd,
    lockPath: join(cwd, 'pnpm-lock.yaml'),
    ...consumerExclusions,
  };
}

export function resolveConsumerLock(
  pnpm,
  { cwd, lockPath, expected, ignoredOptionalDependencies },
  { offline, populate } = {},
) {
  const seed =
    ignoredOptionalDependencies === undefined
      ? expected.seed
      : { ...expected.seed, ignoredOptionalDependencies };
  const resolve = (policy) => {
    writeFileSync(lockPath, stringify(seed));
    pnpm([...install, '--lockfile-only', '--no-frozen-lockfile', policy], cwd);
  };
  try {
    resolve(populate ? '--prefer-offline' : '--offline');
  } catch (error) {
    if (
      populate ||
      offline ||
      process.env.npm_config_offline === 'true' ||
      !/ERR_PNPM_NO_OFFLINE_META\b/.test(`${error.stdout}\n${error.stderr}`)
    )
      throw error;
    // Ordinary CI can have the frozen workspace store without the registry metadata.
    resolve('--prefer-offline');
  }
  const resolved = readConsumerLock(lockPath);
  if (ignoredOptionalDependencies === undefined) return resolved;

  // Validate pnpm's profile metadata before passing the dependency graph to the closure check.
  // The frozen install still uses the complete lockfile and its original bytes.
  const { ignoredOptionalDependencies: recordedExclusions, ...lock } = resolved.lock;
  assert.deepEqual(recordedExclusions, ignoredOptionalDependencies, 'Consumer lock exclusions');
  return { lock, bytes: resolved.bytes };
}

export function resolveFreshConsumer(pnpm, { cwd, lockPath }, { offline } = {}) {
  const resolve = (...policy) => {
    pnpm([...install, '--lockfile-only', '--no-frozen-lockfile', ...policy], cwd);
  };
  if (offline) {
    // Provisioned offline store: resolve deterministically from it, no network.
    resolve('--offline');
  } else {
    // Online: a genuine fresh resolve with no --offline/--prefer-offline shortcut, so the lockfile
    // reflects what a consumer following the docs resolves today, not a stale local metadata cache.
    resolve();
  }
  return readConsumerLock(lockPath);
}

export function installConsumer(pnpm, { cwd, lockPath }, bytes, { offline = true } = {}) {
  assert.deepEqual(readFileSync(lockPath), bytes, 'Consumer lock changed before frozen install');
  pnpm([...install, '--frozen-lockfile', ...(offline ? ['--offline'] : [])], cwd);
  assert.deepEqual(readFileSync(lockPath), bytes, 'Frozen install changed the consumer lock');
}
