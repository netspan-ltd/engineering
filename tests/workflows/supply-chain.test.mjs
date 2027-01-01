import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';
import { parse } from 'yaml';

import { workflowViolations } from './workflow-invariants.test.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const workflowsDir = join(root, '.github/workflows');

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
    for (const [jobName, job] of Object.entries(doc.jobs ?? {})) {
      for (const step of job.steps ?? []) {
        if (typeof step.uses !== 'string') continue;
        const location = `${file}: ${jobName}: ${step.uses}`;
        if (/^actions\/upload-artifact(?:@|\/)/.test(step.uses)) {
          const retentionDays = step.with?.['retention-days'];
          expect(Number.isFinite(retentionDays), location).toBe(true);
          expect(retentionDays, location).toBeLessThanOrEqual(7);
          expect(retentionDays, location).toBeGreaterThanOrEqual(1);
        }
        if (/^actions\/checkout(?:@|\/)/.test(step.uses)) {
          expect(step.with?.['persist-credentials'], location).toBe(false);
        }
      }
    }
  }
});
