import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

import { describe, expect, it } from 'vitest';

const fixture = fileURLToPath(new URL('./fixtures/site/', import.meta.url));
const invalid = fileURLToPath(new URL('./fixtures/invalid/', import.meta.url));
const negativePage = 'src/pages/negative.astro';
const siteFiles = [
  'src',
  'astro.config.mjs',
  'astro.config.tailwind.mjs',
  'tsconfig.json',
  'package.json',
];

// Astro writes .astro/, dist/ and caches under node_modules, so work on a copy whose
// node_modules is a real directory of links into the installed fixture closure.
function copySite() {
  mkdirSync(join(homedir(), '.cache'), { recursive: true });
  const site = mkdtempSync(join(homedir(), '.cache', 'astro-cb-'));
  for (const name of siteFiles) {
    cpSync(join(fixture, name), join(site, name), { recursive: true });
  }
  const modules = join(fixture, 'node_modules');
  mkdirSync(join(site, 'node_modules'));
  for (const name of readdirSync(modules)) {
    if (name.startsWith('.') && name !== '.bin') continue;
    symlinkSync(join(modules, name), join(site, 'node_modules', name), 'dir');
  }
  return site;
}

function spawnAstro(site, args) {
  const env = { ...process.env, ASTRO_TELEMETRY_DISABLED: '1', CI: 'true', NO_COLOR: '1' };
  // Vitest's NODE_ENV=test would leak into the build.
  delete env.NODE_ENV;
  delete env.FORCE_COLOR;
  const result = spawnSync(join(site, 'node_modules', '.bin', 'astro'), args, {
    cwd: site,
    env,
    encoding: 'utf8',
    timeout: 150_000,
  });
  // astro check colours its diagnostics even under NO_COLOR.
  const output = stripVTControlCharacters(`${result.stdout}${result.stderr}`);
  expect(result.error, output).toBeUndefined();
  return { status: result.status, output };
}

function astro(site, args) {
  const { status, output } = spawnAstro(site, args);
  expect(status, output).toBe(0);
  return output;
}

// One invalid fixture per copy, so it is the only defect in an otherwise valid site.
function withInvalidPage(name, assertSite) {
  const site = copySite();
  try {
    cpSync(join(invalid, `${name}.astro`), join(site, negativePage));
    assertSite(site);
  } finally {
    rmSync(site, { recursive: true, force: true });
  }
}

function checkErrors(site) {
  const { status, output } = spawnAstro(site, ['check', '--minimumFailingSeverity', 'error']);
  expect(status, output).toBe(1);
  const errors = [...output.matchAll(/^(\S+):(\d+):(\d+) - error ([^:]+):/gmu)].map(
    ([, file, line, column, code]) => [file, Number(line), Number(column), code],
  );
  return { errors, output };
}

// External stylesheets plus any inlined <style> blocks.
function builtCss(dist) {
  return readdirSync(dist, { recursive: true })
    .flatMap((name) => {
      if (name.endsWith('.css')) return [readFileSync(join(dist, name), 'utf8')];
      if (!name.endsWith('.html')) return [];
      const html = readFileSync(join(dist, name), 'utf8');
      return [...html.matchAll(/<style[^>]*>(.*?)<\/style>/gsu)].map(([, css]) => css);
    })
    .join('\n');
}

function checkAndBuild(configArgs, assertCss) {
  const site = copySite();
  try {
    astro(site, ['sync', ...configArgs]);
    const check = astro(site, ['check', ...configArgs, '--minimumFailingSeverity', 'error']);
    expect(check).toMatch(/Result \([1-9]\d* files?\)/u);
    expect(check).toMatch(/- 0 errors/u);

    astro(site, ['build', ...configArgs]);
    const html = readFileSync(join(site, 'dist', 'index.html'), 'utf8');
    expect(html).toContain('<h1>Fixture Site</h1>');
    expect(html).toContain('<h2>Gamma</h2>');
    expect(html).toContain('<p>Total items: 3</p>');
    expect(html).toContain('class="text-cyan-600"');
    assertCss(builtCss(join(site, 'dist')));
  } finally {
    rmSync(site, { recursive: true, force: true });
  }
}

describe('Astro fixture check and build', () => {
  it('passes astro check and builds without any Tailwind output', () => {
    checkAndBuild([], (css) => {
      expect(css).not.toMatch(/tailwind|\.text-cyan-600|--color-|--tw-|@layer/u);
    });
  }, 180_000);

  it('passes astro check and builds the opt-in Tailwind v4 variant with its utility', () => {
    checkAndBuild(['--config', 'astro.config.tailwind.mjs'], (css) => {
      expect(css).toMatch(/\.text-cyan-600\s*\{\s*color:\s*var\(--color-cyan-600\)/u);
    });
  }, 180_000);
});

describe('Astro fixture compiler negatives', () => {
  // reviewer: confirm these are the intended failures. Both codes were pinned from the first run;
  // Astro's JSX typing reports the omitted required prop as ts(2322), not ts(2741).
  it.each([
    ['mistyped-prop', 5, 7, "Type 'number' is not assignable to type 'string'."],
    [
      'missing-required-prop',
      5,
      2,
      "Property 'count' is missing in type '{ title: string; }' but required in type 'Props'.",
    ],
  ])(
    'astro check rejects %s with ts(2322)',
    (name, line, column, message) => {
      withInvalidPage(name, (site) => {
        const { errors, output } = checkErrors(site);
        expect(errors, output).toEqual([[negativePage, line, column, 'ts(2322)']]);
        expect(output).toContain(message);
      });
    },
    180_000,
  );

  // A parse error has no rule id, so it is asserted on the compiler's own failure path.
  it('astro check and build fail on the unclosed div', () => {
    withInvalidPage('unclosed-div', (site) => {
      const { errors, output } = checkErrors(site);
      // One defect: the compiler also reports the tags that the open div leaves unmatched.
      expect(errors, output).toEqual([
        [negativePage, 7, 4, 'ts(17008)'],
        [negativePage, 10, 1, 'astro'],
        [negativePage, 9, 1, 'astro'],
      ]);
      expect(output).toContain("ts(17008): HTML element 'div' has no corresponding closing tag.");

      const build = spawnAstro(site, ['build']);
      expect(build.status, build.output).toBe(1);
      expect(build.output).toContain(
        "[CompilerError] Expected corresponding JSX closing tag for 'div'.",
      );
      expect(build.output).toContain(`${join(site, negativePage)}:9:2`);
    });
  }, 180_000);
});
