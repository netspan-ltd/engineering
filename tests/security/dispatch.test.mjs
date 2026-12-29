import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { expect, it } from 'vitest';

import { resolveToolchainDir } from '../../scripts/check-toolchain.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const script = join(root, 'scripts/check-security.mjs');
// Port zero cannot have a listening registry. The child inherits no proxy or registry config.
const registry = 'http://127.0.0.1:0/';

function withSecurityFixture({ licence = 'MIT', secret = false }, test) {
  const cwd = mkdtempSync(join(tmpdir(), 'security-dispatch-'));
  try {
    const dependency = join(cwd, 'node_modules/.pnpm/sample@1.0.0/node_modules/sample');
    mkdirSync(dependency, { recursive: true });
    writeFileSync(
      join(cwd, 'package.json'),
      JSON.stringify({ name: 'security-fixture', dependencies: { sample: '1.0.0' } }),
    );
    writeFileSync(
      join(dependency, 'package.json'),
      JSON.stringify({ name: 'sample', version: '1.0.0', license: licence }),
    );
    writeFileSync(
      join(cwd, 'pnpm-lock.yaml'),
      `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      sample:
        specifier: 1.0.0
        version: 1.0.0
packages:
  sample@1.0.0:
    resolution: {tarball: '${registry}sample.tgz'}
snapshots:
  sample@1.0.0: {}
`,
    );
    const trackedFile = join(cwd, 'tracked.txt');
    if (secret)
      copyFileSync(join(root, 'tests/security/fixtures/generic-secret.sample'), trackedFile);
    else writeFileSync(trackedFile, 'public content\n');
    // Provide a tracked-file list for the fixture without creating a Git checkout.
    writeFileSync(
      join(cwd, 'git'),
      '#!/bin/sh\n[ "$*" = "ls-files -z" ] || exit 2\nprintf "tracked.txt\\000"\n',
      {
        mode: 0o700,
      },
    );
    const env = {
      PATH: cwd,
      HOME: cwd,
      SECRET_PATTERNS: join(root, 'scripts/secret-patterns.txt'),
      NETSPAN_TOOLCHAIN_DIR: resolveToolchainDir(),
      NPM_CONFIG_USERCONFIG: '/dev/null',
      pnpm_config_globalconfig: '/dev/null',
      pnpm_config_registry: registry,
      pnpm_config_fetch_retries: '0',
      pnpm_config_fetch_timeout: '1000',
      pnpm_config_manage_package_manager_versions: 'false',
      pnpm_config_pm_on_fail: 'error',
    };
    test((...args) => {
      const result = spawnSync(process.execPath, args, {
        cwd,
        env,
        encoding: 'utf8',
        timeout: 10_000,
      });
      expect(result.error).toBeUndefined();
      expect(result.signal).toBeNull();
      return result;
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

it('wires the full and split security commands to their CLI operations', () => {
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  expect(scripts['check:security']).toBe('node scripts/check-security.mjs full');
  expect(scripts['check:security:local']).toBe('node scripts/check-security.mjs local');
  expect(scripts['check:security:audit']).toBe('node scripts/check-security.mjs audit');
});

it('runs the full security command in the foundation gate', () => {
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  expect(scripts['verify:foundation'].split(/\s*&&\s*/)).toContain('npm run check:security');
});

it('passes clean local security without a reachable registry', () => {
  withSecurityFixture({}, (run) => {
    const { status, stderr } = run(script, 'local');
    expect(status, stderr).toBe(0);
    expect(stderr).toBe('');
  });
});

it.each([
  ['explicit full', ['full']],
  ['default', []],
  ['audit-only', ['audit']],
])(
  'fails %s CLI security when the verified pnpm audit cannot reach the registry',
  (_mode, args) => {
    withSecurityFixture({}, (run) => {
      const { status, stderr } = run(script, ...args);
      expect(status, stderr).toBe(1);
      expect(stderr.trim()).toBe('audit unavailable: registry unreachable');
    });
  },
);

it.each([
  ['a tracked secret', { secret: true }, /tracked\.txt:\d+ rule=\d+/],
  ['a disallowed licence', { licence: 'GPL-3.0' }, /sample@1\.0\.0: GPL-3\.0/],
])('rejects %s in local, full and default CLI modes', (_defect, fixture, diagnostic) => {
  withSecurityFixture(fixture, (run) => {
    const direct = run(
      '--input-type=module',
      '--eval',
      `import { checkLocalSecurity } from ${JSON.stringify(pathToFileURL(script).href)}; console.log(checkLocalSecurity());`,
    );
    expect(direct.status, direct.stderr).toBe(0);
    expect(direct.stdout.trim()).toBe('false');
    expect(direct.stderr).toMatch(diagnostic);

    const local = run(script, 'local');
    expect(local.status, local.stderr).toBe(1);
    expect(local.stderr).toMatch(diagnostic);
    expect(local.stderr).not.toContain('audit unavailable');

    const full = run(script, 'full');
    expect(full.status, full.stderr).toBe(1);
    expect(full.stderr).toMatch(diagnostic);
    expect(full.stderr).toContain('audit unavailable: registry unreachable');

    const defaultResult = run(script);
    expect(defaultResult.status, defaultResult.stderr).toBe(1);
    expect(defaultResult.stderr).toMatch(diagnostic);
    expect(defaultResult.stderr).toContain('audit unavailable: registry unreachable');
  });
});
