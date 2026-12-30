import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';
import { parse } from 'yaml';

import { checkLicences, collectLicences } from '../../scripts/check-security.mjs';
import {
  assertPackedManifest,
  controlledPnpm,
  root,
  withConsumerTemp,
} from '../../scripts/lib/consumer-artifacts.mjs';
import {
  installConsumer,
  prepareConsumer,
  resolveConsumerLock,
} from '../../scripts/lib/consumer-install.mjs';
import { assertConsumerClosure } from '../../scripts/lib/consumer-lock.mjs';

it('rejects a metadata miss without a registry retry in provisioned mode', () => {
  const miss = Object.assign(new Error('metadata missing'), { stdout: 'ERR_PNPM_NO_OFFLINE_META' });
  const pnpm = vi.fn(() => {
    throw miss;
  });
  vi.stubEnv('npm_config_offline', 'false');
  try {
    withConsumerTemp((cwd) => {
      const consumer = { cwd, lockPath: join(cwd, 'pnpm-lock.yaml'), expected: { seed: {} } };
      expect(() => resolveConsumerLock(pnpm, consumer, { offline: true })).toThrow(
        'metadata missing',
      );
      expect(pnpm.mock.calls.map(([args]) => args.at(-1))).toEqual(['--offline']);
    });
  } finally {
    vi.unstubAllEnvs();
  }
});

function checkNegativeControls(lock, approved, expected, artifact) {
  const id = `eslint@${expected.tools.eslint.version}`;
  expect(lock.packages[id]).toBeDefined();

  const unknown = structuredClone(lock);
  unknown.packages['eslint@999.0.0'] = unknown.packages[id];
  delete unknown.packages[id];
  expect(() => assertConsumerClosure(unknown, approved, expected)).toThrow(
    /Unknown external resolution eslint@999/,
  );

  const mismatch = structuredClone(lock);
  const integrity = mismatch.packages[id].resolution.integrity;
  const different = integrity[7] === 'A' ? 'B' : 'A';
  mismatch.packages[id].resolution.integrity = `sha512-${different}${integrity.slice(8)}`;
  expect(() => assertConsumerClosure(mismatch, approved, expected)).toThrow(
    /Integrity mismatch for eslint/,
  );

  const source = structuredClone(lock);
  source.packages[id].resolution.tarball = 'https://example.invalid/eslint.tgz';
  expect(() => assertConsumerClosure(source, approved, expected)).toThrow(
    /Unexpected resolution source for eslint/,
  );

  // Peer context: eslint-config-prettier requires eslint as a peer.
  const prettierConfig = `eslint-config-prettier@${expected.tools['eslint-config-prettier'].version}`;
  expect(lock.snapshots[prettierConfig].dependencies.eslint).toBe(expected.tools.eslint.version);

  const unexpectedPeer = structuredClone(lock);
  const decorated = `${expected.tools.eslint.version}(somepeer@1.0.0)`;
  unexpectedPeer.importers['.'].devDependencies.eslint.version = decorated;
  unexpectedPeer.snapshots[`eslint@${decorated}`] = unexpectedPeer.snapshots[id];
  delete unexpectedPeer.snapshots[id];
  expect(() => assertConsumerClosure(unexpectedPeer, approved, expected)).toThrow(
    /Substituted consumer tool eslint/,
  );

  const substitutedPeer = structuredClone(lock);
  substitutedPeer.snapshots[prettierConfig].dependencies.eslint = '9.0.0';
  expect(() => assertConsumerClosure(substitutedPeer, approved, expected)).toThrow(
    /Unapproved dependencies for eslint-config-prettier@/,
  );

  const missingPeer = structuredClone(lock);
  delete missingPeer.snapshots[prettierConfig].dependencies.eslint;
  expect(() => assertConsumerClosure(missingPeer, approved, expected)).toThrow(
    /Unapproved dependencies for eslint-config-prettier@/,
  );

  const shippedLink = structuredClone(artifact.manifest);
  shippedLink.dependencies = { ...shippedLink.dependencies, '@netspan/tsconfig': 'workspace:*' };
  expect(() => assertPackedManifest(artifact, shippedLink)).toThrow(/ships a workspace specifier/);
}

