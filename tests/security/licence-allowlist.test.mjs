import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import {
  BASE_ALLOWLIST,
  checkLicences,
  checkRegistryAudit,
  classifyAudit,
  collectLicences,
  isLicenceAllowed,
  loadSecretPatterns,
  main,
  scanSecrets,
} from '../../scripts/check-security.mjs';

describe('licence and public security gate', () => {
  it('evaluates SPDX expressions and requires review of unknown licences', () => {
    expect(isLicenceAllowed('GPL-3.0', BASE_ALLOWLIST).ok).toBe(false);
    expect(isLicenceAllowed('(MIT OR GPL-3.0)', BASE_ALLOWLIST).ok).toBe(true);
    expect(isLicenceAllowed('MIT AND GPL-3.0', BASE_ALLOWLIST).ok).toBe(false);
    for (const expr of ['UNKNOWN', ''])
      expect(isLicenceAllowed(expr, BASE_ALLOWLIST)).toEqual({
        ok: false,
        reason: 'review-required',
      });
  });
  it('limits exceptions to named development dependencies', () => {
    expect(
      checkLicences({ prod: [{ name: 'x', version: '1', license: 'MPL-2.0' }], full: [] }).ok,
    ).toBe(false);
    const full = [
      { name: 'lightningcss', version: '1.33.0', license: 'MPL-2.0' },
      { name: 'spdx-license-ids', version: '3.0.24', license: 'CC0-1.0' },
      { name: 'spdx-exceptions', version: '2.5.0', license: 'CC-BY-3.0' },
    ];
    expect(checkLicences({ prod: [], full }).ok).toBe(true);
    expect(
      checkLicences({ prod: [full[0]], full: [] }).failures.some(
        (f) => f.reason === 'dev-only exception in production closure: failing closed',
      ),
    ).toBe(true);
    expect(
      checkLicences({
        prod: [],
        full: [{ name: 'some-other-pkg', version: '1', license: 'CC0-1.0' }],
      }).failures[0].reason,
    ).toBe('unapproved package for restricted licence');
  });
  const mdnData = (version, license = 'CC0-1.0') => ({ name: 'mdn-data', version, license });
  const tslib = (version) => ({ name: 'tslib', version, license: '0BSD' });

  // Catches: an emptied or changed approved-version set.
  it('accepts the version-bound development exceptions at their approved versions', () => {
    const full = [mdnData('2.0.28'), mdnData('2.27.1'), tslib('2.9.1')];
    expect(checkLicences({ prod: [], full })).toEqual({ ok: true, failures: [] });
  });
  // Catches: devExceptionAllows returning true, or a name losing its version pin.
  it.each([mdnData('9.9.9'), tslib('9.9.9')])(
    'fails closed on the unapproved version $name@$version',
    (record) => {
      expect(checkLicences({ prod: [], full: [record] })).toEqual({
        ok: false,
        failures: [
          { ...record, reason: 'dev-only exception version not approved: failing closed' },
        ],
      });
    },
  );
  // Catches: removal of the production-closure check, which does not use devExceptionAllows.
  it.each([mdnData('2.0.28'), tslib('2.9.1')])(
    'rejects the approved exception $name@$version in the production closure',
    (record) => {
      expect(checkLicences({ prod: [record], full: [] })).toEqual({
        ok: false,
        failures: [
          { ...record, reason: 'production licence not allowlisted' },
          { ...record, reason: 'dev-only exception in production closure: failing closed' },
        ],
      });
    },
  );
  // Catches: devExceptionAllows returning true, or ignoring the licence paired with the name.
  it('does not extend an exception to another licence on an approved name and version', () => {
    const record = mdnData('2.0.28', 'SEE LICENSE IN LICENSE');
    expect(checkLicences({ prod: [], full: [record] })).toEqual({
      ok: false,
      failures: [{ ...record, reason: 'review-required' }],
    });
  });
  it('fails closed on unavailable audit or patterns', () => {
    expect(classifyAudit({ reachable: false })).toEqual({
      ok: false,
      reason: 'audit unavailable: not a pass',
    });
    expect(classifyAudit({ reachable: true, vulnerabilities: { high: 0, critical: 0 } }).ok).toBe(
      true,
    );
    expect(classifyAudit({ reachable: true, vulnerabilities: { high: 1, critical: 0 } }).ok).toBe(
      false,
    );
    expect(loadSecretPatterns('/nonexistent/secret-patterns.txt')).toEqual({
      ok: false,
      reason: 'secret-patterns missing/empty: failing closed',
    });
  });
  it('fails closed in the CLI when secret patterns are missing', () => {
    const r = spawnSync(process.execPath, ['scripts/check-security.mjs', 'local'], {
      encoding: 'utf8',
      env: { ...process.env, SECRET_PATTERNS: '/nonexistent' },
    });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('secret-patterns missing/empty: failing closed');
  });
  it('collects licences recursively for the full and production trees', () => {
    const calls = [];
    const result = collectLicences((args) => {
      calls.push(args);
      return { MIT: [{ name: 'workspace-dependency', versions: ['1', '2'] }] };
    });
    expect(calls).toEqual([
      ['-r', 'licenses', 'list', '--json'],
      ['-r', 'licenses', 'list', '--prod', '--json'],
    ]);
    expect(result.full).toEqual([
      { name: 'workspace-dependency', version: '1', license: 'MIT' },
      { name: 'workspace-dependency', version: '2', license: 'MIT' },
    ]);
    expect(result.prod).toEqual(result.full);
  });
  it('finds synthetic secrets without returning their values', () => {
    const patterns = loadSecretPatterns('scripts/secret-patterns.txt');
    expect(patterns.ok).toBe(true);
    const path = 'tests/security/fixtures/generic-secret.sample';
    const hits = scanSecrets({
      patterns: patterns.patterns,
      files: [{ path, content: readFileSync(path, 'utf8') }],
    });
    expect(hits.some((hit) => hit.file === path)).toBe(true);
    expect(JSON.stringify(hits)).not.toContain('npm_AAAA');
    expect(JSON.stringify(hits)).not.toContain('/home/example');
  });
  it('accepts the installed dependency tree', () => {
    const { full, prod } = collectLicences();
    expect(full.length).toBeGreaterThan(0);
    expect(full.some((r) => r.name === 'spdx-exceptions')).toBe(true);
    expect(full.some((r) => r.name === 'lightningcss')).toBe(true);
    expect(checkLicences({ full, prod }).ok).toBe(true);
  });
});

