import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it, vi } from 'vitest';

import { planRelease, runCli } from '../../scripts/release-plan.mjs';
import { FakeRegistry } from './support/fake-registry.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dirs = ['eslint-config', 'prettier-config', 'tsconfig'];
const names = dirs.map((name) => `@netspan/${name}`);
const cleanEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
);

function releaseArtifacts(version) {
  return names.map((name) => ({ name, version, integrity: `sha512-${name}-${version}` }));
}

function inputFor({ version = '0.1.0', ...overrides } = {}) {
  const artifacts = releaseArtifacts(version).reverse();
  return {
    tag: `v${version}`,
    taggedCommit: 'release-commit',
    mainCommits: ['main-head', 'release-commit'],
    packageVersions: Object.fromEntries(artifacts.map(({ name }) => [name, version])),
    artifacts,
    registry: {},
    ...overrides,
  };
}

function publishedRelease(version, distTag = 'latest') {
  return Object.fromEntries(
    releaseArtifacts(version).map(({ name, integrity }) => [
      name,
      { versions: { [version]: integrity }, distTags: { [distTag]: version } },
    ]),
  );
}

function latestVersions(registry) {
  const snapshot = registry.snapshot();
  return names.map((name) => snapshot[name]?.distTags.latest);
}

function withTempDir(run) {
  const cache = path.join(os.homedir(), '.cache');
  fs.mkdirSync(cache, { recursive: true });
  const fixture = fs.mkdtempSync(path.join(cache, 'release-plan-fixture-'));
  try {
    return run(fixture);
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
}

function withGitFixture(run) {
  return withTempDir((fixture) => {
    const git = (...args) =>
      execFileSync('git', args, {
        cwd: fixture,
        encoding: 'utf8',
        stdio: 'pipe',
        env: cleanEnv,
      }).trim();
    git('init', '-q', '-b', 'main');
    git('config', 'core.hooksPath', '/dev/null');
    git('config', 'user.email', 'fixture@example.invalid');
    git('config', 'user.name', 'Fixture');
    return run(fixture, git);
  });
}

it('uploads all three artifacts, verifies them, and promotes latest in package order', () => {
  const registry = new FakeRegistry();
  const artifacts = releaseArtifacts('0.1.0');
  const input = inputFor({ registry: registry.snapshot() });
  const original = structuredClone(input);
  const effects = planRelease(input);

  expect(effects).toEqual([
    ...artifacts.map((artifact) => ({ type: 'publish', ...artifact })),
    { type: 'verify', artifacts },
    ...artifacts.map((artifact) => ({
      type: 'promote',
      ...artifact,
      distTag: 'latest',
      expectedVersion: null,
    })),
  ]);
  expect(input).toEqual(original);
  expect(registry.apply(effects)).toEqual({ status: 'complete', applied: effects });
  expect(registry.snapshot()).toEqual(publishedRelease('0.1.0'));

  const repeat = planRelease({ ...input, registry: registry.snapshot() });
  expect(repeat).toEqual([]);
  expect(registry.apply(repeat)).toEqual({ status: 'complete', applied: [] });
});

it('accepts an upgrade from the current registry version', () => {
  const registry = new FakeRegistry(publishedRelease('0.0.9'));
  const effects = planRelease(inputFor({ registry: registry.snapshot() }));
  expect(registry.apply(effects).status).toBe('complete');
  expect(latestVersions(registry)).toEqual(['0.1.0', '0.1.0', '0.1.0']);
  expect(registry.snapshot()[names[0]].versions).toEqual({
    '0.0.9': releaseArtifacts('0.0.9')[0].integrity,
    '0.1.0': releaseArtifacts('0.1.0')[0].integrity,
  });
});

it.each(['0.1.0', 'v0.1', 'v00.1.0', 'vgarbage', 'v0.1.0+build'])(
  'refuses E_TAG_FORMAT for %s',
  (tag) => {
    expect(planRelease(inputFor({ tag }))).toEqual({ code: 'E_TAG_FORMAT' });
  },
);

it('refuses E_TAG_VERSION_MISMATCH when a single manifest version differs from the tag', () => {
  const input = inputFor();
  input.packageVersions[names[0]] = '0.2.0';
  expect(planRelease(input)).toEqual({ code: 'E_TAG_VERSION_MISMATCH' });
});

it('refuses E_TAG_VERSION_MISMATCH for a missing artifact', () => {
  const input = inputFor();
  input.artifacts.pop();
  expect(planRelease(input)).toEqual({ code: 'E_TAG_VERSION_MISMATCH' });
});

it('refuses E_TAG_VERSION_MISMATCH when a single artifact version differs from the tag', () => {
  const input = inputFor();
  input.artifacts[0].version = '0.2.0';
  expect(planRelease(input)).toEqual({ code: 'E_TAG_VERSION_MISMATCH' });
});

it('refuses E_ANCESTRY for a tagged commit on a side branch in an isolated git repo', () => {
  withGitFixture((_fixture, git) => {
    git('commit', '--allow-empty', '-qm', 'main');
    const input = inputFor({
      taggedCommit: git('rev-parse', 'main'),
      mainCommits: git('rev-list', 'main').split('\n'),
    });
    expect(planRelease(input)).toHaveLength(7);

    git('switch', '-qc', 'side');
    git('commit', '--allow-empty', '-qm', 'side');
    git('tag', 'v0.1.0');
    const taggedCommit = git('rev-parse', 'refs/tags/v0.1.0^{commit}');
    expect(planRelease({ ...input, taggedCommit })).toEqual({ code: 'E_ANCESTRY' });
  });
});

it('refuses E_TAG_REUSED when the existing tag points to a different main commit', () => {
  withGitFixture((_fixture, git) => {
    git('commit', '--allow-empty', '-qm', 'release');
    git('tag', 'v0.1.0');
    git('commit', '--allow-empty', '-qm', 'main advanced');
    const taggedCommit = git('rev-parse', 'refs/tags/v0.1.0^{commit}');
    const input = inputFor({
      taggedCommit,
      mainCommits: git('rev-list', 'main').split('\n'),
      existingTags: { 'v0.1.0': taggedCommit },
    });
    expect(planRelease(input)).toHaveLength(7);
    expect(planRelease({ ...input, taggedCommit: git('rev-parse', 'main') })).toEqual({
      code: 'E_TAG_REUSED',
    });
  });
});

it('refuses E_DOWNGRADE when the target dist-tag is on a newer version', () => {
  expect(planRelease(inputFor({ registry: publishedRelease('0.2.0') }))).toEqual({
    code: 'E_DOWNGRADE',
  });
});

it('refuses E_PRERELEASE_LATEST when a valid prerelease targets latest', () => {
  expect(planRelease(inputFor({ version: '0.1.0-rc.1' }))).toEqual({
    code: 'E_PRERELEASE_LATEST',
  });
});

it('orders prerelease identifiers numerically on the next dist-tag', () => {
  const registry = new FakeRegistry(publishedRelease('0.1.0-rc.2', 'next'));
  const effects = planRelease(
    inputFor({ version: '0.1.0-rc.10', distTag: 'next', registry: registry.snapshot() }),
  );
  expect(registry.apply(effects).status).toBe('complete');
  expect(registry.snapshot()[names[0]].distTags).toEqual({ next: '0.1.0-rc.10' });
  expect(
    planRelease(
      inputFor({ version: '0.1.0-rc.2', distTag: 'next', registry: registry.snapshot() }),
    ),
  ).toEqual({ code: 'E_DOWNGRADE' });
});

it('refuses E_INTEGRITY_MISMATCH for a published version with different integrity', () => {
  const registry = publishedRelease('0.1.0');
  registry[names[0]].versions['0.1.0'] = 'sha512-different';
  expect(planRelease(inputFor({ registry }))).toEqual({ code: 'E_INTEGRITY_MISMATCH' });
});

it('refuses an artifact without integrity', () => {
  const input = inputFor();
  delete input.artifacts[0].integrity;
  expect(planRelease(input)).toEqual({ code: 'E_INTEGRITY_MISMATCH' });
});

it('refuses E_CONCURRENT_CHANGE if a dist-tag moves after the planning read', () => {
  const name = names[0];
  const registry = publishedRelease('0.0.1');
  registry[name].versions['0.0.2'] = releaseArtifacts('0.0.2')[0].integrity;
  const fake = new FakeRegistry(registry);
  const input = inputFor({ registry: fake.snapshot() });
  const effects = planRelease(input);

  const currentRegistry = fake.snapshot();
  currentRegistry[name].distTags.latest = '0.0.2';
  expect(planRelease({ ...input, currentRegistry })).toEqual({ code: 'E_CONCURRENT_CHANGE' });

  const result = fake.apply(effects, {
    kind: 'move-dist-tag',
    name,
    distTag: 'latest',
    version: '0.0.2',
  });
  expect(result).toEqual({
    status: 'refused',
    code: 'E_CONCURRENT_CHANGE',
    applied: effects.slice(0, 4),
  });
  expect(latestVersions(fake)).toEqual(['0.0.2', '0.0.1', '0.0.1']);
});

it('verifies every artifact before moving any dist-tag', () => {
  const registry = new FakeRegistry();
  const effects = planRelease(inputFor());
  const incomplete = [effects[0], ...effects.slice(3)];
  expect(registry.apply(incomplete)).toEqual({
    status: 'refused',
    code: 'E_INTEGRITY_MISMATCH',
    applied: [effects[0]],
  });
  expect(latestVersions(registry)).toEqual([undefined, undefined, undefined]);
});

it('keeps published versions immutable when an upload is replayed', () => {
  const registry = new FakeRegistry();
  const [effect] = planRelease(inputFor());
  expect(registry.apply([effect])).toEqual({ status: 'complete', applied: [effect] });
  expect(registry.apply([effect])).toEqual({ status: 'complete', applied: [] });
  expect(registry.apply([{ ...effect, integrity: 'sha512-different' }])).toEqual({
    status: 'refused',
    code: 'E_INTEGRITY_MISMATCH',
    applied: [],
  });
  expect(registry.snapshot()[effect.name].versions[effect.version]).toBe(effect.integrity);
});

it.each(['fail', 'lost-ack'])('resumes only the missing uploads after upload 1 (%s)', (kind) => {
  const registry = new FakeRegistry(publishedRelease('0.0.1'));
  const plan = () => planRelease(inputFor({ registry: registry.snapshot() }));
  const effects = plan();
  expect(registry.apply(effects, { kind, effect: 'publish', after: 1 })).toEqual({
    status: 'interrupted',
    applied: kind === 'fail' ? [effects[0]] : [],
  });
  const afterFault = registry.snapshot();
  expect(names.map((name) => afterFault[name].versions['0.1.0'])).toEqual([
    effects[0].integrity,
    undefined,
    undefined,
  ]);
  expect(latestVersions(registry)).toEqual(['0.0.1', '0.0.1', '0.0.1']);

  const resume = plan();
  expect(resume).toEqual(effects.slice(1));
  expect(registry.apply(resume)).toEqual({ status: 'complete', applied: resume });
  expect(latestVersions(registry)).toEqual(['0.1.0', '0.1.0', '0.1.0']);
  expect(plan()).toEqual([]);
});

it.each(['fail', 'lost-ack'])(
  'resumes only the missing promotions after promotion 1 (%s)',
  (kind) => {
    const registry = new FakeRegistry(publishedRelease('0.0.1'));
    const plan = () => planRelease(inputFor({ registry: registry.snapshot() }));
    const effects = plan();
    expect(registry.apply(effects, { kind, effect: 'promote', after: 1 })).toEqual({
      status: 'interrupted',
      applied: effects.slice(0, kind === 'fail' ? 5 : 4),
    });
    expect(latestVersions(registry)).toEqual(['0.1.0', '0.0.1', '0.0.1']);

    const resume = plan();
    expect(resume).toEqual(effects.slice(5));
    expect(registry.apply(resume)).toEqual({ status: 'complete', applied: resume });
    expect(latestVersions(registry)).toEqual(['0.1.0', '0.1.0', '0.1.0']);
    expect(plan()).toEqual([]);
  },
);

it('prints the CLI result and returns a failure status for a refusal or unreadable input', () => {
  withTempDir((fixture) => {
    const inputPath = path.join(fixture, 'release-plan.json');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(runCli(inputPath)).toBe(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining('ENOENT'));

      const input = inputFor();
      fs.writeFileSync(inputPath, JSON.stringify(input));
      expect(runCli(inputPath)).toBe(0);
      expect(JSON.parse(log.mock.lastCall[0])).toEqual(planRelease(input));

      fs.writeFileSync(inputPath, JSON.stringify({ ...input, tag: 'vgarbage' }));
      expect(runCli(inputPath)).toBe(1);
      expect(JSON.parse(log.mock.lastCall[0])).toEqual({ code: 'E_TAG_FORMAT' });
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  });
});

it('versions a disposable copy of the pending changeset without creating a commit or tag', () => {
  withGitFixture((fixture, git) => {
    const require = createRequire(import.meta.url);
    const binJs = path.join(
      path.dirname(require.resolve('@changesets/cli/package.json')),
      'bin.js',
    );
    const changeset = '.changeset/e04-astro-subpaths.md';
    const manifests = dirs.map((name) => `packages/${name}/package.json`);
    const realFiles = [changeset, ...manifests];
    const before = realFiles.map((file) => fs.readFileSync(path.join(repoRoot, file)));
    const write = (file, contents) => {
      const destination = path.join(fixture, file);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.writeFileSync(destination, contents);
    };
    write(
      'package.json',
      JSON.stringify({ name: 'fixture-root', version: '0.0.0', private: true }),
    );
    write('pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
    write('.changeset/config.json', fs.readFileSync(path.join(repoRoot, '.changeset/config.json')));
    realFiles.forEach((file, index) => write(file, before[index]));
    git('add', '-A');
    git('commit', '-qm', 'init');
    const head = git('rev-parse', 'HEAD');

    execFileSync(process.execPath, [binJs, 'version'], {
      cwd: fixture,
      env: {
        ...cleanEnv,
        NPM_CONFIG_USERCONFIG: path.join(fixture, '.empty-npmrc'),
        NPM_CONFIG_REGISTRY: 'http://127.0.0.1:0/',
      },
    });

    for (const manifest of manifests) {
      expect(JSON.parse(fs.readFileSync(path.join(fixture, manifest), 'utf8')).version).toBe(
        '0.1.0',
      );
    }
    expect(fs.existsSync(path.join(fixture, changeset))).toBe(false);
    expect(git('tag', '-l')).toBe('');
    expect(git('rev-parse', 'HEAD')).toBe(head);
    expect(realFiles.map((file) => fs.readFileSync(path.join(repoRoot, file)))).toEqual(before);
  });
});
