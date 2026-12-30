// Only generic-secret.sample is excluded from the tracked-file scan because it intentionally
// matches secret patterns; its detection is tested separately. This gate carries no private identifiers.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import parse from 'spdx-expression-parse';

import { getVerifiedPnpm } from './check-toolchain.mjs';

export const BASE_ALLOWLIST = new Set([
  'MIT',
  'Apache-2.0',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'BlueOak-1.0.0',
]);
export const DEV_ONLY_EXCEPTIONS = new Map([
  ['lightningcss', 'MPL-2.0'],
  ['lightningcss-linux-x64-gnu', 'MPL-2.0'],
  ['spdx-license-ids', 'CC0-1.0'],
  ['spdx-exceptions', 'CC-BY-3.0'],
  ['axe-core', 'MPL-2.0'],
  ['language-subtag-registry', 'CC0-1.0'],
  ['mdn-data', 'CC0-1.0'],
  ['tslib', '0BSD'],
]);
// Dev-only exceptions pinned to exact owner-approved versions. A name listed here fails CLOSED unless
// the resolved version is in its approved set, so the name-keyed exception above cannot silently
// authorise an unapproved version.
export const DEV_ONLY_EXCEPTION_VERSIONS = new Map([
  ['mdn-data', new Set(['2.0.28', '2.27.1'])],
  ['tslib', new Set(['2.9.1'])],
]);

function devExceptionAllows(record) {
  if (
    !DEV_ONLY_EXCEPTIONS.has(record?.name) ||
    DEV_ONLY_EXCEPTIONS.get(record.name) !== record?.license
  )
    return false;
  const approvedVersions = DEV_ONLY_EXCEPTION_VERSIONS.get(record.name);
  return approvedVersions ? approvedVersions.has(record?.version) : true;
}

export function isLicenceAllowed(expr, allowSet) {
  if (
    typeof expr !== 'string' ||
    !expr.trim() ||
    expr === 'UNKNOWN' ||
    expr.startsWith('SEE LICENSE')
  )
    return { ok: false, reason: 'review-required' };
  try {
    const evaluate = (node) =>
      node.license
        ? allowSet.has(node.license)
        : node.conjunction === 'or'
          ? evaluate(node.left) || evaluate(node.right)
          : node.conjunction === 'and'
            ? evaluate(node.left) && evaluate(node.right)
            : false;
    return { ok: evaluate(parse(expr)) };
  } catch {
    return { ok: false, reason: 'review-required' };
  }
}

export function checkLicences({ prod, full }) {
  const failures = [];
  const add = (record, reason) =>
    failures.push({
      name: record?.name,
      version: record?.version,
      license: record?.license,
      reason,
    });
  for (const record of prod) {
    if (!isLicenceAllowed(record?.license, BASE_ALLOWLIST).ok)
      add(record, 'production licence not allowlisted');
    if (DEV_ONLY_EXCEPTIONS.has(record?.name))
      add(record, 'dev-only exception in production closure: failing closed');
  }
  const restricted = new Set(DEV_ONLY_EXCEPTIONS.values());
  for (const record of full) {
    const result = isLicenceAllowed(record?.license, BASE_ALLOWLIST);
    if (result.ok || devExceptionAllows(record)) continue;
    add(
      record,
      result.reason ||
        (DEV_ONLY_EXCEPTION_VERSIONS.has(record?.name)
          ? 'dev-only exception version not approved: failing closed'
          : restricted.has(record?.license)
            ? 'unapproved package for restricted licence'
            : 'licence not allowlisted'),
    );
  }
  return { ok: failures.length === 0, failures };
}

export function classifyAudit(result) {
  if (
    !result?.reachable ||
    !Number.isFinite(result.vulnerabilities?.high) ||
    !Number.isFinite(result.vulnerabilities?.critical)
  )
    return { ok: false, reason: 'audit unavailable: not a pass' };
  if (result.vulnerabilities.high !== 0 || result.vulnerabilities.critical !== 0)
    return { ok: false, reason: 'advisory: high/critical advisory found' };
  return { ok: true };
}

export function loadSecretPatterns(patternsPath) {
  try {
    const lines = readFileSync(patternsPath, 'utf8')
      .split(/\r?\n/)
      .filter((line) => line.trim() && !line.trimStart().startsWith('#'));
    if (!lines.length) throw new Error('empty');
    return {
      ok: true,
      patterns: lines.map((source, index) => ({ index: index + 1, re: new RegExp(source) })),
    };
  } catch {
    return { ok: false, reason: 'secret-patterns missing/empty: failing closed' };
  }
}

export function scanSecrets({ patterns, files }) {
  const hits = [];
  for (const file of files)
    for (const [index, line] of file.content.split(/\r?\n/).entries())
      for (const pattern of patterns) {
        pattern.re.lastIndex = 0;
        if (pattern.re.test(line))
          hits.push({ file: file.path, line: index + 1, rule: pattern.index });
      }
  return hits;
}

