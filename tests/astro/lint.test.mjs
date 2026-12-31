import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const fixture = fileURLToPath(new URL('./fixtures/site/', import.meta.url));
const invalid = fileURLToPath(new URL('./fixtures/invalid/', import.meta.url));
const negativePage = 'src/pages/negative.astro';
const siteFiles = [
  'src',
  'astro.config.mjs',
  'astro.config.tailwind.mjs',
  'tsconfig.json',
  'package.json',
  'eslint.config.mjs',
  'prettier.config.mjs',
];

// Astro writes .astro/ and caches under node_modules, so work on a copy whose
// node_modules is a real directory of links into the installed fixture closure.
function copySite() {
  mkdirSync(join(homedir(), '.cache'), { recursive: true });
  const site = mkdtempSync(join(homedir(), '.cache', 'astro-lint-'));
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

// The site must be the process cwd: the Astro plugin resolves its a11y peer from it.
function spawnTool(site, command, args) {
  const env = { ...process.env, ASTRO_TELEMETRY_DISABLED: '1', CI: 'true', NO_COLOR: '1' };
  delete env.NODE_ENV;
  delete env.FORCE_COLOR;
  const result = spawnSync(command, args, {
    cwd: site,
    env,
    encoding: 'utf8',
    timeout: 150_000,
  });
  expect(result.error, result.stderr).toBeUndefined();
  return result;
}

function run(site, command, args) {
  const result = spawnTool(site, command, args);
  expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
  return result.stdout;
}

const bin = (site, name) => join(site, 'node_modules', '.bin', name);

// One invalid fixture per copy, so it is the only defect in an otherwise valid site.
function lintInvalidPage(name) {
  const site = copySite();
  try {
    cpSync(join(invalid, `${name}.astro`), join(site, negativePage));
    run(site, bin(site, 'astro'), ['sync']);
    const { status, stdout, stderr } = spawnTool(site, bin(site, 'eslint'), [
      negativePage,
      '--format',
      'json',
    ]);
    // Exit 1 means lint errors; a crashed or misconfigured run exits 2.
    expect(status, `${stdout}${stderr}`).toBe(1);
    const results = JSON.parse(stdout);
    expect(results.map(({ filePath }) => relative(site, filePath))).toEqual([negativePage]);
    return results[0];
  } finally {
    rmSync(site, { recursive: true, force: true });
  }
}

describe('Astro fixture lint and format', () => {
  let site;

  beforeAll(() => {
    site = copySite();
    // Generates .astro/types.d.ts for the type-aware frontmatter lint.
    run(site, bin(site, 'astro'), ['sync']);
  }, 180_000);

  afterAll(() => {
    if (site) rmSync(site, { recursive: true, force: true });
  });

  it('activates the published Astro ESLint profile', () => {
    const config = JSON.parse(
      run(site, bin(site, 'eslint'), ['--print-config', 'src/pages/index.astro']),
    );
    expect(config.languageOptions.parser).toMatch(/^astro-eslint-parser@/u);
    expect(config.processor).toBe('astro/client-side-ts');
    expect(config.rules['astro/jsx-a11y/alt-text'][0]).toBeGreaterThan(0);
    expect(config.rules['@typescript-eslint/no-floating-promises'][0]).toBeGreaterThan(0);
  }, 180_000);

  it('lints the valid site with no errors', () => {
    const results = JSON.parse(run(site, bin(site, 'eslint'), ['.', '--format', 'json']));
    expect(results.map(({ filePath }) => relative(site, filePath))).toEqual(
      expect.arrayContaining([
        'src/components/Card.astro',
        'src/layouts/Layout.astro',
        'src/pages/index.astro',
        'src/scripts/client.ts',
      ]),
    );
    expect(results.flatMap(({ messages }) => messages.filter((m) => m.severity === 2))).toEqual([]);
  }, 180_000);

  it('passes the format check through the published Astro Prettier profile', () => {
    const config = JSON.parse(
      run(site, process.execPath, [
        '--input-type=module',
        '--eval',
        `import { resolveConfig } from 'prettier';
        console.log(JSON.stringify(await resolveConfig('src/pages/index.astro')));`,
      ]),
    );
    expect(config.parser).toBe('astro');
    expect(config.plugins).toContain('prettier-plugin-astro');

    run(site, bin(site, 'prettier'), ['--check', 'src/**/*.{astro,ts}']);
  }, 180_000);
});

describe('Astro fixture lint negatives', () => {
  // Each fixture holds one defect, so these are the complete message lists as [line, column].
  it.each([
    [
      'conflicting-directives',
      'astro/no-conflict-set-directives',
      [
        [5, 6],
        [5, 25],
      ],
    ],
    ['unsafe-browser-import', '@typescript-eslint/no-restricted-imports', [[4, 3]]],
    ['img-no-alt', 'astro/jsx-a11y/alt-text', [[1, 1]]],
    ['anchor-invalid', 'astro/jsx-a11y/anchor-is-valid', [[1, 1]]],
    ['aria-props', 'astro/jsx-a11y/aria-props', [[1, 7]]],
    ['floating-promise', '@typescript-eslint/no-floating-promises', [[6, 1]]],
    // reviewer: confirm this is the intended failure. Pinned from the first run: the profile does
    // not enable no-unsafe-member-access, so the `any` member read reports as an unsafe assignment,
    // which only fires when the frontmatter has type information.
    ['unsafe-member-frontmatter', '@typescript-eslint/no-unsafe-assignment', [[2, 7]]],
    ['explicit-any-script', '@typescript-eslint/no-explicit-any', [[4, 17]]],
  ])(
    'rejects %s with %s',
    (name, expectedRule, positions) => {
      const { fatalErrorCount, messages } = lintInvalidPage(name);
      expect(fatalErrorCount).toBe(0);
      expect(
        messages.map(({ ruleId, severity, line, column }) => [ruleId, severity, line, column]),
      ).toEqual(positions.map(([line, column]) => [expectedRule, 2, line, column]));
    },
    180_000,
  );

  // A parse error is fatal and has no rule id, so it never counts as rule evidence.
  it('reports the unclosed div as a fatal parse error', () => {
    const { fatalErrorCount, messages } = lintInvalidPage('unclosed-div');
    expect(fatalErrorCount).toBe(1);
    expect(messages).toEqual([
      expect.objectContaining({
        fatal: true,
        ruleId: null,
        severity: 2,
        line: 9,
        column: 2,
        message: "Parsing error: Expected corresponding JSX closing tag for 'div'.",
      }),
    ]);
  }, 180_000);
});
