// Local acceptance/release gate for retained packed artifacts and independently established evidence.
// Hosted CI only tests this command with fixtures. It never invokes the private provenance gate.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { parseDocument } from 'yaml';

import {
  assertArtifactInputs,
  packageFilenames,
  packagingInputs,
  packingToolchain,
  readConsumerArtifacts,
  root,
  sha256,
} from './lib/consumer-artifacts.mjs';

const digest = /^[a-f0-9]{64}$/;
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function hasFields(value, fields) {
  return (
    isRecord(value) &&
    Object.keys(value).length === fields.length &&
    fields.every((field) => Object.hasOwn(value, field))
  );
}

function hasDigests(value) {
  return (
    isRecord(value) &&
    Object.keys(value).length > 0 &&
    Object.values(value).every((hash) => typeof hash === 'string' && digest.test(hash))
  );
}

function readEvidence(path) {
  let content;
  try {
    content = readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`Missing provenance evidence at ${path}`);
    throw error;
  }
  let record;
  try {
    record = JSON.parse(content);
    // The YAML parser also detects duplicate mapping keys in JSON objects.
    if (parseDocument(content).errors.length) throw new Error('Invalid mapping');
  } catch {
    throw new Error(`Malformed provenance evidence at ${path}`);
  }

  const { schemaVersion, inputs, toolchain, artifacts } = record ?? {};
  const filenames = packageFilenames();
  assert.ok(
    hasFields(record, ['schemaVersion', 'inputs', 'toolchain', 'artifacts']) &&
      schemaVersion === 1 &&
      hasDigests(inputs) &&
      hasFields(toolchain, ['node', 'platform', 'arch', 'pnpmSha256']) &&
      Object.values(toolchain).every((value) => typeof value === 'string' && value.length > 0) &&
      digest.test(toolchain.pnpmSha256) &&
      hasFields(artifacts, Object.keys(filenames)) &&
      Object.values(artifacts).every(
        (entry) =>
          hasFields(entry, ['filename', 'sha256']) &&
          typeof entry.filename === 'string' &&
          entry.filename.length > 0 &&
          typeof entry.sha256 === 'string' &&
          digest.test(entry.sha256),
      ),
    `Malformed provenance evidence at ${path}`,
  );
  return record;
}

try {
  const evidence =
    process.env.NETSPAN_PROVENANCE_EVIDENCE ??
    join(root, '.planning/evidence/consumer-provenance.json');
  const record = readEvidence(evidence);
  const [flag, directory, ...extra] = process.argv.slice(2);
  if (flag !== '--artifacts' || !directory || extra.length) {
    throw new Error('Usage: pnpm run verify:provenance --artifacts <retained-tarball-directory>');
  }
  assert.deepEqual(
    record.inputs,
    packagingInputs(),
    'Stale provenance evidence for packaging inputs',
  );
  assert.deepEqual(
    record.toolchain,
    packingToolchain(),
    'Stale provenance evidence for the packing toolchain',
  );

  for (const [name, filename] of Object.entries(packageFilenames())) {
    assert.equal(
      record.artifacts[name].filename,
      filename,
      `Substituted provenance evidence for ${name}`,
    );
  }
  for (const artifact of readConsumerArtifacts(resolve(directory))) {
    assert.equal(
      sha256(artifact.bytes),
      record.artifacts[artifact.name].sha256,
      `Provenance digest mismatch for ${artifact.name}`,
    );
    assertArtifactInputs(artifact, record.inputs);
  }
  console.log(`Provenance verified for all three packed artifacts using ${evidence}.`);
} catch (error) {
  console.error(`Provenance verification failed. ${error.message}`);
  process.exitCode = 1;
}