function closureFixture() {
  const file = 'file:../artifacts/netspan-fixture-1.0.0.tgz';
  const localId = `@netspan/fixture@${file}`;
  const nativeId = 'native-helper@1.0.0';
  const resolution = { integrity: `sha512-${'A'.repeat(86)}==` };
  const tools = {
    tool: { specifier: '^1.0.0', version: '1.0.0' },
    helper: { specifier: '*', version: '1.0.0' },
  };
  const dependencies = { tool: '1.0.0', helper: '2.0.0' };
  const optionalDependencies = { 'native-helper': '1.0.0' };
  const expected = {
    tools,
    locals: { '@netspan/fixture': { file, version: '1.0.0', dependencies } },
  };
  const packages = {
    'tool@1.0.0': { name: 'tool', version: '1.0.0', resolution },
    'helper@1.0.0': { resolution },
    'helper@2.0.0': { resolution },
    [nativeId]: { resolution, os: ['linux'], cpu: ['x64'], libc: ['musl'] },
  };
  const snapshots = {
    'tool@1.0.0': { id: 'tool@1.0.0', dependencies: { helper: '1.0.0' }, optionalDependencies },
    'helper@1.0.0': { optionalDependencies: { ...optionalDependencies } },
    'helper@2.0.0': {},
    [nativeId]: { optional: true },
  };
  const approved = {
    lockfileVersion: '9.0',
    settings: { autoInstallPeers: true, excludeLinksFromLockfile: false },
    packages: { ...packages, 'unused@1.0.0': { resolution } },
    snapshots: { ...snapshots, 'helper@1.0.0(tool@1.0.0)': {} },
  };
  const lock = structuredClone({
    lockfileVersion: approved.lockfileVersion,
    settings: approved.settings,
    importers: {
      '.': {
        devDependencies: { ...tools, '@netspan/fixture': { specifier: file, version: file } },
      },
    },
    packages: {
      ...packages,
      [localId]: {
        name: '@netspan/fixture',
        version: '1.0.0',
        resolution: { ...resolution, tarball: file },
      },
    },
    snapshots: { ...snapshots, [localId]: { dependencies, id: file } },
  });
  return { approved, lock, expected, localId, nativeId };
}

it('accepts the root shorthand and each approved packed snapshot source encoding', () => {
  const { lock, approved, expected, localId } = closureFixture();
  lock.devDependencies = lock.importers['.'].devDependencies;
  delete lock.importers;
  delete lock.packages[localId].name;
  delete lock.packages[localId].version;
  expect(() => assertConsumerClosure(lock, approved, expected)).not.toThrow();
  lock.snapshots[localId].id = localId;
  expect(() => assertConsumerClosure(lock, approved, expected)).not.toThrow();
  delete lock.snapshots[localId].id;
  expect(() => assertConsumerClosure(lock, approved, expected)).not.toThrow();
});

