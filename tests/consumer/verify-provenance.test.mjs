import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

import { expect, it } from 'vitest';

import {
  controlledPnpm,
  packagingInputs,
  packConsumerArtifacts,
  packingToolchain,
  root,
  withConsumerTemp,
} from '../../scripts/lib/consumer-artifacts.mjs';

function tarMemberData(archive, path) {
  const blockSize = 512;
  let header = 0;
  while (header < archive.length && archive[header] !== 0) {
    const name = archive.toString('utf8', header, header + 100).split('\0', 1)[0];
    const size = Number.parseInt(archive.toString('ascii', header + 124, header + 136), 8);
    const data = header + blockSize;
    if (name === path) return archive.subarray(data, data + size);
    header = data + Math.ceil(size / blockSize) * blockSize;
  }
  throw new Error(`Missing tar member ${path}`);
}

it(
  'verifies retained artifacts against fixture evidence and fails closed on invalid evidence',
  { timeout: 60_000 },
  () => {
    withConsumerTemp((temp) => {
      const directory = join(temp, 'artifacts');
      const { pnpm } = controlledPnpm(temp);
      const artifacts = packConsumerArtifacts(directory, pnpm);
      const evidence = join(temp, 'fixture-evidence.json');
      const fixture = {
        schemaVersion: 1,
        inputs: packagingInputs(),
        toolchain: packingToolchain(),
        artifacts: Object.fromEntries(
          artifacts.map(({ name, filename, path }) => [
            name,
            { filename, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') },
          ]),
        ),
      };
      const verify = (args = ['--artifacts', directory], recordPath = evidence) => {
        const result = spawnSync(
          process.execPath,
          [join(root, 'scripts/verify-provenance.mjs'), ...args],
          {
            cwd: temp,
            encoding: 'utf8',
            env: { ...process.env, NETSPAN_PROVENANCE_EVIDENCE: recordPath },
          },
        );
        if (result.error) throw result.error;
        return result;
      };
      const reject = (diagnostic, ...args) => {
        const { status, stdout, stderr } = verify(...args);
        expect(status, stderr).toBe(1);
        expect(stdout).toBe('');
        expect(stderr).toMatch(diagnostic);
      };
      const write = (record) => writeFileSync(evidence, JSON.stringify(record));

      reject(/Missing provenance evidence/);
      write(fixture);
      const pass = verify();
      expect(pass.status, pass.stderr).toBe(0);
      expect(pass.stdout).toMatch(/Provenance verified for all three packed artifacts/);
      expect(pass.stdout).toContain(evidence);

      for (const args of [
        ['--directory', directory],
        ['--artifacts'],
        ['--artifacts', directory, 'unexpected'],
      ]) {
        reject(/Usage:.*--artifacts/, args);
      }
      reject(/EISDIR/, undefined, directory);

      const byName = Object.fromEntries(artifacts.map((artifact) => [artifact.name, artifact]));
      const formatter = byName['@netspan/prettier-config'];
      const evidenceBytes = readFileSync(evidence);
      const archive = gunzipSync(formatter.bytes);
      const recompressed = gzipSync(archive, { level: 0 });
      expect(recompressed.equals(formatter.bytes)).toBe(false);
      writeFileSync(formatter.path, recompressed);
      reject(/Provenance digest mismatch for @netspan\/prettier-config/);
      rmSync(formatter.path);
      reject(/ENOENT.*netspan-prettier-config/);
      expect(readFileSync(evidence)).toEqual(evidenceBytes);

      const recordFor = (artifact, bytes) => {
        const record = structuredClone(fixture);
        record.artifacts[artifact.name].sha256 = createHash('sha256').update(bytes).digest('hex');
        return record;
      };
      writeFileSync(formatter.path, recompressed);
      write(recordFor(formatter, recompressed));
      const recompressionPass = verify();
      expect(recompressionPass.status, recompressionPass.stderr).toBe(0);
      writeFileSync(formatter.path, formatter.bytes);

      // Keep each tar header and manifest intact so the recorded digest matches a valid archive.
      for (const [packageName, member, original, altered] of [
        ['prettier-config', 'index.js', 'tabWidth: 2', 'tabWidth: 4'],
        ['eslint-config', 'architecture.js', "'no-restricted-imports'", "'no-restricted-exports'"],
        ['tsconfig', 'node.json', '"target": "es2023"', '"target": "es2022"'],
        [
          'prettier-config',
          'LICENSE',
          'Permission is hereby granted',
          'Permission is hereby Granted',
        ],
      ]) {
        const artifact = byName[`@netspan/${packageName}`];
        const modified = gunzipSync(artifact.bytes);
        const content = tarMemberData(modified, `package/${member}`);
        const offset = content.indexOf(original);
        expect(offset, `Missing text in ${artifact.name}/${member}`).toBeGreaterThanOrEqual(0);
        expect(altered).toHaveLength(original.length);
        expect(content.write(altered, offset, original.length)).toBe(original.length);
        const tampered = gzipSync(modified);
        writeFileSync(artifact.path, tampered);
        write(recordFor(artifact, tampered));
        reject(`Packed content mismatch for ${artifact.name}/${member}`);
        writeFileSync(artifact.path, artifact.bytes);
      }

      write({ ...fixture, inputs: { ...fixture.inputs, LICENSE: '0'.repeat(64) } });
      reject(/Stale provenance evidence for packaging inputs/);
      write({ ...fixture, toolchain: { ...fixture.toolchain, pnpmSha256: '0'.repeat(64) } });
      reject(/Stale provenance evidence for the packing toolchain/);
      const [first, second] = artifacts.map(({ name }) => name);
      for (const invalid of [
        null,
        { ...fixture, extra: true },
        { ...fixture, schemaVersion: 2 },
        { ...fixture, inputs: ['0'.repeat(64)] },
        { ...fixture, inputs: {} },
        { ...fixture, inputs: { ...fixture.inputs, LICENSE: 'invalid' } },
        { ...fixture, toolchain: { ...fixture.toolchain, extra: true } },
        { ...fixture, toolchain: { ...fixture.toolchain, node: '' } },
        { ...fixture, toolchain: { ...fixture.toolchain, pnpmSha256: 'invalid' } },
        { ...fixture, artifacts: {} },
        ...[
          { ...fixture.artifacts[first], extra: true },
          { ...fixture.artifacts[first], filename: '' },
          { ...fixture.artifacts[first], sha256: 'invalid' },
        ].map((entry) => ({ ...fixture, artifacts: { ...fixture.artifacts, [first]: entry } })),
      ]) {
        write(invalid);
        reject(/Malformed provenance evidence/);
      }
      const validJson = JSON.stringify(fixture);
      for (const invalid of [
        '{',
        validJson.replace('"schemaVersion":1', '"schemaVersion":2,"schemaVersion":1'),
        validJson.replace('"filename":', '"filename":"duplicate.tgz","filename":'),
      ]) {
        writeFileSync(evidence, invalid);
        reject(/Malformed provenance evidence/);
      }

      const mismatch = structuredClone(fixture);
      mismatch.artifacts[first].sha256 = '0'.repeat(64);
      write(mismatch);
      reject(/Provenance digest mismatch for @netspan\/eslint-config/);

      const substituted = structuredClone(fixture);
      substituted.artifacts[first] = substituted.artifacts[second];
      write(substituted);
      reject(/Substituted provenance evidence for @netspan\/eslint-config/);
    });
  },
);
