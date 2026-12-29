import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parseAllDocuments } from 'yaml';

export const registry = 'https://registry.npmjs.org/';
const authorizedVersion = '12.31.0';
const authorizedIntegrity =
  'sha512-kM3+6MZe+YIIFSUmk7DKFNFrsVKD+1cp2Cs33DPEb2mg3CU5wMyop/c3paHiCjUdYwYRzggJUE+CTap+NvS50A==';
const sri = /^sha512-[A-Za-z0-9+/]{86}==$/;
// Public registry publication times for the exact 12.31.0 lock entries.
// Preserve minimumReleaseAge without introducing unpinned versions or a metadata fetch.
const publicationTimes = {
  pnpm: '2026-12-25T01:15:20.624Z',
  '@pnpm/exe.android-arm64': '2026-12-25T01:15:18.661Z',
  '@pnpm/exe.android-x64': '2026-12-25T01:15:15.777Z',
  '@pnpm/exe.darwin-arm64': '2026-12-25T01:15:12.828Z',
  '@pnpm/exe.darwin-x64': '2026-12-25T01:15:09.707Z',
  '@pnpm/exe.freebsd-x64': '2026-12-25T01:15:06.930Z',
  '@pnpm/exe.linux-arm64': '2026-12-25T01:15:04.031Z',
  '@pnpm/exe.linux-arm64-musl': '2026-12-25T01:15:01.090Z',
  '@pnpm/exe.linux-loong64': '2026-12-25T01:14:58.293Z',
  '@pnpm/exe.linux-ppc64': '2026-12-25T01:14:55.470Z',
  '@pnpm/exe.linux-riscv64': '2026-12-25T01:14:52.672Z',
  '@pnpm/exe.linux-s390x': '2026-12-25T01:14:49.917Z',
  '@pnpm/exe.linux-x64': '2026-12-25T01:14:46.830Z',
  '@pnpm/exe.linux-x64-musl': '2026-12-25T01:14:43.970Z',
  '@pnpm/exe.netbsd-x64': '2026-12-25T01:14:41.144Z',
  '@pnpm/exe.win32-arm64': '2026-12-25T01:14:38.481Z',
  '@pnpm/exe.win32-x64': '2026-12-25T01:14:35.857Z',
};

export function readLockDocuments(path) {
  return parseAllDocuments(readFileSync(path, 'utf8')).map((document) => {
    assert.deepEqual(document.errors, [], `Invalid lockfile at ${path}`);
    return document.toJS();
  });
}

export function readWrapperPin(root) {
  const toolchain = JSON.parse(readFileSync(join(root, 'toolchain.lock.json'), 'utf8'));
  const version = toolchain.pnpm;
  assert.equal(version, authorizedVersion, 'Unapproved pnpm wrapper version');
  const [lock] = readLockDocuments(join(root, 'pnpm-lock.yaml'));
  const id = `pnpm@${version}`;
  assert.deepEqual(
    lock.importers?.['.']?.packageManagerDependencies,
    { pnpm: { specifier: version, version } },
    'Unexpected package-manager dependency pin',
  );
  const wrapper = lock.packages[id];
  assert.deepEqual(
    wrapper?.resolution,
    { integrity: authorizedIntegrity },
    'Unapproved pnpm wrapper integrity or resolution source',
  );
  assert.equal(wrapper.hasBin, true, 'Missing pnpm wrapper bin declaration');
  const optionalDependencies = lock.snapshots?.[id]?.optionalDependencies;
  assert.deepEqual(
    Object.keys(optionalDependencies ?? {}).sort(),
    Object.keys(publicationTimes)
      .filter((name) => name !== 'pnpm')
      .sort(),
    'Unexpected package-manager snapshot',
  );
  const executables = Object.entries(optionalDependencies).map(([name, pin]) => {
    assert.match(name, /^@pnpm\/exe\.[a-z0-9-]+$/, 'Unexpected wrapper dependency');
    assert.equal(pin, version, 'Unexpected wrapper dependency version');
    const entry = lock.packages[`${name}@${pin}`];
    assert.match(entry?.resolution?.integrity ?? '', sri, `Missing integrity for ${name}`);
    assert.deepEqual(Object.keys(entry.resolution), ['integrity'], `Unexpected source for ${name}`);
    return {
      name,
      version,
      os: entry.os,
      cpu: entry.cpu,
      libc: entry.libc,
      dist: {
        integrity: entry.resolution.integrity,
        tarball: `${registry}${name}/-/${name.split('/')[1]}-${version}.tgz`,
      },
    };
  });
  assert.equal(
    executables.find(({ name }) => name === '@pnpm/exe.linux-x64')?.dist.integrity,
    toolchain.pnpmExeTarballIntegrity['linux-x64'],
    'Native pnpm tarball pins disagree',
  );
  const filename = `pnpm-${version}.tgz`;
  return {
    version,
    filename,
    integrity: wrapper.resolution.integrity,
    tarball: `${registry}pnpm/-/${filename}`,
    engines: wrapper.engines,
    optionalDependencies,
    executables,
    lock,
  };
}

export function wrapperArchivePath(store, pin) {
  return join(store, 'netspan-install-policy', pin.filename);
}

export function readVerifiedWrapper(path, pin) {
  let bytes;
  let status;
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      status = fstatSync(fd);
      assert.ok(status.isFile() && status.size <= 16 * 1024 * 1024, 'Invalid wrapper file');
      bytes = readFileSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    throw new Error(`Cannot read provisioned pnpm wrapper ${path}: ${error.message}`);
  }
  const actual = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
  assert.equal(actual, pin.integrity, 'Provisioned pnpm wrapper integrity mismatch');
  // Extract metadata from the exact authenticated bytes. No package files are executed.
  const manifest = JSON.parse(
    execFileSync('/usr/bin/tar', ['-xzOf', '-', 'package/package.json'], {
      input: bytes,
      env: { PATH: '/usr/bin:/bin' },
    }),
  );
  assert.equal(manifest.name, 'pnpm', 'Unexpected wrapper name');
  assert.equal(manifest.version, pin.version, 'Unexpected wrapper version');
  assert.equal(typeof manifest.bin?.pnpm, 'string', 'Missing pnpm wrapper bin');
  assert.deepEqual(manifest.engines, pin.engines, 'Unexpected wrapper engines');
  assert.deepEqual(manifest.optionalDependencies, pin.optionalDependencies);
  for (const field of ['dependencies', 'peerDependencies'])
    assert.deepEqual(manifest[field] ?? {}, {}, `Unexpected wrapper ${field}`);
  return {
    bytes,
    status,
    manifests: [
      {
        name: manifest.name,
        version: manifest.version,
        bin: manifest.bin,
        engines: manifest.engines,
        optionalDependencies: manifest.optionalDependencies,
        dist: { tarball: pin.tarball, integrity: pin.integrity },
      },
      ...pin.executables,
    ].map((entry) => ({ manifest: entry, publishedAt: publicationTimes[entry.name] })),
  };
}