function defaultRun(args) {
  return JSON.parse(
    execFileSync(getVerifiedPnpm(), args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }),
  );
}

export function collectLicences(run = defaultRun) {
  const collect = (args) => {
    const data = run(args);
    if (!data || typeof data !== 'object' || Array.isArray(data))
      throw new Error('Invalid licence data');
    return Object.entries(data).flatMap(([license, records]) => {
      if (!Array.isArray(records)) throw new Error('Invalid licence records');
      return records.flatMap((record) => {
        const versions = Array.isArray(record.versions) ? record.versions : [record.version];
        return versions.map((version) => ({
          name: record.name,
          version,
          license: license || record.license,
        }));
      });
    });
  };
  return {
    full: collect(['-r', 'licenses', 'list', '--json']),
    prod: collect(['-r', 'licenses', 'list', '--prod', '--json']),
  };
}

export function checkLocalSecurity() {
  const patternsPath = process.env.SECRET_PATTERNS || 'scripts/secret-patterns.txt';
  const patterns = loadSecretPatterns(patternsPath);
  if (!patterns.ok) {
    console.error(patterns.reason);
    return false;
  }
  try {
    const licences = checkLicences(collectLicences());
    if (!licences.ok) {
      for (const failure of licences.failures)
        console.error(`${failure.name}@${failure.version}: ${failure.license} — ${failure.reason}`);
      return false;
    }
    const paths = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
      .split('\0')
      .filter(Boolean);
    const files = paths
      .filter(
        (path) =>
          resolve(path) !== resolve(patternsPath) &&
          path !== 'scripts/check-security.mjs' &&
          path !== 'tests/security/fixtures/generic-secret.sample',
      )
      .map((path) => ({ path, content: readFileSync(path, 'utf8') }));
    const hits = scanSecrets({ patterns: patterns.patterns, files });
    for (const hit of hits) console.error(`${hit.file}:${hit.line} rule=${hit.rule}`);
    return hits.length === 0;
  } catch (error) {
    console.error(`security gate unavailable: ${error.message}`);
    return false;
  }
}

export function checkRegistryAudit(
  run = (args) => spawnSync(getVerifiedPnpm(), args, { encoding: 'utf8' }),
) {
  const processFailure = { ok: false, reason: 'audit unavailable: unexpected process failure' };
  const invalidOutput = { ok: false, reason: 'audit unavailable: invalid or incomplete output' };
  let audit;
  try {
    audit = run(['audit', '--audit-level=high', '--json']);
  } catch {
    return processFailure;
  }
  if (!audit || audit.error || audit.signal || ![0, 1].includes(audit.status))
    return processFailure;

  let report;
  try {
    report = JSON.parse(audit.stdout);
  } catch {
    // pnpm can report a registry error as text instead of an audit report.
  }
  const vulnerabilities = report?.metadata?.vulnerabilities;
  if (
    !report?.error &&
    [vulnerabilities?.high, vulnerabilities?.critical].every(
      (count) => Number.isInteger(count) && count >= 0,
    )
  ) {
    const classification = classifyAudit({ reachable: true, vulnerabilities });
    return classification.ok && audit.status !== 0 ? processFailure : classification;
  }

  const diagnostic = `${audit.stdout ?? ''}\n${audit.stderr ?? ''}`;
  if (/returned (?:invalid JSON|an unexpected body)\b/.test(diagnostic)) return invalidOutput;
  if (
    /\bERR_PNPM_AUDIT_(?:BAD_RESPONSE|ENDPOINT_NOT_EXISTS)\b/.test(diagnostic) ||
    diagnostic.includes('Failed to request the audit endpoint')
  )
    return { ok: false, reason: 'audit unavailable: registry unreachable' };
  if (audit.status !== 0 && (report?.error || /\bERR_PNPM_/.test(diagnostic)))
    return processFailure;
  return invalidOutput;
}

function reportRegistryAudit(runAudit) {
  const result = checkRegistryAudit(runAudit);
  if (result.ok) console.log('audit: no high/critical advisories');
  else console.error(result.reason);
  return result.ok;
}

export function main({ local = checkLocalSecurity, runAudit } = {}) {
  const localPassed = local();
  const auditPassed = reportRegistryAudit(runAudit);
  if (!localPassed || !auditPassed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , operation = 'full', ...extra] = process.argv;
  if (extra.length || !['full', 'local', 'audit'].includes(operation)) {
    console.error('Usage: node scripts/check-security.mjs [full|local|audit]');
    process.exitCode = 1;
  } else if (operation === 'full') {
    main();
  } else if (!(operation === 'local' ? checkLocalSecurity() : reportRegistryAudit())) {
    process.exitCode = 1;
  }
}