const auditReport = (high, critical) =>
  JSON.stringify({ metadata: { vulnerabilities: { high, critical } } });

const auditCases = [
  ['a clean report', { status: 0, stdout: auditReport(0, 0) }, { ok: true }],
  [
    'a high advisory',
    { status: 1, stdout: auditReport(1, 0) },
    { ok: false, reason: 'advisory: high/critical advisory found' },
  ],
  [
    'a critical advisory',
    { status: 1, stdout: auditReport(0, 1) },
    { ok: false, reason: 'advisory: high/critical advisory found' },
  ],
  [
    'an unreachable registry',
    { status: 1, stderr: 'ERR_PNPM_AUDIT_BAD_RESPONSE Failed to request the audit endpoint' },
    { ok: false, reason: 'audit unavailable: registry unreachable' },
  ],
  [
    'invalid response JSON from the registry',
    { status: 1, stderr: 'ERR_PNPM_AUDIT_BAD_RESPONSE The audit endpoint returned invalid JSON' },
    { ok: false, reason: 'audit unavailable: invalid or incomplete output' },
  ],
  [
    'invalid CLI output',
    { status: 0, stdout: '{' },
    { ok: false, reason: 'audit unavailable: invalid or incomplete output' },
  ],
  [
    'an incomplete report',
    { status: 0, stdout: auditReport(0) },
    { ok: false, reason: 'audit unavailable: invalid or incomplete output' },
  ],
  [
    'a launch failure',
    { status: null, error: new Error('spawn failed') },
    { ok: false, reason: 'audit unavailable: unexpected process failure' },
  ],
  [
    'a signal after a clean report',
    { status: null, signal: 'SIGTERM', stdout: auditReport(0, 0) },
    { ok: false, reason: 'audit unavailable: unexpected process failure' },
  ],
  [
    'a non-zero status with a clean report',
    { status: 1, stdout: auditReport(0, 0) },
    { ok: false, reason: 'audit unavailable: unexpected process failure' },
  ],
];

describe('registry advisory audit operation', () => {
  it.each(auditCases)(
    'classifies %s without contacting the registry',
    (_scenario, audit, expected) => {
      const calls = [];
      const result = checkRegistryAudit((args) => {
        calls.push(args);
        return audit;
      });
      expect(calls).toEqual([['audit', '--audit-level=high', '--json']]);
      expect(result).toEqual(expected);
    },
  );
});

describe('full security verification', () => {
  function runFullSecurity(localPassed, audit) {
    const savedExitCode = process.exitCode;
    const local = vi.fn(() => localPassed);
    const runAudit = vi.fn(() => audit);
    const stdout = vi.spyOn(console, 'log').mockImplementation(() => {});
    const stderr = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      process.exitCode = 0;
      main({ local, runAudit });
      expect(local).toHaveBeenCalledTimes(1);
      expect(runAudit).toHaveBeenCalledTimes(1);
      expect(runAudit).toHaveBeenCalledWith(['audit', '--audit-level=high', '--json']);
      return { status: process.exitCode, errors: stderr.mock.calls.flat() };
    } finally {
      process.exitCode = savedExitCode;
      stdout.mockRestore();
      stderr.mockRestore();
    }
  }

  it.each(auditCases)(
    'requires an acceptable audit when pnpm gives %s',
    (_scenario, audit, expected) => {
      expect(runFullSecurity(true, audit)).toEqual({
        status: expected.ok ? 0 : 1,
        errors: expected.reason ? [expected.reason] : [],
      });
    },
  );

  it('fails when the local security check fails even with a clean registry audit', () => {
    expect(runFullSecurity(false, { status: 0, stdout: auditReport(0, 0) }).status).toBe(1);
  });
});
