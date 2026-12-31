import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parseAllDocuments } from 'yaml';

import { root } from './consumer-artifacts.mjs';

const sri = /^sha512-[A-Za-z0-9+/]{86}==$/;
const dependencyFields = ['dependencies', 'optionalDependencies'];

function lockDocuments(bytes, path) {
  return parseAllDocuments(bytes.toString('utf8')).map((document) => {
    assert.deepEqual(document.errors, [], `Invalid lockfile at ${path}`);
    return document.toJS();
  });
}

export function approvedConsumerLock() {
  // pnpm stores its package-manager resolutions in a separate document.
  const path = join(root, 'pnpm-lock.yaml');
  const documents = lockDocuments(readFileSync(path), path);
  const workspace = documents.filter((lock) => lock.importers?.['.']?.devDependencies);
  assert.equal(workspace.length, 1, 'Expected one tracked workspace dependency lock');
  return workspace[0];
}

export function readConsumerLock(path) {
  const bytes = readFileSync(path);
  const documents = lockDocuments(bytes, path);
  assert.equal(documents.length, 1, 'The consumer must have one dependency lock document');
  return { lock: documents[0], bytes };
}

export function requiredPeerEntries(manifest) {
  return Object.entries(manifest.peerDependencies ?? {}).filter(
    ([name]) => manifest.peerDependenciesMeta?.[name]?.optional !== true,
  );
}

export const baseId = (snapshotId) => snapshotId.split('(')[0];
const idName = (id) => id.slice(0, id.indexOf('@', 1));

function optionalPeerNames(approved, id) {
  const { peerDependencies = {}, peerDependenciesMeta = {} } = approved.packages[baseId(id)];
  return Object.keys(peerDependencies).filter(
    (name) => peerDependenciesMeta[name]?.optional === true,
  );
}

// pnpm writes peer context as BASE(name@VERSION)..., where VERSION may carry its own groups.
// Only the groups naming one of the absent peers are removed.
function withoutPeers(version, absent) {
  const open = version.indexOf('(');
  if (open === -1) return version;
  let result = version.slice(0, open);
  let depth = 0;
  let start = open;
  for (let index = open; index < version.length; index += 1) {
    if (version[index] === '(') {
      if (depth === 0) start = index + 1;
      depth += 1;
    } else if (version[index] === ')') {
      depth -= 1;
      if (depth !== 0) continue;
      const peer = version.slice(start, index);
      const at = peer.indexOf('@', 1);
      assert.ok(at > 0, `Unsupported peer suffix in ${version}`);
      const name = peer.slice(0, at);
      if (!absent.has(name)) result += `(${name}@${withoutPeers(peer.slice(at + 1), absent)})`;
    } else {
      assert.ok(depth > 0, `Malformed peer suffix in ${version}`);
    }
  }
  assert.equal(depth, 0, `Malformed peer suffix in ${version}`);
  return result;
}

// Approved snapshots reachable from the roots, without the optional-peer edges that `skips` names.
function reachableSnapshots(approved, roots, skips) {
  const reached = new Map();
  const pending = [...roots];
  while (pending.length) {
    const id = pending.pop();
    if (reached.has(id)) continue;
    const snapshot = approved.snapshots[id];
    assert.ok(snapshot, `Missing approved dependency snapshot for ${id}`);
    const optionalPeers = optionalPeerNames(approved, id);
    const edges = dependencyFields.map((field) => [
      field,
      Object.entries(snapshot[field] ?? {}).filter(
        ([name]) => !(optionalPeers.includes(name) && skips(name)),
      ),
    ]);
    reached.set(id, { snapshot, edges });
    for (const [name, version] of edges.flatMap(([, entries]) => entries)) {
      pending.push(`${name}@${version}`);
    }
  }
  return reached;
}

