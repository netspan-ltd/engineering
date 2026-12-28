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
]);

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
    if (
      result.ok ||
      (DEV_ONLY_EXCEPTIONS.has(record?.name) &&
        DEV_ONLY_EXCEPTIONS.get(record.name) === record?.license)
    )
      continue;
    add(
      record,
      result.reason ||
        (restricted.has(record?.license)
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

export function main() {
  const patternsPath = process.env.SECRET_PATTERNS || 'scripts/secret-patterns.txt';
  const patterns = loadSecretPatterns(patternsPath);
  if (!patterns.ok) {
    console.error(patterns.reason);
    process.exitCode = 1;
    return;
  }
  try {
    const licences = checkLicences(collectLicences());
    if (!licences.ok) {
      for (const failure of licences.failures)
        console.error(`${failure.name}@${failure.version}: ${failure.license} — ${failure.reason}`);
      process.exitCode = 1;
      return;
    }
    const audit = spawnSync(getVerifiedPnpm(), ['audit', '--audit-level=high', '--json'], {
      encoding: 'utf8',
    });
    let result = { reachable: false };
    try {
      if (!audit.error && audit.status !== null) {
        const vulnerabilities = JSON.parse(audit.stdout).metadata?.vulnerabilities;
        if (vulnerabilities) result = { reachable: true, vulnerabilities };
      }
    } catch {
      /* unavailable */
    }
    const classification = classifyAudit(result);
    if (!classification.ok) {
      console.error(classification.reason);
      process.exitCode = 1;
      return;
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
    if (hits.length) {
      for (const hit of hits) console.error(`${hit.file}:${hit.line} rule=${hit.rule}`);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(`security gate unavailable: ${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
