import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import eslintConfigPrettier from 'eslint-config-prettier/flat';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const fixture = fileURLToPath(new URL('./fixtures/site/', import.meta.url));
const unformatted = readFileSync(new URL('./fixtures/format/unformatted.astro', import.meta.url));
const siteFiles = [
  'src',
  'astro.config.mjs',
  'astro.config.tailwind.mjs',
  'tsconfig.json',
  'package.json',
  'eslint.config.mjs',
  'prettier.config.mjs',
];
const page = 'src/pages/format.astro';

const require = createRequire(import.meta.url);
const conflictManifest = require.resolve('eslint-config-prettier/package.json');
const conflictCli = join(dirname(conflictManifest), require(conflictManifest).bin);

// Mode B is the opt-in composition: the shipped Astro profile with the Tailwind plugin last.
const tailwindArgs = ['--config', 'prettier.tailwind.config.mjs'];
const tailwindConfig = `import base from '@netspan/prettier-config/astro';

export default {
  ...base,
  plugins: [...base.plugins, 'prettier-plugin-tailwindcss'],
  tailwindStylesheet: './src/styles/global.css',
};
`;

// Same layout as the lint suite: real config files over links into the installed fixture closure.
function copySite() {
  mkdirSync(join(homedir(), '.cache'), { recursive: true });
  const site = mkdtempSync(join(homedir(), '.cache', 'astro-format-'));
  for (const name of siteFiles) {
    cpSync(join(fixture, name), join(site, name), { recursive: true });
  }
  const modules = join(fixture, 'node_modules');
  mkdirSync(join(site, 'node_modules'));
  for (const name of readdirSync(modules)) {
    if (name.startsWith('.') && name !== '.bin') continue;
    symlinkSync(join(modules, name), join(site, 'node_modules', name), 'dir');
  }
  writeFileSync(join(site, 'prettier.tailwind.config.mjs'), tailwindConfig);
  return site;
}

// The site must be the process cwd: the Astro plugin resolves its a11y peer from it.
function run(site, command, args) {
  const env = {
    ...process.env,
    ASTRO_TELEMETRY_DISABLED: '1',
    CI: 'true',
    NO_COLOR: '1',
    ESLINT_USE_FLAT_CONFIG: 'true',
  };
  delete env.NODE_ENV;
  delete env.FORCE_COLOR;
  const result = spawnSync(command, args, {
    cwd: site,
    env,
    encoding: 'utf8',
    timeout: 150_000,
  });
  expect(result.error, result.stderr).toBeUndefined();
  expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
  return result.stdout;
}

const bin = (site, name) => join(site, 'node_modules', '.bin', name);

function classStrings(source) {
  return [...source.matchAll(/class="([^"]*)"|class:list=\{\[\s*(["'])(.*?)\2/gu)].map(
    ([, attribute, , listEntry]) => attribute ?? listEntry,
  );
}

const originalClasses = [
  'p-4 text-cyan-600 flex',
  'underline sm:p-8 m-0',
  'text-cyan-600 p-2 flex',
];

// The same unsorted strings as the .astro fixture's first two, as plain HTML.
const unsortedHtml = `<div class="p-4 text-cyan-600 flex">
  <p class="underline sm:p-8 m-0">Synthetic</p>
</div>
`;
const sortedHtml = `<div class="flex p-4 text-cyan-600">
  <p class="m-0 underline sm:p-8">Synthetic</p>
</div>
`;

