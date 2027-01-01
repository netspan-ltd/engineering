import { execFileSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { beforeAll, expect, it } from 'vitest';

import { checkLicences, loadSecretPatterns, scanSecrets } from '../../scripts/check-security.mjs';
import { resolveNpmCli } from '../../scripts/check-toolchain.mjs';
import {
  assertPackedManifest,
  controlledPnpm,
  packConsumerArtifacts,
  readConsumerArtifacts,
  root,
  sha256,
  withConsumerTemp,
} from '../../scripts/lib/consumer-artifacts.mjs';

const patternsPath = join(root, 'scripts/secret-patterns.txt');
const fixtureName = '@netspan/eslint-config';
let artifacts;

beforeAll(() => {
  artifacts = withConsumerTemp((temp) => {
    const { pnpm } = controlledPnpm(temp, { populate: temp });
    return packConsumerArtifacts(join(temp, 'packed'), (args, cwd) =>
      pnpm(['--offline', ...args], cwd),
    );
  });
});

function fixtureArtifact() {
  return artifacts.find(({ name }) => name === fixtureName);
}

function withArtifactCopies(action) {
  return withConsumerTemp((temp) => {
    const directory = join(temp, 'artifacts');
    mkdirSync(directory);
    for (const { filename, bytes } of artifacts) writeFileSync(join(directory, filename), bytes);
    return action(temp, directory);
  });
}

function withPackageCopy(action) {
  return withArtifactCopies((temp, directory) => {
    const artifact = fixtureArtifact();
    const workspace = join(temp, 'workspace');
    const packageDir = join(workspace, artifact.dir);
    mkdirSync(packageDir, { recursive: true });
    for (const file of ['LICENSE', 'pnpm-workspace.yaml']) {
      copyFileSync(join(root, file), join(workspace, file));
    }
    for (const file of ['package.json', ...artifact.files]) {
      copyFileSync(join(root, artifact.dir, file), join(packageDir, file));
    }

    const { pnpm, env } = controlledPnpm(temp, { populate: temp });
    const pack = () => pnpm(['--offline', 'pack', '--pack-destination', directory], packageDir);
    pack();
    const accepted = readConsumerArtifacts(directory).find(({ name }) => name === fixtureName);
    return action({ temp, directory, packageDir, pack, env, accepted });
  });
}

function memberPaths(bytes) {
  return execFileSync('tar', ['-tzf', '-'], { input: bytes, encoding: 'utf8' })
    .trimEnd()
    .split(/\r?\n/);
}

function scanArchive(bytes, patterns) {
  const files = memberPaths(bytes).map((path) => ({
    path,
    content: execFileSync('tar', ['-xOzf', '-', path], { input: bytes, encoding: 'utf8' }),
  }));
  return scanSecrets({ patterns, files }).map(
    ({ file, line, rule }) => `${file}:${line} rule=${rule}`,
  );
}

it('finds zero hits in clean tarballs and reports injected secrets in JavaScript and LICENSE', () => {
  const loaded = loadSecretPatterns(patternsPath);
  expect(loaded.ok).toBe(true);
  for (const { name, bytes } of artifacts) {
    expect(scanArchive(bytes, loaded.patterns), name).toEqual([]);
  }

  withArtifactCopies((temp, directory) => {
    const { filename, files, bytes } = fixtureArtifact();
    const archive = join(directory, filename);
    const extracted = join(temp, 'extracted');
    mkdirSync(extracted);
    const members = memberPaths(bytes);
    execFileSync('tar', ['-xzf', archive, '-C', extracted]);

    const [sample] = readFileSync(
      join(root, 'tests/security/fixtures/generic-secret.sample'),
      'utf8',
    ).split(/\r?\n/);
    const injections = [
      [`package/${files[0]}`, `// ${sample}`],
      ['package/LICENSE', sample],
    ];
    const expectedHits = injections.map(([member, content]) => {
      const path = join(extracted, member);
      const line = readFileSync(path, 'utf8').split(/\r?\n/).length + 1;
      appendFileSync(path, `\n${content}\n`);
      return `${member}:${line} rule=3`;
    });
    execFileSync('tar', ['-czf', archive, ...members], { cwd: extracted });

    const modified = readConsumerArtifacts(directory).find(({ name }) => name === fixtureName);
    expect(scanArchive(modified.bytes, loaded.patterns).sort()).toEqual(expectedHits.sort());
  });
});

it('accepts the copied package and rejects an extra manifest files entry', () => {
  withPackageCopy(({ directory, packageDir, pack, accepted }) => {
    // An unmatched entry leaves the tar member set intact so the manifest guard is exercised.
    writeFileSync(
      join(packageDir, 'package.json'),
      JSON.stringify({
        ...accepted.manifest,
        files: [...accepted.manifest.files, 'absent-extra-entry.js'],
      }),
    );
    pack();
    expect(() => readConsumerArtifacts(directory)).toThrow(
      /^@netspan\/eslint-config packed file allowlist$/m,
    );
  });
});

it('accepts a pnpm pack and rejects a real npm pack of the same copied package', () => {
  withPackageCopy(({ temp, directory, packageDir, env, accepted }) => {
    const npmOutput = join(temp, 'npm-pack');
    mkdirSync(npmOutput);
    execFileSync(
      process.execPath,
      [resolveNpmCli(), 'pack', packageDir, '--offline', '--ignore-scripts'],
      {
        cwd: npmOutput,
        env: {
          ...env,
          TMPDIR: temp,
          TEMP: temp,
          TMP: temp,
          NODE_DISABLE_COMPILE_CACHE: '1',
          npm_config_cache: join(temp, 'npm-cache'),
        },
      },
    );
    const { filename } = accepted;
    const npmArchive = join(npmOutput, filename);
    const bytes = readFileSync(npmArchive);
    expect(sha256(bytes)).not.toBe(sha256(accepted.bytes));
    expect(memberPaths(bytes)).not.toContain('package/LICENSE');
    copyFileSync(npmArchive, join(directory, filename));
    expect(() => readConsumerArtifacts(directory)).toThrow(
      /^@netspan\/eslint-config packed file set$/m,
    );
  });
});

it('accepts the packed manifest and rejects a workspace specifier', () => {
  const artifact = fixtureArtifact();
  const { manifest } = artifact;
  expect(() => assertPackedManifest(artifact, manifest)).not.toThrow();
  const dependency = Object.keys(manifest.dependencies)[0];
  const modified = {
    ...manifest,
    dependencies: { ...manifest.dependencies, [dependency]: 'workspace:*' },
  };
  expect(() => assertPackedManifest(artifact, modified)).toThrow(
    /^@netspan\/eslint-config ships a workspace specifier$/m,
  );
});

it('accepts the licence fixture and rejects a disallowed production licence', () => {
  const record = { name: 'fixture', version: '1.0.0', license: 'MIT' };
  expect(checkLicences({ prod: [record], full: [record] })).toEqual({ ok: true, failures: [] });
  const modified = { ...record, license: 'GPL-3.0-only' };
  const result = checkLicences({ prod: [modified], full: [modified] });
  expect(result.ok).toBe(false);
  expect(result.failures).toContainEqual({
    ...modified,
    reason: 'production licence not allowlisted',
  });
});

it('loads a valid secret patterns file and fails closed when it is empty or missing', () => {
  withConsumerTemp((temp) => {
    const copy = join(temp, 'secret-patterns.txt');
    const rejected = { ok: false, reason: 'secret-patterns missing/empty: failing closed' };
    copyFileSync(patternsPath, copy);
    const loaded = loadSecretPatterns(copy);
    expect(loaded.ok).toBe(true);
    expect(loaded.patterns.length).toBeGreaterThan(0);
    writeFileSync(copy, '');
    expect(loadSecretPatterns(copy)).toEqual(rejected);
    expect(loadSecretPatterns(join(temp, 'missing.txt'))).toEqual(rejected);
  });
});
