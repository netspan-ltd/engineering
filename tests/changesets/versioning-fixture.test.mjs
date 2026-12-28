import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const req = createRequire(import.meta.url);
const binJs = path.join(path.dirname(req.resolve('@changesets/cli/package.json')), 'bin.js');
const names = ['eslint-config', 'prettier-config', 'tsconfig'];
const cleanEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
);
let fixture;

beforeAll(() => {
  fs.mkdirSync(path.join(os.homedir(), '.cache'), { recursive: true });
  fixture = fs.mkdtempSync(path.join(os.homedir(), '.cache', 'changeset-fixture-'));
  const write = (file, contents) => {
    const destination = path.join(fixture, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, contents);
  };
  write('package.json', JSON.stringify({ name: 'fixture-root', version: '0.0.0', private: true }));
  write('pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
  for (const name of names) {
    write(
      `packages/${name}/package.json`,
      JSON.stringify({ name: `@netspan/${name}`, version: '0.0.0', private: true }),
    );
  }
  write('.changeset/config.json', fs.readFileSync(path.join(repoRoot, '.changeset/config.json')));
  write(
    '.changeset/test-bump.md',
    '---\n"@netspan/eslint-config": minor\n---\n\nsynthetic fixture bump\n',
  );
  const git = (...args) =>
    execFileSync('git', args, { cwd: fixture, stdio: 'pipe', env: cleanEnv });
  git('init', '-q');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'user.name', 'Fixture');
  git('add', '-A');
  git('-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'init');
});

afterAll(() => {
  if (fixture) fs.rmSync(fixture, { recursive: true, force: true });
});

it('versions the fixed group without a commit or tag in an isolated workspace', () => {
  execFileSync(process.execPath, [binJs, 'version'], {
    cwd: fixture,
    env: {
      ...cleanEnv,
      NPM_CONFIG_USERCONFIG: path.join(fixture, '.empty-npmrc'),
      NPM_CONFIG_REGISTRY: 'http://127.0.0.1:0/',
    },
  });
  for (const name of names) {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(fixture, 'packages', name, 'package.json'), 'utf8'),
    );
    expect(manifest.version).toBe('0.1.0');
  }
  expect(
    execFileSync('git', ['-C', fixture, 'tag', '-l'], { encoding: 'utf8', env: cleanEnv }).trim(),
  ).toBe('');
  expect(
    execFileSync('git', ['-C', fixture, 'rev-list', '--count', 'HEAD'], {
      encoding: 'utf8',
      env: cleanEnv,
    }).trim(),
  ).toBe('1');
  expect(fs.existsSync(path.join(fixture, '.changeset', 'test-bump.md'))).toBe(false);
});
