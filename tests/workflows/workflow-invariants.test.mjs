import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { parse, parseAllDocuments } from 'yaml';

// E06 can allow exactly one release workflow by adding its filename here.
const RELEASE_WORKFLOW_ALLOWLIST = [];
const TRUSTED_OWNERS = ['actions', 'github', 'pnpm', 'netspan-ltd'];
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const workflowsDir = join(root, '.github/workflows');

export function workflowViolations(doc, filename, rawText = '') {
  const violations = [];
  const release = RELEASE_WORKFLOW_ALLOWLIST.includes(filename);
  if (!doc || typeof doc !== 'object') return ['workflow must be a map'];
  if (doc.permissions === null || doc.permissions === undefined)
    violations.push('missing top-level permissions');
  const checkPermissions = (permissions, scope) => {
    if (
      !release &&
      (permissions === 'write-all' ||
        (permissions &&
          typeof permissions === 'object' &&
          Object.values(permissions).includes('write')))
    ) {
      violations.push(`${scope} grants write permissions`);
    }
  };
  checkPermissions(doc.permissions, 'workflow');
  const events =
    typeof doc.on === 'string'
      ? [doc.on]
      : Array.isArray(doc.on)
        ? doc.on
        : Object.keys(doc.on ?? {});
  if (events.some((event) => ['pull_request_target', 'workflow_run'].includes(event)))
    violations.push('forbidden trigger');
  if (/\bsecrets\s*[.\[]|\(\s*secrets\s*\)/i.test(rawText)) violations.push('secrets context');
  const checkUses = (uses) => {
    if (typeof uses !== 'string' || uses.startsWith('./')) return;
    if (!/^[^/\s@]+\/(?:[^\s@]+)@[a-fA-F0-9]{40}$/.test(uses))
      violations.push(`unpinned uses: ${uses}`);
    if (!TRUSTED_OWNERS.includes(uses.split('/')[0])) violations.push(`untrusted owner: ${uses}`);
  };
  const checkRun = (run) => {
    if (typeof run !== 'string') return;
    if (!release && /\b(?:npm|pnpm|yarn|changeset)\b[^\n;&|]*\spublish\b/.test(run))
      violations.push('publish command');
    if (/\$\{\{\s*github\.(?:event\.|head_ref\b|[\w.]+\.(?:body|title|ref)\b)/i.test(run))
      violations.push('untrusted context in run');
  };
  for (const job of Object.values(doc.jobs ?? {})) {
    if (!job || typeof job !== 'object') continue;
    checkPermissions(job.permissions, 'job');
    if (job.secrets === 'inherit') violations.push('inherited secrets');
    if (JSON.stringify(job['runs-on'] ?? '').includes('self-hosted'))
      violations.push('self-hosted runner');
    if (/-(?:x?large)\b/i.test(JSON.stringify(job['runs-on'] ?? '')))
      violations.push('larger runner');
    checkUses(job.uses);
    for (const step of job.steps ?? []) {
      checkUses(step.uses);
      checkRun(step.run);
      if (typeof step.uses !== 'string') continue;
      if (/^actions\/upload-artifact(?:@|\/)/i.test(step.uses)) {
        const retentionDays = Number(step.with?.['retention-days']);
        if (Number.isFinite(retentionDays) && retentionDays > 7)
          violations.push('retention-days exceeds 7');
      }
      if (/^actions\/cache(?:@|\/)/i.test(step.uses)) violations.push('actions/cache not allowed');
    }
  }
  return violations;
}

const fixtureText = readFileSync(join(root, 'tests/workflows/fixtures/bad-workflows.yml'), 'utf8');
const fixtures = parseAllDocuments(fixtureText).map((document) => {
  if (document.errors.length) throw document.errors[0];
  return { doc: document.toJS(), raw: document.toString() };
});

describe('workflow invariants', () => {
  it('accepts every real workflow', () => {
    const files = readdirSync(workflowsDir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const raw = readFileSync(join(workflowsDir, file), 'utf8');
      expect(workflowViolations(parse(raw), file, raw), file).toEqual([]);
    }
  });
  it('rejects every bad fixture', () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(12);
    for (const { doc, raw } of fixtures) {
      expect(workflowViolations(doc, 'fixture.yml', raw), doc.name).not.toEqual([]);
    }
  });
  it('allows retention-days at the 7-day boundary and rejects 8', () => {
    const upload = (retentionDays) => ({
      on: 'push',
      permissions: { contents: 'read' },
      jobs: {
        t: {
          'runs-on': 'ubuntu-26.04',
          steps: [
            {
              uses: 'actions/upload-artifact@0123456789abcdef0123456789abcdef01234567',
              with: { name: 'x', path: 'x', 'retention-days': retentionDays },
            },
          ],
        },
      },
    });
    expect(workflowViolations(upload(7), 'fixture.yml', '')).toEqual([]);
    expect(workflowViolations(upload(8), 'fixture.yml', '')).toContain('retention-days exceeds 7');
  });
  for (const marker of [
    'bad-id-token-write',
    'bad-publish-step',
    'bad-secrets-inherit',
    'bad-untrusted-owner',
    'bad-publish-pnpm-recursive',
    'bad-secrets-bracket',
    'bad-larger-runner',
    'bad-retention',
    'bad-actions-cache',
  ]) {
    it(`rejects ${marker}`, () => {
      const fixture = fixtures.find(({ doc }) => doc.name === marker);
      expect(fixture).toBeDefined();
      const violations = workflowViolations(fixture.doc, 'fixture.yml', fixture.raw);
      expect(violations).not.toEqual([]);
      if (marker === 'bad-larger-runner') expect(violations).toContain('larger runner');
      if (marker === 'bad-retention') expect(violations).toContain('retention-days exceeds 7');
      if (marker === 'bad-actions-cache') expect(violations).toContain('actions/cache not allowed');
    });
  }
});