it.each([
  [
    'a changed lockfile version',
    ({ lock }) => {
      lock.lockfileVersion = '8.0';
    },
    'Consumer lockfile version',
  ],
  [
    'a changed autoInstallPeers value',
    ({ lock }) => {
      lock.settings.autoInstallPeers = false;
    },
    'Consumer lock settings',
  ],
  [
    'a changed excludeLinksFromLockfile value',
    ({ lock }) => {
      lock.settings.excludeLinksFromLockfile = true;
    },
    'Consumer lock settings',
  ],
  [
    'an extra setting alongside the approved setting values',
    ({ lock }) => {
      lock.settings.peersSuffixMaxLength = 10;
    },
    'Consumer lock settings',
  ],
  [
    'a second importer alongside the unchanged root importer',
    ({ lock }) => {
      lock.importers.other = { devDependencies: lock.importers['.'].devDependencies };
    },
    'Expected only a single consumer importer',
  ],
  [
    'duplicate importer forms with identical dependencies',
    ({ lock }) => {
      lock.devDependencies = lock.importers['.'].devDependencies;
    },
    'Duplicate consumer importer',
  ],
  [
    'an omitted root tool whose resolution stays reachable',
    ({ lock }) => {
      delete lock.importers['.'].devDependencies.tool;
    },
    'Consumer root dependency names',
  ],
  [
    'local importer metadata beyond the approved specifier and version',
    ({ lock }) => {
      lock.importers['.'].devDependencies['@netspan/fixture'].source = 'registry';
    },
    'Unexpected packed dependency source for @netspan/fixture',
  ],
  [
    'a reachable resolution absent from the approved package records',
    ({ approved }) => {
      delete approved.packages['tool@1.0.0'];
    },
    'Unknown external resolution tool@1.0.0',
  ],
  [
    'a registry resolution for a reachable @netspan package',
    ({ lock, approved }) => {
      const id = '@netspan/other@1.0.0';
      for (const record of [lock, approved]) {
        record.packages[id] = { resolution: record.packages['tool@1.0.0'].resolution };
        record.snapshots[id] = {};
        record.snapshots['tool@1.0.0'].dependencies['@netspan/other'] = '1.0.0';
      }
    },
    'Unexpected registry source for local package @netspan/other@1.0.0',
  ],
  [
    'a substituted external name with the original resolution and snapshot IDs',
    ({ lock }) => {
      lock.packages['tool@1.0.0'].name = 'substitute';
    },
    'Substituted external name for tool@1.0.0',
  ],
  [
    'a substituted external version with the original resolution and snapshot IDs',
    ({ lock }) => {
      lock.packages['tool@1.0.0'].version = '2.0.0';
    },
    'Substituted external version for tool@1.0.0',
  ],
  [
    'an explicit external tarball URL even when the approval fixture also lists it',
    ({ lock, approved }) => {
      const resolution = {
        ...lock.packages['tool@1.0.0'].resolution,
        tarball: 'https://example.invalid/tool.tgz',
      };
      lock.packages['tool@1.0.0'].resolution = resolution;
      approved.packages['tool@1.0.0'].resolution = resolution;
    },
    'Unexpected resolution source for tool@1.0.0',
  ],
  [
    'malformed external integrity even when it matches the approval fixture',
    ({ lock, approved }) => {
      const resolution = { integrity: 'sha512-invalid' };
      lock.packages['tool@1.0.0'].resolution = resolution;
      approved.packages['tool@1.0.0'].resolution = resolution;
    },
    'Missing or invalid integrity for tool@1.0.0',
  ],
  [
    'a substituted local name with the original tarball and integrity',
    ({ lock, localId }) => {
      lock.packages[localId].name = '@netspan/substitute';
    },
    'Packed package name for @netspan/fixture',
  ],
  [
    'a substituted local version with the original tarball and integrity',
    ({ lock, localId }) => {
      lock.packages[localId].version = '2.0.0';
    },
    'Packed package version for @netspan/fixture',
  ],
  [
    'an extra local directory source alongside the approved tarball and integrity',
    ({ lock, localId }) => {
      lock.packages[localId].resolution.directory = '../substitute';
    },
    'Unexpected local resolution source for @netspan/fixture',
  ],
  [
    'malformed local integrity for the approved tarball',
    ({ lock, localId }) => {
      lock.packages[localId].resolution.integrity = 'sha512-invalid';
    },
    'Missing or invalid tarball integrity for @netspan/fixture',
  ],
  [
    'a substituted external snapshot source with all edges intact',
    ({ lock }) => {
      lock.snapshots['tool@1.0.0'].id = 'https://example.invalid/tool.tgz';
    },
    'Unexpected snapshot source for tool@1.0.0',
  ],
  [
    'a substituted local snapshot source with the approved tarball resolution intact',
    ({ lock, localId }) => {
      lock.snapshots[localId].id = 'file:../other/netspan-fixture-1.0.0.tgz';
    },
    'Unexpected snapshot source for @netspan/fixture',
  ],
  [
    'a substituted dependency edge to an otherwise approved and reachable version',
    ({ lock }) => {
      lock.snapshots['tool@1.0.0'].dependencies.helper = '2.0.0';
    },
    'Unapproved dependencies for tool@1.0.0',
  ],
  [
    'a removed optional edge whose target is still reachable',
    ({ lock }) => {
      delete lock.snapshots['tool@1.0.0'].optionalDependencies['native-helper'];
    },
    'Unapproved optionalDependencies for tool@1.0.0',
  ],
  [
    'a substituted root tool version while both versions remain reachable',
    ({ lock }) => {
      lock.importers['.'].devDependencies.helper.version = '2.0.0';
    },
    'Substituted consumer tool helper',
  ],
  [
    'a changed root tool specifier with the same resolution',
    ({ lock }) => {
      lock.importers['.'].devDependencies.tool.specifier = '*';
    },
    'Substituted consumer tool tool',
  ],
  [
    'an extra top-level lock setting',
    ({ lock }) => {
      lock.overrides = { helper: '2.0.0' };
    },
    'Unexpected consumer lock settings or resolution sources',
  ],
  ...Object.entries({ os: 'darwin', cpu: 'arm64', libc: 'glibc' }).map(([field, extra]) => [
    `a broadened ${field} constraint on a reachable optional dependency`,
    ({ lock, nativeId }) => {
      lock.packages[nativeId][field].push(extra);
    },
    `Unapproved ${field} for native-helper@1.0.0`,
  ]),
  [
    'a reachable platform dependency with its optional flag removed',
    ({ lock, nativeId }) => {
      delete lock.snapshots[nativeId].optional;
    },
    'Unapproved optional flag for native-helper@1.0.0',
  ],
  [
    'a substituted local tarball directory with its original filename and integrity',
    ({ lock, localId }) => {
      lock.packages[localId].resolution.tarball = 'file:../other/netspan-fixture-1.0.0.tgz';
    },
    'Unexpected local tarball for @netspan/fixture',
  ],
  [
    'an unreachable approved snapshot of a reachable package',
    ({ lock, approved }) => {
      const id = 'helper@1.0.0(tool@1.0.0)';
      lock.snapshots[id] = structuredClone(approved.snapshots[id]);
    },
    'Unreachable dependency snapshots',
  ],
  [
    'an unreachable approved package resolution',
    ({ lock, approved }) => {
      lock.packages['unused@1.0.0'] = structuredClone(approved.packages['unused@1.0.0']);
    },
    'Unreachable package resolutions',
  ],
])('rejects %s', (_name, mutate, diagnostic) => {
  const fixture = closureFixture();
  const { lock, approved, expected } = fixture;
  expect(() => assertConsumerClosure(lock, approved, expected)).not.toThrow();
  mutate(fixture);
  expect(() => assertConsumerClosure(lock, approved, expected)).toThrow(diagnostic);
});

