import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const nonEmpty = (value) => typeof value === 'string' && value.trim().length > 0;

export function isAcceptableEvidenceRow(row) {
  return (
    row !== null &&
    row !== undefined &&
    nonEmpty(row.reviewer) &&
    nonEmpty(row.implementer) &&
    row.reviewer !== row.implementer &&
    typeof row.commitSha === 'string' &&
    /^[0-9a-f]{7,40}$/.test(row.commitSha) &&
    ['provider', 'model', 'session', 'result'].every((key) => nonEmpty(row[key]))
  );
}

describe('evidence contract', () => {
  it('documents the required contract and reporting policy', () => {
    const contributing = read('../../CONTRIBUTING.md');
    for (const token of [
      'requirement ID',
      'phase/wave',
      'expected',
      'command/scenario',
      'result/exit',
      'SHA+dep tuple',
      'evidence path/digest',
      'reviewer/time',
      'PASS/FAIL/BLOCKED/NOT RUN',
      'reviewer is not the implementer',
      'NOT RUN',
      'wave test plan',
      'handoff',
      'verify:foundation',
    ]) {
      expect(contributing).toContain(token);
    }
    expect(contributing.toLowerCase()).toMatch(/material change[^.]*void/);
    expect(read('../../SECURITY.md')).toContain('Reporting');
  });

  it('accepts complete independent evidence and rejects incomplete or self-reviewed rows', () => {
    const row = JSON.parse(read('./fixtures/evidence-row.json'));
    expect(isAcceptableEvidenceRow(row)).toBe(true);
    expect(isAcceptableEvidenceRow({ ...row, reviewer: row.implementer })).toBe(false);
    for (const key of ['commitSha', 'implementer', 'provider', 'model', 'session', 'result']) {
      const incomplete = { ...row };
      delete incomplete[key];
      expect(isAcceptableEvidenceRow(incomplete)).toBe(false);
    }
    for (const commitSha of ['abc123', 'g'.repeat(40), 'a'.repeat(41)]) {
      expect(isAcceptableEvidenceRow({ ...row, commitSha })).toBe(false);
    }
  });
});
