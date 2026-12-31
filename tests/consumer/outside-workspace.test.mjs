import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';
import { parse, stringify } from 'yaml';

import {
  BASE_ALLOWLIST,
  checkLicences,
  checkRegistryAudit,
  collectLicences,
  DEV_ONLY_EXCEPTIONS,
  isLicenceAllowed,
} from '../../scripts/check-security.mjs';
import { getVerifiedPnpm } from '../../scripts/check-toolchain.mjs';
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
  resolveFreshConsumer,
} from '../../scripts/lib/consumer-install.mjs';
import {
  assertConsumerClosure,
  assertPatchedDependency,
  assertRegistrySources,
  baseId,
  requiredProductionClosure,
} from '../../scripts/lib/consumer-lock.mjs';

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

function checkAstroNegativeControls(lock, expected, artifact) {
  const astroId = Object.keys(lock.packages).find((id) => /^astro@[0-9]/.test(id));
  expect(astroId, 'astro present in the consumer closure').toBeDefined();

  // The registry-source predicate rejects a non-registry source.
  const urlSource = structuredClone(lock);
  urlSource.packages[astroId].resolution = {
    tarball: 'https://example.invalid/astro.tgz',
    integrity: urlSource.packages[astroId].resolution.integrity,
  };
  expect(() => assertRegistrySources(urlSource, expected)).toThrow(
    /Unexpected resolution source for astro@/,
  );

  // The integrity-shape predicate rejects a malformed integrity.
  const badSri = structuredClone(lock);
  badSri.packages[astroId].resolution = { integrity: 'sha512-not-a-valid-integrity' };
  expect(() => assertRegistrySources(badSri, expected)).toThrow(
    /Missing or invalid integrity for astro@/,
  );

  // The patched-dependency predicate rejects a vulnerable domutils, independent of upstream state.
  expect(() =>
    assertPatchedDependency({ packages: { 'domutils@3.2.2': {} } }, 'domutils', '4.1.0'),
  ).toThrow(/below the patched minimum/);

  // The packed @netspan artifact must not ship a workspace specifier.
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

function consumerCli(cwd, env) {
  return (tool, ...args) => {
    const result = spawnSync(join(cwd, 'node_modules', '.bin', tool), args, {
      cwd,
      encoding: 'utf8',
      env,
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

function runAstroExample(cwd, env) {
  const cli = consumerCli(cwd, { ...env, ASTRO_TELEMETRY_DISABLED: '1' });
  // Check the documented files with the installed formatter after sync and build.
  for (const [tool, ...args] of [
    ['astro', 'sync'],
    ['astro', 'check'],
    ['astro', 'build'],
    ['eslint', '.'],
    ['prettier', '--check', '.'],
  ]) {
    const { status, stdout, stderr } = cli(tool, ...args);
    expect(status, `${tool} ${args.join(' ')}\n${stdout}\n${stderr}`).toBe(0);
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
    expect(status, diagnostic).toBe(1);
    expect(
      JSON.parse(stdout).flatMap(({ messages }) => messages.map(({ ruleId }) => ruleId)),
      diagnostic,
    ).toContain(rule);
  }
}

function requiredLicenceFailures(ids, licenceMap) {
  const failures = [];
  for (const id of ids) {
    const packageId = baseId(id);
    const separator = packageId.indexOf('@', 1);
    const name = packageId.slice(0, separator);
    const version = packageId.slice(separator + 1);
    const license = licenceMap.get(packageId);
    expect(license, `Missing licence for ${packageId}`).toBeDefined();
    if (!isLicenceAllowed(license, BASE_ALLOWLIST).ok || DEV_ONLY_EXCEPTIONS.has(name)) {
      failures.push({ name, version, license });
    }
  }
  return failures;
}

const REQUIRED_MANDATORY = [
  'eslint',
  'prettier',
  'typescript',
  'typescript-eslint',
  'globals',
  'eslint-plugin-simple-import-sort',
];

function assertRequiredFootprint(required) {
  expect(required.size, 'required production closure is non-empty').toBeGreaterThan(0);
  const ids = new Set([...required].map(baseId));
  for (const name of REQUIRED_MANDATORY) {
    expect(
      [...ids].some((id) => id.startsWith(`${name}@`)),
      name,
    ).toBe(true);
  }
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
      const installed = readdirSync(join(cwd, 'node_modules', '.pnpm'));
      for (const prefix of [...optionalAstroPeers.map((peer) => `${peer}@`), '@astrojs+']) {
        expect(
          installed.filter((entry) => entry.startsWith(prefix)),
          prefix,
        ).toEqual([]);
      }
      const licences = collectLicences((args) => JSON.parse(pnpm(args, cwd)));
      expect(licences.full.some(({ name }) => name === 'prettier')).toBe(true);
      expect(checkLicences(licences)).toEqual({ ok: true, failures: [] });
      runExample(cwd, env);
    });
  },
);

it(
  'installs and runs the Astro example outside the workspace from a fresh consumer resolve',
  { timeout: 300_000 },
  () => {
    withConsumerTemp((temp) => {
      // The Astro consumer's own frozen install must run against a store that no earlier operation has
      // warmed, so that removing { offline } from the production installConsumer call below genuinely
      // breaks verification. Use the provisioned/guarded store when a provision dir is set OR offline
      // is declared, so a declared-offline run with no provisioned store still fails closed in
      // controlledPnpm (as the Node consumer does). Otherwise resolve online against a fresh per-run
      // store that nothing has pre-populated.
      const useProvisionedStore =
        process.env.NETSPAN_CONSUMER_PROVISION_DIR !== undefined ||
        process.env.npm_config_offline === 'true';
      const { pnpm, env, offline } = useProvisionedStore
        ? controlledPnpm(temp)
        : controlledPnpm(temp, { populate: join(temp, 'astro-store') });
      const consumer = prepareConsumer(temp, pnpm, 'astro');
      const { artifacts, expected, cwd } = consumer;
      const exportsBySubpath = {
        '@netspan/eslint-config': './astro',
        '@netspan/prettier-config': './astro',
        '@netspan/tsconfig': './astro.json',
      };
      for (const artifact of artifacts) {
        assertPackedManifest(artifact, artifact.manifest);
        expect(
          Object.hasOwn(artifact.manifest.exports, exportsBySubpath[artifact.name]),
          artifact.name,
        ).toBe(true);
      }

      // Fresh resolve from the consumer's OWN documented policy (no monorepo seed).
      const { lock, bytes } = resolveFreshConsumer(pnpm, consumer, { offline });

      // The consumer's own workspace carries the documented security override + sharp exclusion,
      // and the resolved lock records the override (not inherited from the monorepo).
      const consumerPolicy = parse(readFileSync(join(cwd, 'pnpm-workspace.yaml'), 'utf8'));
      expect(consumerPolicy.overrides).toEqual({ 'svgo@4.1.0>css-select': '7.0.0' });
      expect(consumerPolicy.ignoredOptionalDependencies).toEqual(['sharp']);
      expect(lock.overrides).toEqual({ 'svgo@4.1.0>css-select': '7.0.0' });

      // Patched domutils (durable patched-minimum predicate, robust to patch drift) and the
      // remediated SVG-optimization chain. css-select stays exact (the override pins it to 7.0.0)
      // and svgo@4.1.0 stays exact (it is the override's scope).
      assertPatchedDependency(lock, 'domutils', '4.1.0');
      expect(Object.keys(lock.packages)).toContain('css-select@7.0.0');
      const svgoId = Object.keys(lock.snapshots).find((id) => id.startsWith('svgo@4.1.0'));
      expect(svgoId, 'svgo@4.1.0 present in the closure').toBeDefined();
      expect(lock.snapshots[svgoId].dependencies['css-select']).toBe('7.0.0');
      const cssSelectId = Object.keys(lock.snapshots).find((id) =>
        id.startsWith('css-select@7.0.0'),
      );
      expect(
        lock.snapshots[cssSelectId].dependencies.domutils,
        'css-select@7.0.0 resolves a patched domutils (asserted >= 4.1.0 above)',
      ).toBeDefined();

      // Sharp-free closure.
      const sharpFamily = /^(?:sharp@|@img\/)/;
      expect(Object.keys(lock.packages).filter((id) => sharpFamily.test(id))).toEqual([]);
      expect(Object.keys(lock.snapshots).filter((id) => sharpFamily.test(id))).toEqual([]);

      // Registry-source + integrity-shape predicates stay binding on the fresh consumer.
      assertRegistrySources(lock, expected);
      checkAstroNegativeControls(lock, expected, artifacts[0]);

      if (!offline) {
        // A fresh resolve WITHOUT the override currently yields a vulnerable domutils, which the
        // predicate rejects. This no-ops once svgo ships a patched css-select natively (the override
        // removal condition), so the control never depends on the vulnerability persisting.
        const controlCwd = join(temp, 'consumer-no-override');
        mkdirSync(controlCwd);
        copyFileSync(join(cwd, 'package.json'), join(controlCwd, 'package.json'));
        const noOverride = parse(readFileSync(join(cwd, 'pnpm-workspace.yaml'), 'utf8'));
        delete noOverride.overrides;
        writeFileSync(join(controlCwd, 'pnpm-workspace.yaml'), stringify(noOverride));
        const { lock: controlLock } = resolveFreshConsumer(pnpm, {
          cwd: controlCwd,
          lockPath: join(controlCwd, 'pnpm-lock.yaml'),
        });
        const vulnerableDomutils = Object.keys(controlLock.packages).some(
          (id) => /^domutils@[0-3]\./.test(id) || /^domutils@4\.0\./.test(id),
        );
        if (vulnerableDomutils) {
          expect(() => assertPatchedDependency(controlLock, 'domutils', '4.1.0')).toThrow(
            /below the patched minimum/,
          );
        }

        // Removing the sharp exclusion re-introduces the LGPL @img family, which the licence policy
        // rejects. This proves the un-approved closure is rejected.
        const sharpCwd = join(temp, 'consumer-with-sharp');
        mkdirSync(sharpCwd);
        copyFileSync(join(cwd, 'package.json'), join(sharpCwd, 'package.json'));
        const withSharp = parse(readFileSync(join(cwd, 'pnpm-workspace.yaml'), 'utf8'));
        delete withSharp.ignoredOptionalDependencies;
        writeFileSync(join(sharpCwd, 'pnpm-workspace.yaml'), stringify(withSharp));
        const sharpConsumer = { cwd: sharpCwd, lockPath: join(sharpCwd, 'pnpm-lock.yaml') };
        // Run this cache-warming control on its OWN isolated store. It resolves the full Astro closure
        // (plus sharp), so sharing the main store would populate the Astro tarballs and mask the
        // production install's dependence on online mode.
        const sharpStore = join(temp, 'sharp-store');
        mkdirSync(sharpStore);
        const { pnpm: sharpPnpm } = controlledPnpm(sharpStore, { populate: sharpStore });
        const { bytes: sharpBytes, lock: sharpLock } = resolveFreshConsumer(
          sharpPnpm,
          sharpConsumer,
        );
        expect(Object.keys(sharpLock.packages).some((id) => sharpFamily.test(id))).toBe(true);
        installConsumer(sharpPnpm, sharpConsumer, sharpBytes, { offline: false });
        const sharpLicences = collectLicences((args) => JSON.parse(sharpPnpm(args, sharpCwd)));
        const sharpResult = checkLicences(sharpLicences);
        expect(sharpResult.ok).toBe(false);
        expect(sharpResult.failures.some(({ name }) => name.startsWith('@img/'))).toBe(true);

        // The remediated consumer closure has no HIGH or CRITICAL advisories. checkRegistryAudit
        // fails CLOSED on a non-zero exit, a registry error, or an unparseable body (it uses the
        // hash-verified pnpm, the consumer cwd and a non-offline env).
        const auditResult = checkRegistryAudit((args) =>
          spawnSync(getVerifiedPnpm(), args, {
            cwd,
            env: { ...env, npm_config_offline: 'false' },
            encoding: 'utf8',
          }),
        );
        expect(auditResult).toEqual({ ok: true });
        // Negative control: a registry failure (non-zero exit) is rejected, not read as clean.
        expect(
          checkRegistryAudit(() => ({
            status: 1,
            stdout: '',
            stderr: 'Failed to request the audit endpoint',
          })).ok,
        ).toBe(false);
        // Negative control: a CLEAN audit report with a non-zero exit is still rejected. This isolates
        // the exit-status check specifically -- a variant that ignored the exit code would wrongly
        // accept this clean-looking body.
        expect(
          checkRegistryAudit(() => ({
            status: 1,
            stdout: JSON.stringify({
              metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0 } },
            }),
            stderr: '',
          })).ok,
        ).toBe(false);
      }

      execFileSync(process.execPath, [join(root, 'scripts/check-security.mjs'), 'local'], {
        cwd: root,
        env: { ...env, SECRET_PATTERNS: join(root, 'scripts/secret-patterns.txt') },
      });
      installConsumer(pnpm, consumer, bytes, { offline });
      const installed = readdirSync(join(cwd, 'node_modules', '.pnpm'));
      expect(installed.filter((entry) => /^(?:sharp@|@img[+/])/.test(entry))).toEqual([]);

      const licences = collectLicences((args) => JSON.parse(pnpm(args, cwd)));
      expect(licences.full.some(({ name }) => name === 'astro')).toBe(true);
      expect(checkLicences(licences)).toEqual({ ok: true, failures: [] });
      const licenceMap = new Map(
        licences.full.map(({ name, version, license }) => [`${name}@${version}`, license]),
      );

      // Required-peer PRODUCTION licence enforcement is non-vacuous.
      const required = requiredProductionClosure(lock, expected);
      assertRequiredFootprint(required);
      expect(() => assertRequiredFootprint(new Set())).toThrow();
      expect(requiredLicenceFailures(required, licenceMap)).toEqual([]);

      // The optional accessibility peer puts axe-core in the FULL closure only, never the required one.
      expect(licences.full.some(({ name }) => name === 'axe-core')).toBe(true);
      const requiredPackages = new Set([...required].map(baseId));
      for (const { name, version } of licences.full) {
        if (!DEV_ONLY_EXCEPTIONS.has(name)) continue;
        expect(requiredPackages.has(`${name}@${version}`), `${name}@${version}`).toBe(false);
      }

      // A disallowed licence inside the required closure is rejected.
      const restrictedLicence = 'MPL-2.0';
      expect(isLicenceAllowed(restrictedLicence, BASE_ALLOWLIST).ok).toBe(false);
      const controlId = 'licence-control@1.0.0';
      expect(
        requiredLicenceFailures(new Set([controlId]), new Map([[controlId, restrictedLicence]])),
      ).toEqual([{ name: 'licence-control', version: '1.0.0', license: restrictedLicence }]);

      runAstroExample(cwd, env);
    });
  },
);