describe('Astro lint fix and format', () => {
  let site;

  beforeAll(() => {
    site = copySite();
    run(site, bin(site, 'astro'), ['sync']);
  }, 180_000);

  afterAll(() => {
    if (site) rmSync(site, { recursive: true, force: true });
  });

  // Two ESLint-fix then Prettier passes over the misformatted fixture. Class order must survive.
  function expectIdempotentFixAndFormat(prettierArgs) {
    const file = join(site, page);
    writeFileSync(file, unformatted);
    const fixAndFormat = () => {
      run(site, bin(site, 'eslint'), ['--fix', page]);
      run(site, bin(site, 'prettier'), [...prettierArgs, '--write', page]);
      return readFileSync(file);
    };

    const first = fixAndFormat();
    const second = fixAndFormat();
    expect(second.equals(first), second.toString('utf8')).toBe(true);

    const output = first.toString('utf8');
    expect(first.equals(unformatted)).toBe(false);
    // Proves ESLint fixed something that Prettier does not touch.
    expect(output.indexOf('import Card ')).toBeGreaterThan(-1);
    expect(output.indexOf('import Card ')).toBeLessThan(output.indexOf('import Layout '));
    expect(classStrings(unformatted.toString('utf8'))).toEqual(originalClasses);
    expect(classStrings(output)).toEqual(originalClasses);

    run(site, bin(site, 'prettier'), [...prettierArgs, '--check', page]);
    run(site, bin(site, 'eslint'), [page, '--max-warnings', '0']);
  }

  function formatHtml(prettierArgs) {
    writeFileSync(join(site, 'control.html'), unsortedHtml);
    return run(site, bin(site, 'prettier'), [...prettierArgs, 'control.html']);
  }

  it('mode A (shipped Astro profile) is byte-identical on the second pass', () => {
    expectIdempotentFixAndFormat([]);
  }, 180_000);

  // Mode B, the owner-approved narrowed ENG-09 claim.
  // Tested versions: prettier 3.10.3, prettier-plugin-astro 1.1.2, prettier-plugin-tailwindcss 0.8.1.
  // Observed limitation: with these versions, class sorting inside .astro files is NOT supported.
  // The Tailwind plugin walks the pre-1.0 prettier-plugin-astro AST, so it leaves class and
  // class:list unsorted without an error. Sorting is demonstrated on HTML only. Native .astro
  // sorting is deferred until an upstream-supported combination of these plugins exists.
  describe('mode B (Tailwind plugin last)', () => {
    it('loads both plugins at the tested versions, with the Tailwind plugin last', () => {
      const { plugins, parsers } = JSON.parse(
        run(site, process.execPath, [
          '--input-type=module',
          '--eval',
          `import { resolveConfig } from 'prettier';
          const { plugins } = await resolveConfig('${page}', { config: '${tailwindArgs[1]}' });
          const parsers = await Promise.all(
            plugins.map(async (name) => Object.keys((await import(name)).parsers)),
          );
          console.log(JSON.stringify({ plugins, parsers }));`,
        ]),
      );
      expect(plugins).toEqual(['prettier-plugin-astro', 'prettier-plugin-tailwindcss']);
      expect(parsers[0]).toContain('astro');
      expect(parsers[1]).toEqual(expect.arrayContaining(['astro', 'html']));

      const version = (name) =>
        JSON.parse(readFileSync(join(site, 'node_modules', name, 'package.json'), 'utf8')).version;
      expect(['prettier', ...plugins].map(version)).toEqual(['3.10.3', '1.1.2', '0.8.1']);
    }, 180_000);

    // The unchanged .astro class order is the recorded limitation, not a desired behaviour.
    it('is byte-identical on the second pass and does not reorder .astro classes', () => {
      expectIdempotentFixAndFormat(tailwindArgs);
    }, 180_000);

    it('sorts the classes of the HTML control', () => {
      expect(formatHtml(tailwindArgs)).toBe(sortedHtml);
    }, 180_000);

    // Same snippet under the shipped profile, which differs only by not loading the plugin.
    it('leaves the HTML control unsorted without the Tailwind plugin', () => {
      expect(formatHtml([])).toBe(unsortedHtml);
    }, 180_000);
  });

  it.each([
    [
      'src/pages/x.astro',
      {
        languageOptions: { parser: expect.stringMatching(/^astro-eslint-parser@/u) },
        rules: { '@typescript-eslint/no-floating-promises': expect.arrayContaining([2]) },
      },
    ],
    [
      'src/pages/x.astro/1_1.ts',
      { rules: { '@typescript-eslint/no-restricted-imports': expect.arrayContaining([2]) } },
    ],
  ])(
    'enables no Prettier-conflicting rules for %s',
    (file, applied) => {
      const config = JSON.parse(run(site, bin(site, 'eslint'), ['--print-config', file]));
      expect(config).toMatchObject(applied);

      // Check keys because Prettier marks regular rules with "off" and special rules with 0.
      const overlaps = Object.entries(config.rules)
        .filter(
          ([ruleId, [severity]]) =>
            severity !== 0 && Object.hasOwn(eslintConfigPrettier.rules, ruleId),
        )
        .map(([ruleId]) => ruleId);
      expect(overlaps).toEqual([]);

      run(site, process.execPath, [conflictCli, file]);
    },
    180_000,
  );
});
