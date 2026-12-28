import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const config = parse(readFileSync(resolve(root, '.github/dependabot.yml'), 'utf8'));
const npm = config.updates.find((entry) => entry['package-ecosystem'] === 'npm');
const actions = config.updates.find((entry) => entry['package-ecosystem'] === 'github-actions');

// GitHub validates the complete schema after a push.
describe('Dependabot configuration', () => {
  it('configures both ecosystems and supported cooldowns', () => {
    expect(config.version).toBe(2);
    expect(npm).toBeDefined();
    expect(actions).toBeDefined();
    expect(npm.cooldown).toEqual({
      'default-days': 7,
      'semver-major-days': 14,
      'semver-minor-days': 7,
      'semver-patch-days': 3,
    });
    expect(actions.cooldown).toEqual({ 'default-days': 7 });
  });
  it('enforces the TypeScript ceiling by acceptance test, not a security-suppressing ignore (with negative controls)', () => {
    // Owner-authorised deviation (2026-12-28): the approved TS pin ceiling (< 6.1.0, the
    // typescript-eslint type-aware limit) is NOT enforced via a Dependabot `ignore` version range,
    // because that would also suppress SECURITY updates. It is enforced here, at acceptance, so an
    // unapproved upgrade cannot enter accepted history while Dependabot may still propose security
    // updates for human review.
    // 1) NO update entry may carry a `versions`-range ignore at all. A Dependabot `ignore` with a
    //    `versions` range suppresses SECURITY updates for that range, and `dependency-name` accepts
    //    wildcards, so an exact-name check on 'typescript' would miss a re-added `dependency-name:
    //    'typescript*'` or `'*'` rule that re-suppresses the ceiling. None is needed today, so reject
    //    every version-range ignore across all update entries (the exact TS pin 6.0.3 is additionally
    //    enforced by tests/toolchain/identity.test.mjs — defence in depth).
    const rangedIgnores = (update) =>
      (update.ignore ?? []).filter((entry) => (entry.versions?.length ?? 0) > 0);
    expect(config.updates.flatMap(rangedIgnores)).toEqual([]);
    // negative controls: each re-added ignore shape (exact, wildcard, catch-all) MUST be caught.
    for (const name of ['typescript', 'typescript*', '*']) {
      expect(
        rangedIgnores({ ignore: [{ 'dependency-name': name, versions: ['>=6.1.0'] }] }),
      ).not.toEqual([]);
    }
    // the typescript GROUP (batches PRs; does not gate) and first-match group order are unchanged.
    expect(Object.keys(npm.groups)).toEqual(['formatting', 'typescript', 'eslint', 'tooling']);
    expect(npm.groups.tooling.patterns).toEqual(['*']);
    // 2) acceptance control: the committed typescript version stays within the approved window
    //    [5.9.3, 6.1.0) in BOTH the root manifest declaration AND every lockfile-resolved entry.
    const parse3 = (v) =>
      String(v)
        .replace(/^[^\d]*/, '')
        .split('.')
        .slice(0, 3)
        .map((n) => parseInt(n, 10));
    const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
    const inRange = (v) => cmp(parse3(v), [5, 9, 3]) >= 0 && cmp(parse3(v), [6, 1, 0]) < 0;
    // negative controls: the comparator MUST reject out-of-range and accept in-range
    for (const bad of ['6.1.0', '7.0.0', '5.9.2', '6.2.3']) expect(inRange(bad), bad).toBe(false);
    for (const ok of ['6.0.3', '5.9.3', '6.0.99']) expect(inRange(ok), ok).toBe(true);
    const rootPkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
    const declared = (rootPkg.devDependencies ?? {}).typescript;
    expect(declared, 'root devDependencies.typescript must be declared').toBeDefined();
    expect(inRange(declared), `declared typescript=${declared} must be within [5.9.3,6.1.0)`).toBe(
      true,
    );
    const lock = readFileSync(resolve(root, 'pnpm-lock.yaml'), 'utf8');
    const resolved = [...lock.matchAll(/(?<![\w@/-])typescript@(\d+\.\d+\.\d+)/g)].map((m) => m[1]);
    expect(resolved.length, 'lockfile must resolve typescript').toBeGreaterThan(0);
    for (const version of resolved) {
      expect(inRange(version), `lockfile typescript@${version} must be within [5.9.3,6.1.0)`).toBe(
        true,
      );
    }
  });
  it('introduces nothing that gates stable or security updates (with negative controls)', () => {
    const gatesStableOrSecurity = (update) =>
      update['open-pull-requests-limit'] === 0 ||
      (update.ignore ?? []).some(
        (entry) =>
          !(entry.versions?.length > 0) ||
          entry.versions.includes('*') ||
          entry.versions.some((v) => /^>=\s*0(\.0){0,2}(-0)?$/.test(String(v).trim())),
      );
    for (const update of config.updates) {
      expect(gatesStableOrSecurity(update)).toBe(false);
    }
    // Negative controls: the guard MUST catch each of these.
    expect(gatesStableOrSecurity({ 'open-pull-requests-limit': 0 })).toBe(true);
    expect(
      gatesStableOrSecurity({ ignore: [{ 'dependency-name': '*', versions: ['>=0.0.0'] }] }),
    ).toBe(true);
    expect(gatesStableOrSecurity({ ignore: [{ 'dependency-name': '*', versions: ['*'] }] })).toBe(
      true,
    );
    expect(gatesStableOrSecurity({ ignore: [{ 'dependency-name': 'x', versions: [] }] })).toBe(
      true,
    );
  });
  it('keeps prerelease declarations out of accepted history (enforceable guarantee, with negative controls)', () => {
    // GitHub has no dependabot.yml key that excludes only prereleases while allowing stable
    // updates; Dependabot omits prereleases by default for stable current versions. The
    // ENFORCEABLE guarantee (not a documentation marker) is that no dependency declaration —
    // including overrides/resolutions/catalog entries that enter the lockfile — opts into a
    // prerelease version or channel.
    const declaresPrerelease = (spec) => {
      const s = String(spec);
      if (/\d+\.\d+\.\d+-[0-9a-z]/i.test(s)) return true;
      const tag = s.includes('@') ? s.slice(s.lastIndexOf('@') + 1) : s;
      return /^(next|beta|canary|alpha|rc|experimental|nightly|dev|edge|insiders)$/i.test(tag);
    };
    // Negative controls: the detector MUST flag prereleases and MUST NOT flag stable/ref specs.
    for (const bad of ['1.0.0-beta.1', 'npm:z@next', '^2.0.0-rc.0', 'next', '3.0.0-alpha.0']) {
      expect(declaresPrerelease(bad), bad).toBe(true);
    }
    for (const ok of ['6.0.3', '^1.2.3', 'workspace:*', 'catalog:', '~4.5.6', '>=1.2.0 <2.0.0']) {
      expect(declaresPrerelease(ok), ok).toBe(false);
    }
    const scan = (obj, where) => {
      for (const [name, spec] of Object.entries(obj ?? {})) {
        if (spec && typeof spec === 'object') {
          scan(spec, `${where} ${name}`);
          continue;
        }
        expect(declaresPrerelease(spec), `${where} ${name}=${spec}`).toBe(false);
      }
    };
    const pkgFiles = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' })
      .trim()
      .split('\n')
      .filter((f) => f === 'package.json' || f.endsWith('/package.json'));
    expect(pkgFiles.length).toBeGreaterThan(0);
    for (const file of pkgFiles) {
      const pkg = JSON.parse(readFileSync(resolve(root, file), 'utf8'));
      for (const field of [
        'dependencies',
        'devDependencies',
        'optionalDependencies',
        'peerDependencies',
        'overrides',
        'resolutions',
      ]) {
        scan(pkg[field], `${file} ${field}`);
      }
      scan(pkg.pnpm?.overrides, `${file} pnpm.overrides`);
    }
    const ws = parse(readFileSync(resolve(root, 'pnpm-workspace.yaml'), 'utf8')) ?? {};
    scan(ws.overrides, 'pnpm-workspace overrides');
    scan(ws.catalog, 'pnpm-workspace catalog');
    for (const [cat, entries] of Object.entries(ws.catalogs ?? {})) {
      scan(entries, `pnpm-workspace catalogs.${cat}`);
    }
  });
});
