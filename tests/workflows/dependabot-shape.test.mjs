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
    expect(npm.cooldown).toEqual({ 'default-days': 7, 'semver-major-days': 14, 'semver-minor-days': 7, 'semver-patch-days': 3 });
    expect(actions.cooldown).toEqual({ 'default-days': 7 });
  });
  it('keeps the TypeScript ceiling and first-match group order', () => {
    expect(npm.ignore).toContainEqual({ 'dependency-name': 'typescript', versions: ['>=6.1.0'] });
    expect(Object.keys(npm.groups)).toEqual(['formatting', 'typescript', 'eslint', 'tooling']);
    expect(npm.groups.tooling.patterns).toEqual(['*']);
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
    expect(gatesStableOrSecurity({ ignore: [{ 'dependency-name': '*', versions: ['>=0.0.0'] }] })).toBe(true);
    expect(gatesStableOrSecurity({ ignore: [{ 'dependency-name': '*', versions: ['*'] }] })).toBe(true);
    expect(gatesStableOrSecurity({ ignore: [{ 'dependency-name': 'x', versions: [] }] })).toBe(true);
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
      for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides', 'resolutions']) {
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
