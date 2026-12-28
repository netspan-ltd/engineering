import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { expect, it } from 'vitest';

const denylist = 'tests/security/fixtures/private-scan/denylist.sample.txt';
const leak = 'tests/security/fixtures/private-scan/leak.sample.md';
function run(args, path = denylist) {
  return spawnSync(process.execPath, ['scripts/private-scan.mjs', ...args], {
    encoding: 'utf8',
    env: { ...process.env, PRIVATE_DENYLIST: path },
  });
}
it('reports a synthetic leak without exposing the value', () => {
  const result = run([leak]);
  expect(result.status).not.toBe(0);
  expect(result.stdout + result.stderr).toContain(`${leak}:3 rule=private-id`);
  expect(result.stdout + result.stderr).not.toContain('ACME-SECRET-PROJECT-XYZ');
});
it('accepts clean files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'private-scan-'));
  try {
    const file = join(dir, 'clean.txt');
    writeFileSync(file, 'Nothing to report.\n');
    const result = run([file]);
    expect(result.status).toBe(0);
    expect(result.stdout + result.stderr).toBe('');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it('requires the denylist when requested', () => {
  const dir = mkdtempSync(join(tmpdir(), 'private-scan-'));
  try {
    const result = run(['--require'], join(dir, 'missing'));
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('private denylist required: failing closed');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it('scans merge conflict resolutions in a range without exposing the value', () => {
  const dir = mkdtempSync(join(tmpdir(), 'private-scan-merge-'));
  const script = resolve('scripts/private-scan.mjs');
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  };
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: dir,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  try {
    git('-c', 'init.defaultBranch=main', 'init');
    writeFileSync(join(dir, 'file.txt'), 'base\n');
    git('add', 'file.txt');
    git('commit', '-m', 'base');
    const base = git('rev-parse', 'HEAD');
    git('checkout', '-b', 'feature');
    writeFileSync(join(dir, 'file.txt'), 'clean feature\n');
    git('commit', '-am', 'feature');
    git('checkout', 'main');
    writeFileSync(join(dir, 'file.txt'), 'clean main\n');
    git('commit', '-am', 'main');
    const cleanHead = git('rev-parse', 'HEAD');
    const merge = spawnSync('git', ['merge', 'feature'], { cwd: dir, env, encoding: 'utf8' });
    expect(merge.status).not.toBe(0);
    writeFileSync(join(dir, 'file.txt'), 'ACME-SECRET-PROJECT-XYZ\n');
    git('add', 'file.txt');
    git('commit', '-m', 'resolve merge');
    const mergeHead = git('rev-parse', 'HEAD');
    const denylistPath = join(dir, 'denylist.txt');
    writeFileSync(
      denylistPath,
      `${createHash('sha256').update('ACME-SECRET-PROJECT-XYZ').digest('hex')}\n`,
    );
    const scan = (range) =>
      spawnSync(process.execPath, [script, '--range', range, '--require'], {
        cwd: dir,
        env: { ...env, PRIVATE_DENYLIST: denylistPath },
        encoding: 'utf8',
      });
    const result = scan(`${cleanHead}..${mergeHead}`);
    expect(result.status).not.toBe(0);
    expect(result.stdout + result.stderr).toContain('commit:');
    expect(result.stdout + result.stderr).toContain('rule=private-id');
    expect(result.stdout + result.stderr).not.toContain('ACME-SECRET-PROJECT-XYZ');
    const fullRange = scan(`${base}..${mergeHead}`);
    expect(fullRange.status).not.toBe(0);
    expect(fullRange.stdout + fullRange.stderr).toContain('commit:');
    expect(fullRange.stdout + fullRange.stderr).toContain('rule=private-id');
    expect(fullRange.stdout + fullRange.stderr).not.toContain('ACME-SECRET-PROJECT-XYZ');
    expect(scan(`${base}..${cleanHead}`).status).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
