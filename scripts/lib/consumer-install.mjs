import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { parse, stringify } from 'yaml';

import { packConsumerArtifacts, root } from './consumer-artifacts.mjs';
import {
  approvedConsumerLock,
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
const exampleFiles = {
  'package.json': 'json',
  'eslint.config.mjs': 'js',
  'tsconfig.json': 'json',
  'src/legacy.ts': 'ts',
};

export function prepareConsumer(temp, pnpm) {
  const artifacts = packConsumerArtifacts(join(temp, 'artifacts'), pnpm);
  const approved = approvedConsumerLock();
  const peers = Object.fromEntries(
    artifacts.flatMap(({ manifest }) => requiredPeerEntries(manifest)),
  );
  const nodeTypesMajor =
    approved.importers['.'].devDependencies['@types/node'].version.split('.')[0];
  const expected = consumerSeed(
    approved,
    {
      ...peers,
      '@types/node': `^${nodeTypesMajor}.0.0`,
      'eslint-config-prettier': '^10.2.0',
    },
    artifacts,
  );

  const cwd = join(temp, 'consumer');
  mkdirSync(join(cwd, 'src'), { recursive: true });
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  for (const [file, language] of Object.entries(exampleFiles)) {
    const opening = `### \`${file}\`\n\n\`\`\`${language}\n`;
    const body = readme.split(opening)[1]?.split('\n```')[0];
    assert.ok(body, `Missing runnable README example for ${file}`);
    writeFileSync(join(cwd, file), `${body}\n`);
  }
  const manifestPath = join(cwd, 'package.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  manifest.devDependencies = {
    ...Object.fromEntries(
      Object.entries(expected.tools).map(([name, { specifier }]) => [name, specifier]),
    ),
    ...Object.fromEntries(Object.entries(expected.locals).map(([name, { file }]) => [name, file])),
  };
  writeFileSync(manifestPath, JSON.stringify(manifest));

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
  writeFileSync(join(cwd, 'pnpm-workspace.yaml'), stringify({ ...consumerPolicy, packages: [] }));

  return { artifacts, approved, expected, cwd, lockPath: join(cwd, 'pnpm-lock.yaml') };
}

export function resolveConsumerLock(pnpm, { cwd, lockPath, expected }, { offline, populate } = {}) {
  const resolve = (policy) => {
    writeFileSync(lockPath, stringify(expected.seed));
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
  return readConsumerLock(lockPath);
}

export function installConsumer(pnpm, { cwd, lockPath }, bytes, { offline = true } = {}) {
  assert.deepEqual(readFileSync(lockPath), bytes, 'Consumer lock changed before frozen install');
  pnpm([...install, '--frozen-lockfile', ...(offline ? ['--offline'] : [])], cwd);
  assert.deepEqual(readFileSync(lockPath), bytes, 'Frozen install changed the consumer lock');
}
