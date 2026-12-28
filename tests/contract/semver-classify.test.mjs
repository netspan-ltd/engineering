import { expect, it } from 'vitest';

import { assertNoConfigDrift, classifySemver } from '../../scripts/semver-classify.mjs';

const snapshot = (rules) => ({
  eslint: { probes: { 'src/index.js': { rules } }, scopes: {} },
  tsconfig: { base: { noImplicitReturns: true } },
  prettier: { printWidth: 100, semi: true },
});

it.each([
  ['add a disabled rule', {}, { eqeqeq: [0] }, 'minor'],
  ['tighten a warning to an error', { eqeqeq: [1] }, { eqeqeq: [2] }, 'major'],
  ['tighten a rule option', { eqeqeq: [2, 'smart'] }, { eqeqeq: [2, 'always'] }, 'major'],
  ['remove an enforcing rule', { eqeqeq: [2] }, {}, 'major'],
  ['enable a previously disabled rule', { eqeqeq: [0] }, { eqeqeq: [2] }, 'major'],
])('classifies the change to %s', (_case, before, after, level) => {
  const report = classifySemver(snapshot(before), snapshot(after));
  expect(report.level).toBe(level);
  expect(report.changes).toEqual([
    {
      path: 'eslint / probes / src/index.js / rules / eqeqeq',
      before: before.eqeqeq,
      after: after.eqeqeq,
      level,
    },
  ]);
});

it('classifies an added error diagnostic from a simulated dependency update as breaking', () => {
  const baseline = snapshot({ eqeqeq: [2] });
  const candidate = snapshot({ eqeqeq: [2], 'no-unsafe-finally': [2] });
  const report = classifySemver(baseline, candidate);

  expect(report.level).toBe('major');
  expect(report.changes).toHaveLength(1);
  expect(report.migrationNote).toContain('no-unsafe-finally');
  expect(() => assertNoConfigDrift(baseline, candidate)).toThrow(report.migrationNote);
});

it('classifies another opt-in profile as additive and reports its unreviewed drift', () => {
  const baseline = snapshot({});
  const candidate = structuredClone(baseline);
  candidate.tsconfig.extra = { noImplicitReturns: false };
  candidate.eslint.probes['opt-in/index.js'] = { rules: { eqeqeq: [2] } };
  candidate.eslint.scopes.optIn = [{ name: 'opt-in', files: ['opt-in/**/*.js'], ignores: [] }];
  const report = classifySemver(baseline, candidate);

  expect(report.level).toBe('minor');
  expect(report.changes.map(({ level }) => level)).toEqual(['minor', 'minor', 'minor']);
  expect(report).not.toHaveProperty('migrationNote');
  expect(() => assertNoConfigDrift(baseline, candidate)).toThrow('drift (minor)');
});

it('classifies changed formatter and compiler defaults as breaking, even alongside additions', () => {
  const baseline = snapshot({});
  const candidate = snapshot({ eqeqeq: [0] });
  candidate.prettier.printWidth = 120;
  candidate.tsconfig.base.noImplicitReturns = false;
  candidate.tsconfig.base.noUncheckedIndexedAccess = true;
  const report = classifySemver(baseline, candidate);

  expect(report.level).toBe('major');
  expect(report.changes).toEqual([
    {
      path: 'eslint / probes / src/index.js / rules / eqeqeq',
      before: undefined,
      after: [0],
      level: 'minor',
    },
    { path: 'prettier / printWidth', before: 100, after: 120, level: 'major' },
    { path: 'tsconfig / base / noImplicitReturns', before: true, after: false, level: 'major' },
    {
      path: 'tsconfig / base / noUncheckedIndexedAccess',
      before: undefined,
      after: true,
      level: 'major',
    },
  ]);
  expect(report.migrationNote).toContain('printWidth');
  expect(() => assertNoConfigDrift(baseline, candidate)).toThrow('prettier / printWidth');
});

it('leaves the inputs untouched and treats equivalent effective config as patch', () => {
  const baseline = snapshot({});
  const candidate = { ...baseline, prettier: { semi: true, printWidth: 100 } };
  Object.freeze(baseline.prettier);
  Object.freeze(candidate.prettier);
  expect(classifySemver(baseline, candidate)).toEqual({ level: 'patch', changes: [] });
  expect(() => assertNoConfigDrift(baseline, candidate)).not.toThrow();
});
