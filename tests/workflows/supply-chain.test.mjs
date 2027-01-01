import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';
import { parse } from 'yaml';

import { workflowViolations } from './workflow-invariants.test.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const workflowsDir = join(root, '.github/workflows');

function compatibilityArtifactViolations(doc) {
  const violations = [];
  for (const [jobName, job] of Object.entries(doc.jobs ?? {})) {
    for (const step of job.steps ?? []) {
      if (typeof step.uses !== 'string') continue;
      const where = `${jobName}: ${step.uses}`;
      if (/^actions\/upload-artifact(?:@|\/)/i.test(step.uses)) {
        const retentionDays = step.with?.['retention-days'];
        if (!(Number.isInteger(retentionDays) && retentionDays >= 1 && retentionDays <= 7)) {
          violations.push(`upload-artifact retention-days must be an integer in [1, 7] (${where})`);
        }
      }
      if (/^actions\/checkout(?:@|\/)/i.test(step.uses)) {
        if (step.with?.['persist-credentials'] !== false) {
          violations.push(`checkout must set persist-credentials: false (${where})`);
        }
      }
    }
  }
  return violations;
}

it('enforces supply-chain controls across workflows and audits compatibility artifact handling', () => {
  const files = readdirSync(workflowsDir);
  expect(files).toContain('compatibility.yml');

  for (const file of files) {
    const raw = readFileSync(join(workflowsDir, file), 'utf8');
    const doc = parse(raw);
    // The shared audit checks trusted SHA pins for artifact actions, cache use, and runner labels.
    expect(workflowViolations(doc, file, raw), file).toEqual([]);
    if (file !== 'compatibility.yml') continue;

    expect(doc.permissions, file).toEqual({ contents: 'read' });
    expect(raw, file).not.toContain('id-token');
    expect(compatibilityArtifactViolations(doc), file).toEqual([]);
  }
});

const pinnedSha = '0123456789abcdef0123456789abcdef01234567';
const uploadArtifact = `actions/Upload-Artifact@${pinnedSha}`;
const checkout = `actions/Checkout@${pinnedSha}`;

it.each([
  ['0', { 'retention-days': 0 }],
  ['missing', {}],
  ['8', { 'retention-days': 8 }],
])('rejects mixed-case artifact uploads with retention-days %s', (_label, inputs) => {
  const step = { uses: uploadArtifact, with: inputs };
  const doc = { jobs: { pack: { steps: [step] } } };
  expect(compatibilityArtifactViolations(doc)).toContain(
    `upload-artifact retention-days must be an integer in [1, 7] (pack: ${uploadArtifact})`,
  );
});

it.each([1, 7])('accepts mixed-case artifact uploads with retention-days %i', (retentionDays) => {
  const step = { uses: uploadArtifact, with: { 'retention-days': retentionDays } };
  const doc = { jobs: { pack: { steps: [step] } } };
  expect(compatibilityArtifactViolations(doc)).toEqual([]);
});

it('rejects mixed-case checkout with persist-credentials enabled', () => {
  const step = { uses: checkout, with: { 'persist-credentials': true } };
  const doc = { jobs: { pack: { steps: [step] } } };
  expect(compatibilityArtifactViolations(doc)).toContain(
    `checkout must set persist-credentials: false (pack: ${checkout})`,
  );
});

it('accepts mixed-case checkout with persist-credentials disabled', () => {
  const step = { uses: checkout, with: { 'persist-credentials': false } };
  const doc = { jobs: { pack: { steps: [step] } } };
  expect(compatibilityArtifactViolations(doc)).toEqual([]);
});