// The approved graph as a consumer with these direct inputs sees it. Nothing here reads the
// consumer's own lock. Without peer auto-install, an optional peer is present only if something
// else requires it; the root workspace can satisfy one (jiti) that such a consumer never gets.
function consumerContext(approved, roots) {
  const required = [...reachableSnapshots(approved, roots, () => true).keys()];
  const present = new Set(required.map(idName));
  const absent = new Set(
    required.flatMap((id) => optionalPeerNames(approved, id)).filter((name) => !present.has(name)),
  );
  const snapshots = {};
  const reached = reachableSnapshots(approved, roots, (name) => absent.has(name));
  for (const [id, { snapshot, edges }] of reached) {
    const view = { ...snapshot };
    for (const [field, entries] of edges) {
      delete view[field];
      if (entries.length) {
        view[field] = Object.fromEntries(
          entries.map(([name, version]) => [name, withoutPeers(version, absent)]),
        );
      }
    }
    const key = withoutPeers(id, absent);
    if (Object.hasOwn(snapshots, key)) {
      assert.deepEqual(view, snapshots[key], `Ambiguous consumer dependency snapshot ${key}`);
    }
    snapshots[key] = view;
  }
  return { absent, snapshots };
}

export function consumerSeed(approved, ranges, artifacts, { importers = ['.'] } = {}) {
  const approvedTools = {};
  // Apply the root last so workspace links retain their root-relative form.
  for (const importer of [...importers.filter((name) => name !== '.'), '.']) {
    const { dependencies, devDependencies } = approved.importers[importer];
    Object.assign(approvedTools, dependencies, devDependencies);
  }
  // The consumer's direct inputs: its tools and the dependencies of the packed packages.
  const roots = [
    ...Object.keys(ranges).map((name) => `${name}@${approvedTools[name].version}`),
    ...artifacts.flatMap(({ dir }) =>
      Object.entries(approved.importers[dir].dependencies ?? {}).map(
        ([name, { version }]) => `${name}@${version}`,
      ),
    ),
  ];
  const { absent, snapshots } = consumerContext(approved, roots);
  const tools = Object.fromEntries(
    Object.entries(ranges).map(([name, specifier]) => [
      name,
      { specifier, version: withoutPeers(approvedTools[name].version, absent) },
    ]),
  );

  const locals = Object.fromEntries(
    artifacts.map(({ dir, filename, manifest }) => {
      const { name } = manifest;
      assert.deepEqual(approvedTools[name], { specifier: 'workspace:*', version: `link:${dir}` });
      const file = `file:../artifacts/${filename}`;
      const peers = requiredPeerEntries(manifest);
      // With peer auto-install disabled, workspace importers record only direct dependencies.
      const declarations = { ...manifest.dependencies };
      if (approved.settings.autoInstallPeers)
        Object.assign(declarations, Object.fromEntries(peers));
      const workspace = approved.importers[dir].dependencies ?? {};
      assert.deepEqual(
        Object.fromEntries(
          Object.entries(workspace).map(([dep, { specifier }]) => [dep, specifier]),
        ),
        declarations,
        `${name} tracked importer's declared dependencies and peers`,
      );
      const dependencies = Object.fromEntries(
        peers.map(([peer, range]) => {
          assert.equal(tools[peer]?.specifier, range, `${name} consumer peer range for ${peer}`);
          return [peer, tools[peer].version];
        }),
      );
      for (const [dep, { version }] of Object.entries(workspace)) {
        dependencies[dep] = withoutPeers(version, absent);
      }
      // pnpm records explicitly satisfied optional peers separately from required edges.
      const optionalDependencies = Object.fromEntries(
        Object.keys(manifest.peerDependencies ?? {})
          .filter((peer) => manifest.peerDependenciesMeta?.[peer]?.optional === true && tools[peer])
          .map((peer) => [peer, tools[peer].version]),
      );
      const local = { file, version: manifest.version, dependencies };
      if (Object.keys(optionalDependencies).length)
        local.optionalDependencies = optionalDependencies;
      return [name, local];
    }),
  );

  // Seed only the tool importer entries. pnpm resolves the actual tarballs from their manifests.
  // No repository workspace links or package-manager dependencies enter the consumer lock.
  const seed = {
    lockfileVersion: approved.lockfileVersion,
    settings: approved.settings,
    importers: { '.': { devDependencies: tools } },
    packages: approved.packages,
    snapshots: { ...approved.snapshots, ...snapshots },
  };
  return { tools, locals, snapshots, seed };
}

