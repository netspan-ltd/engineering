import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';

const trees = ['cache', 'store'];
const manifest = 'manifest.json';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function inputs(root) {
  return {
    lockfile: sha256(readFileSync(join(root, 'pnpm-lock.yaml'))),
    toolchain: sha256(readFileSync(join(root, 'toolchain.lock.json'))),
    platform: process.platform,
    arch: process.arch,
  };
}

function walk(directory, relative, visit) {
  const path = join(directory, relative);
  const stat = lstatSync(path);
  assert.ok(stat.isDirectory() || stat.isFile(), `Invalid consumer provisioning entry ${relative}`);
  // pnpm's prune back-reference index stays writable and is skipped during sealing and copying.
  if (stat.isDirectory() && /^store\/v\d+\/projects$/.test(relative)) return;
  visit(relative, path, stat);
  if (stat.isDirectory()) {
    for (const name of readdirSync(path).sort()) {
      walk(directory, posix.join(relative, name), visit);
    }
  }
}

export function sealConsumerProvision(directory, root) {
  const entries = {};
  for (const tree of trees) {
    assert.ok(lstatSync(join(directory, tree)).isDirectory(), `Missing provisioned ${tree}`);
    let files = 0;
    walk(directory, tree, (relative, path, stat) => {
      if (stat.isDirectory()) {
        entries[relative] = null;
        chmodSync(path, 0o555);
      } else {
        entries[relative] = {
          sha256: sha256(readFileSync(path)),
          executable: Boolean(stat.mode & 0o111),
        };
        chmodSync(path, 0o444);
        files++;
      }
    });
    assert.ok(files > 0, `Empty provisioned ${tree}`);
  }
  const path = join(directory, manifest);
  writeFileSync(path, `${JSON.stringify({ inputs: inputs(root), entries }, null, 2)}\n`, {
    flag: 'wx',
  });
  chmodSync(path, 0o444);
  chmodSync(directory, 0o555);
  return sha256(readFileSync(path));
}

export function seedConsumerProvision(directory, scratch, root) {
  const expected = process.env.NETSPAN_CONSUMER_PROVISION_MANIFEST_SHA256;
  assert.ok(
    /^[0-9a-f]{64}$/.test(expected ?? ''),
    'Offline consumer verification requires a valid NETSPAN_CONSUMER_PROVISION_MANIFEST_SHA256',
  );
  const source = lstatSync(directory);
  assert.ok(
    source.isDirectory() && (source.mode & 0o7777) === 0o555,
    'Invalid provisioning directory',
  );
  assert.deepEqual(readdirSync(directory).sort(), [...trees, manifest].sort());
  const path = join(directory, manifest);
  const stat = lstatSync(path);
  assert.ok(stat.isFile() && (stat.mode & 0o7777) === 0o444, 'Invalid provisioning manifest');
  const bytes = readFileSync(path);
  assert.equal(sha256(bytes), expected, 'Consumer provisioning manifest digest mismatch');
  const evidence = JSON.parse(bytes.toString('utf8'));
  assert.deepEqual(evidence.inputs, inputs(root), 'Stale consumer provisioning inputs');
  const remaining = new Set(Object.keys(evidence.entries));

  for (const tree of trees) {
    assert.ok(lstatSync(join(directory, tree)).isDirectory(), `Missing provisioned ${tree}`);
    let files = 0;
    walk(directory, tree, (relative, sourcePath, entry) => {
      assert.ok(remaining.delete(relative), `Unrecorded consumer provisioning entry ${relative}`);
      const record = evidence.entries[relative];
      const target = join(scratch, relative);
      if (entry.isDirectory()) {
        assert.equal(entry.mode & 0o7777, 0o555, `Invalid directory mode for ${relative}`);
        assert.equal(record, null, `Unrecorded directory ${relative}`);
        mkdirSync(target, { mode: 0o700 });
      } else {
        assert.equal(entry.mode & 0o7777, 0o444, `Invalid file mode for ${relative}`);
        const bytes = readFileSync(sourcePath);
        assert.equal(
          sha256(bytes),
          record?.sha256,
          `Consumer provisioning digest mismatch for ${relative}`,
        );
        assert.equal(
          typeof record.executable,
          'boolean',
          `Invalid executable flag for ${relative}`,
        );
        writeFileSync(target, bytes, { flag: 'wx', mode: record.executable ? 0o700 : 0o600 });
        files++;
      }
    });
    assert.ok(files > 0, `Empty provisioned ${tree}`);
  }
  assert.equal(remaining.size, 0, 'Missing consumer provisioning entries');
}