function runExample(cwd, env) {
  const cli = (tool, ...args) => {
    const result = spawnSync(join(cwd, 'node_modules', '.bin', tool), args, {
      cwd,
      encoding: 'utf8',
      env,
    });
    if (result.error) throw result.error;
    return result;
  };
  for (const [tool, ...args] of [
    ['eslint', 'src/legacy.ts'],
    ['prettier', '--check', 'src/legacy.ts'],
    ['tsc', '-p', 'tsconfig.json', '--noEmit'],
  ]) {
    const { status, stdout, stderr } = cli(tool, ...args);
    expect(status, `${tool}\n${stdout}\n${stderr}`).toBe(0);
  }

  // The same code outside the override's file scope must trigger the base diagnostic.
  copyFileSync(join(cwd, 'src/legacy.ts'), join(cwd, 'src/regular.ts'));
  const { status, stdout, stderr } = cli('eslint', '--format', 'json', 'src/regular.ts');
  expect(status, `${stdout}\n${stderr}`).toBe(1);
  expect(
    JSON.parse(stdout).flatMap(({ messages }) => messages.map(({ ruleId }) => ruleId)),
  ).toEqual(['eqeqeq']);
}

it(
  'installs and runs the README example outside the workspace with the approved consumer closure',
  { timeout: 120_000 },
  () => {
    withConsumerTemp((temp) => {
      const { pnpm, env, offline } = controlledPnpm(temp);
      const consumer = prepareConsumer(temp, pnpm);
      const { artifacts, approved, expected, cwd } = consumer;
      const optionalAstroPeers = [
        'astro',
        'eslint-plugin-astro',
        'astro-eslint-parser',
        'eslint-plugin-jsx-a11y-x',
        'prettier-plugin-astro',
      ];
      const { devDependencies } = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
      for (const peer of optionalAstroPeers) {
        expect(devDependencies).not.toHaveProperty(peer);
      }
      const { lock, bytes } = resolveConsumerLock(pnpm, consumer, { offline });
      // The monorepo-only dev remediations must not reach the simulated consumer.
      expect(lock.overrides).toBeUndefined();
      const consumerPolicy = parse(readFileSync(join(cwd, 'pnpm-workspace.yaml'), 'utf8'));
      expect(consumerPolicy).not.toHaveProperty('overrides');
      expect(consumerPolicy).not.toHaveProperty('ignoredOptionalDependencies');
      const lockedPackageIds = Object.keys(lock.packages);
      for (const peer of optionalAstroPeers) {
        expect(
          lockedPackageIds.some((id) => id.startsWith(`${peer}@`)),
          peer,
        ).toBe(false);
      }
      assertConsumerClosure(lock, approved, expected);
      checkNegativeControls(lock, approved, expected, artifacts[0]);
      execFileSync(process.execPath, [join(root, 'scripts/check-security.mjs'), 'local'], {
        cwd: root,
        env: { ...env, SECRET_PATTERNS: join(root, 'scripts/secret-patterns.txt') },
      });
      installConsumer(pnpm, consumer, bytes);
      const licences = collectLicences((args) => JSON.parse(pnpm(args, cwd)));
      expect(licences.full.some(({ name }) => name === 'prettier')).toBe(true);
      expect(checkLicences(licences)).toEqual({ ok: true, failures: [] });
      runExample(cwd, env);
    });
  },
);