export function requiredProductionClosure(lock, { locals }) {
  // Each local's dependency map already includes its resolved required peers.
  const pending = Object.values(locals).flatMap(({ dependencies }) =>
    Object.entries(dependencies).map(([name, version]) => `${name}@${version}`),
  );
  const reached = new Set();
  while (pending.length) {
    const id = pending.pop();
    if (reached.has(id)) continue;
    const snapshot = lock.snapshots?.[id];
    assert.ok(snapshot, `Missing dependency snapshot for ${id}`);
    assert.ok(lock.packages?.[baseId(id)], `Missing package record for ${id}`);
    reached.add(id);
    for (const field of dependencyFields) {
      for (const [name, version] of Object.entries(snapshot[field] ?? {})) {
        pending.push(`${name}@${version}`);
      }
    }
  }
  return reached;
}

export function assertPatchedDependency(lock, name, minVersion) {
  const prefix = `${name}@`;
  const compare = (a, b) => {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    for (let index = 0; index < 3; index += 1) {
      const diff = (pa[index] ?? 0) - (pb[index] ?? 0);
      if (diff !== 0) return diff;
    }
    return 0;
  };
  const found = Object.keys(lock.packages ?? {})
    .filter((id) => id.startsWith(prefix) && /^[0-9]/.test(id.slice(prefix.length)))
    .map((id) => id.slice(prefix.length));
  assert.ok(found.length > 0, `Expected ${name} in the resolved closure`);
  for (const version of found) {
    assert.ok(
      compare(version, minVersion) >= 0,
      `${name}@${version} is below the patched minimum ${minVersion}`,
    );
  }
  return found;
}

export function assertRegistrySources(lock, { locals }) {
  const localIds = new Set(Object.entries(locals).map(([name, local]) => `${name}@${local.file}`));
  for (const [id, metadata] of Object.entries(lock.packages ?? {})) {
    const resolution = metadata.resolution ?? {};
    if (localIds.has(id)) {
      const { integrity, tarball, ...extra } = resolution;
      assert.deepEqual(extra, {}, `Unexpected local resolution source for ${id}`);
      assert.ok(
        typeof tarball === 'string' && tarball.startsWith('file:'),
        `Unexpected local tarball for ${id}`,
      );
      assert.match(integrity, sri, `Missing or invalid tarball integrity for ${id}`);
    } else {
      assert.ok(!id.startsWith('@netspan/'), `Unexpected registry source for local package ${id}`);
      assert.deepEqual(
        Object.keys(resolution),
        ['integrity'],
        `Unexpected resolution source for ${id}`,
      );
      assert.match(resolution.integrity, sri, `Missing or invalid integrity for ${id}`);
    }
  }
}

function assertRegistryPackage(id, metadata, approved) {
  assert.ok(Object.hasOwn(approved.packages, id), `Unknown external resolution ${id}`);
  assert.ok(!id.startsWith('@netspan/'), `Unexpected registry source for local package ${id}`);
  // The approved lock represents npm registry packages with an implicit tarball URL.
  // Reject explicit URL, git, directory and alias sources, even if the integrity is copied.
  assert.deepEqual(
    Object.keys(metadata.resolution ?? {}),
    ['integrity'],
    `Unexpected resolution source for ${id}`,
  );
  assert.match(metadata.resolution.integrity, sri, `Missing or invalid integrity for ${id}`);
  assert.deepEqual(
    metadata.resolution,
    approved.packages[id].resolution,
    `Integrity mismatch for ${id}`,
  );
  for (const field of ['os', 'cpu', 'libc']) {
    assert.deepEqual(
      metadata[field],
      approved.packages[id][field],
      `Unapproved ${field} for ${id}`,
    );
  }
  assert.equal(metadata.name, approved.packages[id].name, `Substituted external name for ${id}`);
  assert.equal(
    metadata.version,
    approved.packages[id].version,
    `Substituted external version for ${id}`,
  );
}

