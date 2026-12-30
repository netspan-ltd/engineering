import { expect, it } from 'vitest';

import { assertConsumerClosure, consumerSeed } from '../../scripts/lib/consumer-lock.mjs';

const resolution = { integrity: `sha512-${'A'.repeat(86)}==` };
const optional = (...names) => ({
  peerDependencies: Object.fromEntries(names.map((name) => [name, '*'])),
  peerDependenciesMeta: Object.fromEntries(names.map((name) => [name, { optional: true }])),
});

// A root graph in which something outside the consumer's inputs satisfies linter's optional peers.
function approvedGraph() {
  const linter = '1.0.0(loader@1.0.0)(parser@1.0.0)';
  return {
    lockfileVersion: '9.0',
    settings: { autoInstallPeers: false },
    importers: {
      '.': {
        devDependencies: {
          linter: { specifier: '1.0.0', version: linter },
          parser: { specifier: '1.0.0', version: '1.0.0' },
          plugin: { specifier: '1.0.0', version: `1.0.0(linter@${linter})` },
        },
      },
    },
    packages: {
      'linter@1.0.0': { resolution, ...optional('loader', 'parser') },
      'loader@1.0.0': { resolution },
      'parser@1.0.0': { resolution },
      'plugin@1.0.0': { resolution, peerDependencies: { linter: '*' } },
    },
    snapshots: {
      [`linter@${linter}`]: { optionalDependencies: { loader: '1.0.0', parser: '1.0.0' } },
      'loader@1.0.0': {},
      'parser@1.0.0': {},
      [`plugin@1.0.0(linter@${linter})`]: { dependencies: { linter } },
    },
  };
}

const ranges = { linter: '1.0.0', parser: '1.0.0', plugin: '1.0.0' };

function consumerLock(approved, { tools }) {
  const linter = '1.0.0(parser@1.0.0)';
  return structuredClone({
    lockfileVersion: approved.lockfileVersion,
    settings: approved.settings,
    importers: { '.': { devDependencies: tools } },
    packages: Object.fromEntries(
      ['linter@1.0.0', 'parser@1.0.0', 'plugin@1.0.0'].map((id) => [
        id,
        { resolution: approved.packages[id].resolution },
      ]),
    ),
    snapshots: {
      [`linter@${linter}`]: { optionalDependencies: { parser: '1.0.0' } },
      'parser@1.0.0': {},
      [`plugin@1.0.0(linter@${linter})`]: { dependencies: { linter } },
    },
  });
}

it('drops only the optional peer that the consumer inputs never install', () => {
  const approved = approvedGraph();
  const expected = consumerSeed(approved, ranges, []);

  // loader is absent; parser is also optional for linter but is a consumer input, so it stays.
  expect(expected.tools.linter.version).toBe('1.0.0(parser@1.0.0)');
  expect(expected.tools.plugin.version).toBe('1.0.0(linter@1.0.0(parser@1.0.0))');
  expect(expected.snapshots).toEqual(consumerLock(approved, expected).snapshots);
  expect(() =>
    assertConsumerClosure(consumerLock(approved, expected), approved, expected),
  ).not.toThrow();
  expect(approved).toEqual(approvedGraph());
});

it('keeps an absent peer that is not declared optional, so the closure fails closed', () => {
  const approved = approvedGraph();
  delete approved.packages['linter@1.0.0'].peerDependenciesMeta.loader;
  const expected = consumerSeed(approved, ranges, []);

  expect(expected.tools.linter.version).toBe('1.0.0(loader@1.0.0)(parser@1.0.0)');
});

it.each([
  [
    'an unexpected peer',
    (lock) => {
      lock.snapshots['linter@1.0.0(parser@1.0.0)'].optionalDependencies.loader = '1.0.0';
    },
    'Unapproved optionalDependencies for linter@',
  ],
  [
    'a substituted peer version',
    (lock) => {
      lock.snapshots['plugin@1.0.0(linter@1.0.0(parser@1.0.0))'].dependencies.linter = '2.0.0';
    },
    'Unapproved dependencies for plugin@',
  ],
  [
    'a missing required peer',
    (lock) => {
      delete lock.snapshots['plugin@1.0.0(linter@1.0.0(parser@1.0.0))'].dependencies.linter;
    },
    'Unapproved dependencies for plugin@',
  ],
])('rejects %s in the derived closure', (_name, mutate, diagnostic) => {
  const approved = approvedGraph();
  const expected = consumerSeed(approved, ranges, []);
  const lock = consumerLock(approved, expected);
  expect(() => assertConsumerClosure(lock, approved, expected)).not.toThrow();
  mutate(lock);
  expect(() => assertConsumerClosure(lock, approved, expected)).toThrow(diagnostic);
});