export function assertConsumerClosure(
  lock,
  approved,
  { tools, locals, snapshots: consumerSnapshots = approved.snapshots },
) {
  const { lockfileVersion, settings, importers, devDependencies, packages, snapshots, ...extra } =
    lock;
  assert.deepEqual(extra, {}, 'Unexpected consumer lock settings or resolution sources');
  assert.equal(lockfileVersion, approved.lockfileVersion, 'Consumer lockfile version');
  assert.deepEqual(settings, approved.settings, 'Consumer lock settings');
  let rootDeps = devDependencies;
  if (importers) {
    assert.equal(devDependencies, undefined, 'Duplicate consumer importer');
    rootDeps = importers['.']?.devDependencies;
    assert.deepEqual(
      importers,
      { '.': { devDependencies: rootDeps } },
      'Expected only a single consumer importer with dev dependencies',
    );
  }
  assert.ok(rootDeps, 'Missing consumer dependencies');

  const localIds = new Map(
    Object.entries(locals).map(([name, local]) => [`${name}@${local.file}`, { name, ...local }]),
  );
  for (const [id, metadata] of Object.entries(packages)) {
    const local = localIds.get(id);
    if (local) {
      assert.equal(metadata.name ?? local.name, local.name, `Packed package name for ${id}`);
      assert.equal(
        metadata.version ?? local.version,
        local.version,
        `Packed package version for ${id}`,
      );
      const { integrity, tarball, ...extraResolution } = metadata.resolution;
      assert.deepEqual(extraResolution, {}, `Unexpected local resolution source for ${id}`);
      assert.equal(tarball, local.file, `Unexpected local tarball for ${id}`);
      // pnpm uses this integrity for its frozen install. The packed identity comes from the embedded manifest.
      assert.match(integrity, sri, `Missing or invalid tarball integrity for ${id}`);
    } else {
      assertRegistryPackage(id, metadata, approved);
    }
  }

  assert.deepEqual(
    Object.keys(rootDeps).sort(),
    [...Object.keys(tools), ...Object.keys(locals)].sort(),
    'Consumer root dependency names',
  );
  const pending = [];
  for (const [name, entry] of Object.entries(rootDeps)) {
    const { specifier, version } = entry;
    if (Object.hasOwn(locals, name)) {
      assert.deepEqual(
        entry,
        { specifier: locals[name].file, version },
        `Unexpected packed dependency source for ${name}`,
      );
      assert.equal(baseId(version), specifier, `Substituted packed dependency ${name}`);
    } else {
      assert.deepEqual(entry, tools[name], `Substituted consumer tool ${name}`);
    }
    pending.push(`${name}@${version}`);
  }

  const visited = new Set();
  while (pending.length) {
    const id = pending.pop();
    if (visited.has(id)) continue;
    visited.add(id);
    const pkgId = baseId(id);
    assert.ok(Object.hasOwn(packages, pkgId), `Missing package record for ${id}`);
    assert.ok(Object.hasOwn(snapshots, id), `Missing dependency snapshot for ${id}`);
    const local = localIds.get(pkgId);
    const snapshot = snapshots[id];
    const expected = local ?? consumerSnapshots[id];
    assert.ok(expected, `Unknown external dependency snapshot ${id}`);
    if (local && snapshot.id !== undefined) {
      assert.ok([local.file, pkgId].includes(snapshot.id), `Unexpected snapshot source for ${id}`);
    } else {
      assert.equal(snapshot.id, expected.id, `Unexpected snapshot source for ${id}`);
    }
    assert.equal(
      snapshot.optional ?? false,
      expected.optional ?? false,
      `Unapproved optional flag for ${id}`,
    );
    for (const field of dependencyFields) {
      const edges = snapshot[field] ?? {};
      assert.deepEqual(edges, expected[field] ?? {}, `Unapproved ${field} for ${id}`);
      // Keep approved optional edges and OS/CPU/libc metadata in the lock even when
      // pnpm won't install the corresponding packages on this platform.
      for (const [name, version] of Object.entries(edges)) {
        const child = `${name}@${version}`;
        assert.ok(
          Object.hasOwn(packages, baseId(child)),
          `Unexpected dependency source for ${child}`,
        );
        pending.push(child);
      }
    }
  }
  assert.deepEqual(new Set(Object.keys(snapshots)), visited, 'Unreachable dependency snapshots');
  assert.deepEqual(
    new Set(Object.keys(packages)),
    new Set([...visited].map(baseId)),
    'Unreachable package resolutions',
  );
}
