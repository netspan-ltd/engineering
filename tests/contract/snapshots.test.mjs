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
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import base from '@netspan/eslint-config';
import prettier from '@netspan/prettier-config';
import ts from 'typescript';
import { beforeAll, expect, it } from 'vitest';

import {
  readCompilerOptions,
  readEffectiveConfig,
  serializeSnapshot,
} from '../../scripts/effective-config.mjs';
import { assertNoConfigDrift, classifySemver } from '../../scripts/semver-classify.mjs';

const snapshotFiles = Object.fromEntries(
  ['eslint', 'prettier', 'tsconfig'].map((tool) => [
    tool,
    new URL(`./baseline/${tool}-effective.snapshot.json`, import.meta.url),
  ]),
);
const readBaseline = () =>
  Object.fromEntries(
    Object.entries(snapshotFiles).map(([tool, file]) => [
      tool,
      JSON.parse(readFileSync(file, 'utf8')).snapshot,
    ]),
  );
const astroDiagnosticsFile = new URL('./baseline/astro-diagnostics.snapshot.json', import.meta.url);
const astroSource = 'astro/source.astro';
const astroAltText = 'astro/jsx-a11y/alt-text';

let live;
beforeAll(async () => {
  live = await readEffectiveConfig();
});

it('matches the ordered, committed initial baseline', () => {
  const baseline = readBaseline();
  assertNoConfigDrift(baseline, live);
  for (const file of Object.values(snapshotFiles)) {
    const raw = readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    expect(parsed.$comment).toContain('Initial E03');
    expect(raw).toBe(serializeSnapshot(parsed));
  }
});

function readAstroDiagnostics() {
  const fixture = fileURLToPath(new URL('../astro/fixtures/site/', import.meta.url));
  const invalid = fileURLToPath(new URL('../astro/fixtures/invalid/', import.meta.url));
  const negativePage = 'src/pages/negative.astro';
  const env = { ...process.env, ASTRO_TELEMETRY_DISABLED: '1', CI: 'true', NO_COLOR: '1' };
  delete env.NODE_ENV;
  delete env.FORCE_COLOR;

  // Match the lint-negative harness so peer resolution and Astro's generated types use the fixture.
  const cache = join(homedir(), '.cache');
  mkdirSync(cache, { recursive: true });
  const site = mkdtempSync(join(cache, 'astro-diagnostics-'));
  function spawnTool(name, args) {
    const result = spawnSync(join(site, 'node_modules', '.bin', name), args, {
      cwd: site,
      env,
      encoding: 'utf8',
      timeout: 150_000,
    });
    expect(result.error, result.stderr).toBeUndefined();
    return result;
  }

  try {
    for (const name of [
      'src',
      'astro.config.mjs',
      'tsconfig.json',
      'package.json',
      'eslint.config.mjs',
    ]) {
      cpSync(join(fixture, name), join(site, name), { recursive: true });
    }
    const modules = join(fixture, 'node_modules');
    mkdirSync(join(site, 'node_modules'));
    for (const name of readdirSync(modules)) {
      if (name.startsWith('.') && name !== '.bin') continue;
      symlinkSync(join(modules, name), join(site, 'node_modules', name), 'dir');
    }

    const sync = spawnTool('astro', ['sync']);
    expect(sync.status, `${sync.stdout}${sync.stderr}`).toBe(0);
    const files = readdirSync(invalid).filter((file) => file.endsWith('.astro'));
    return Object.fromEntries(
      files.map((file) => {
        cpSync(join(invalid, file), join(site, negativePage));
        const { status, stdout, stderr } = spawnTool('eslint', [negativePage, '--format', 'json']);
        expect([0, 1], `${file}\n${stdout}${stderr}`).toContain(status);
        const results = JSON.parse(stdout);
        expect(results.map(({ filePath }) => relative(site, filePath))).toEqual([negativePage]);
        const { fatalErrorCount, messages } = results[0];
        expect(fatalErrorCount, file).toBe(file === 'unclosed-div.astro' ? 1 : 0);
        const ruleIds = messages.map(({ ruleId }) => ruleId).filter((ruleId) => ruleId !== null);
        return [file, [...new Set(ruleIds)].sort()];
      }),
    );
  } finally {
    rmSync(site, { recursive: true, force: true });
  }
}

it('matches the committed Astro lint diagnostics baseline', () => {
  const { snapshot } = JSON.parse(readFileSync(astroDiagnosticsFile, 'utf8'));
  const diagnostics = readAstroDiagnostics();
  expect(Object.values(diagnostics).flat().length).toBeGreaterThan(0);
  expect(diagnostics).toEqual(snapshot);
}, 180_000);

it.each([
  [
    'compiler option',
    (candidate) => {
      candidate.tsconfig.node.compilerOptions.strict =
        !candidate.tsconfig.node.compilerOptions.strict;
    },
    'node / compilerOptions / strict',
  ],
  [
    'lint rule',
    (candidate) => {
      candidate.eslint.probes['base/source.js'].rules.eqeqeq = [0];
    },
    'base/source.js / rules / eqeqeq',
  ],
  [
    'formatter default',
    (candidate) => {
      candidate.prettier.resolved.printWidth += 1;
    },
    'prettier / resolved / printWidth',
  ],
  [
    'shipped Astro accessibility rule severity',
    (candidate) => {
      candidate.eslint.probes[astroSource].rules[astroAltText] = [0];
    },
    `${astroSource} / rules / ${astroAltText}`,
  ],
  [
    'newly enabled Astro diagnostic',
    (candidate) => {
      candidate.eslint.probes[astroSource].rules['no-alert'] = [2];
    },
    `${astroSource} / rules / no-alert`,
  ],
  [
    'shipped Astro accessibility rule option',
    (candidate) => {
      const rules = candidate.eslint.probes[astroSource].rules;
      const [severity, options = {}] = rules[astroAltText];
      rules[astroAltText] = [severity, { ...options, img: [...(options.img ?? []), 'AstroImage'] }];
    },
    `${astroSource} / rules / ${astroAltText}`,
  ],
  [
    'shipped Astro accessibility preset',
    (candidate) => {
      const rules = candidate.eslint.probes[astroSource].rules;
      for (const id of Object.keys(rules)) {
        if (id.startsWith('astro/jsx-a11y/')) delete rules[id];
      }
    },
    `${astroSource} / rules / ${astroAltText}`,
  ],
  [
    'shipped Astro compiler option',
    (candidate) => {
      candidate.tsconfig.astro.compilerOptions.jsxImportSource = 'react';
    },
    'astro / compilerOptions / jsxImportSource',
  ],
])('rejects an in-memory change to a %s and preserves the baseline', (_name, mutate, path) => {
  const baseline = readBaseline();
  const candidate = structuredClone(live);
  mutate(candidate);
  const files = [...Object.values(snapshotFiles), astroDiagnosticsFile];
  const before = files.map((file) => readFileSync(file, 'utf8'));

  const report = classifySemver(baseline, candidate);
  expect(report.level).toBe('major');
  expect(report.migrationNote).toContain(path);
  expect(() => assertNoConfigDrift(baseline, candidate)).toThrow(path);
  expect(files.map((file) => readFileSync(file, 'utf8'))).toEqual(before);
});

it('classifies the new opt-in Astro Prettier export as minor', () => {
  const baseline = structuredClone(live);
  delete baseline.prettier.astro;
  const report = classifySemver(baseline, live);

  expect(report.level).toBe('minor');
  expect(report.changes).toEqual([
    { path: 'prettier / astro', before: undefined, after: live.prettier.astro, level: 'minor' },
  ]);
});

it('detects Prettier overrides and changes to their selectors and options', async () => {
  const capture = (override) =>
    readEffectiveConfig({ prettierExport: { ...prettier, overrides: [override] } });
  const typescript = await capture({ files: '*.ts', options: { semi: false } });
  expect(() => assertNoConfigDrift(readBaseline(), typescript)).toThrow(
    /drift \(major\)[\s\S]*prettier \/ shipped \/ overrides/,
  );
  for (const override of [
    { files: '*.md', options: { semi: false } },
    { files: '*.ts', options: { semi: true } },
  ]) {
    const candidate = await capture(override);
    expect(() => assertNoConfigDrift(typescript, candidate)).toThrow(
      'prettier / shipped / overrides',
    );
  }
});

it('detects an added Prettier export option outside the resolved script probe', async () => {
  const candidate = await readEffectiveConfig({
    prettierExport: { ...prettier, proseWrap: 'always' },
  });
  expect(candidate.prettier.resolved).toEqual(live.prettier.resolved);
  expect(() => assertNoConfigDrift(readBaseline(), candidate)).toThrow(
    'prettier / shipped / proseWrap',
  );
});

it('detects a newly scoped ESLint block outside the representative paths', async () => {
  const block = {
    name: 'late-scoped-block',
    files: ['generated-inputs/**/*.js'],
  };
  const candidate = await readEffectiveConfig({ eslintProfiles: { base: [...base, block] } });
  expect(candidate.eslint.probes).toEqual(live.eslint.probes);
  expect(() => assertNoConfigDrift(readBaseline(), candidate)).toThrow('eslint / scopes / base');
});

it.each([
  ['settings', { testPlugin: { mode: 'strict' } }],
  ['languageOptions', { globals: { injectedGlobal: 'readonly' }, ecmaVersion: 2020 }],
])('detects %s changes in an ESLint block outside the probes', async (field, value) => {
  const block = { name: 'late-scoped-block', files: ['generated-inputs/**/*.js'] };
  const capture = (scoped) => readEffectiveConfig({ eslintProfiles: { base: [...base, scoped] } });
  const before = await capture(block);
  const candidate = await capture({ ...block, [field]: value });
  expect(candidate.eslint.probes).toEqual(before.eslint.probes);
  expect(candidate.eslint.scopes.base.at(-1)[field]).toEqual(value);
  expect(() => assertNoConfigDrift(before, candidate)).toThrow('eslint / scopes / base');
});

it.each([
  ['exclude', ['generated/**']],
  ['include', ['src/**/*.ts']],
  ['files', ['src/start.ts']],
  ['references', [{ path: './shared' }]],
])(
  'detects a shipped tsconfig %s declaration even with a fixed compiler probe',
  async (field, value) => {
    const candidate = await readEffectiveConfig({
      readConfigFile(path, readFile) {
        const result = ts.readConfigFile(path, readFile);
        if (basename(path) === 'base.json' && !result.error) result.config[field] = value;
        return result;
      },
    });
    expect(candidate.tsconfig.base.compilerOptions).toEqual(live.tsconfig.base.compilerOptions);
    expect(() => assertNoConfigDrift(readBaseline(), candidate)).toThrow(
      `tsconfig / base / declarations / ${field}`,
    );
  },
);

it('sorts nested keys while preserving rule option and selector order', () => {
  const rule = [2, { z: null, a: ['second', 'first'] }];
  expect(serializeSnapshot({ z: 1, a: rule })).toBe(
    JSON.stringify({ a: [2, { a: ['second', 'first'], z: null }], z: 1 }, null, 2) + '\n',
  );
});

it('resolves rules and language settings in the shipped overlay scopes', () => {
  const { probes } = live.eslint;
  expect(probes['base/source.js'].rules['simple-import-sort/imports'][0]).toBe(2);
  expect(probes['typescript/source.tsx'].rules['@typescript-eslint/no-floating-promises'][0]).toBe(
    2,
  );
  expect(probes['typescript/source.cts'].languageOptions.sourceType).toBe('commonjs');
  expect(probes['node/eslint.config.mjs'].languageOptions.globals).toHaveProperty('process');
  expect(probes['node/source.cts'].languageOptions.globals).toHaveProperty('__dirname');
  expect(probes['browser/source.tsx'].languageOptions.globals).toHaveProperty('window');
  expect(probes['browser/vite.config.mjs'].languageOptions.globals).not.toHaveProperty('window');
  expect(probes['testing/source.spec.ts'].rules['no-restricted-syntax'][0]).toBe(2);
  expect(probes['restricted/source.js'].rules['no-restricted-imports'][0]).toBe(2);
  expect(probes['restricted/source.ts'].rules['@typescript-eslint/no-restricted-imports'][0]).toBe(
    2,
  );
  expect(probes['unrestricted/source.ts'].rules).not.toHaveProperty('no-restricted-imports');
});

it('uses the real TypeScript extends chain and normalizes paths under the checkout', () => {
  expect(live.tsconfig.root.compilerOptions).toMatchObject({
    noEmit: true,
    strict: true,
    types: ['node'],
  });
  expect(live.tsconfig.browser.compilerOptions.lib).toContain('lib.dom.d.ts');
  expect(live.tsconfig.node.compilerOptions.lib).not.toContain('lib.dom.d.ts');
  const options = readCompilerOptions({
    extends: '@netspan/tsconfig/base.json',
    compilerOptions: { outDir: './dist' },
    files: ['types/placeholder.ts'],
  });
  expect(options.outDir).toBe('dist');
  expect(options).not.toHaveProperty('configFilePath');
});

it('fails when an extends target is missing instead of snapshotting fallback options', () => {
  expect(() =>
    readCompilerOptions({ extends: './missing-config.json', files: ['types/placeholder.ts'] }),
  ).toThrow('missing-config.json');
});

it('fails when a shipped tsconfig declaration cannot be read', async () => {
  const candidate = readEffectiveConfig({
    readConfigFile: (path) => ts.readConfigFile(path, () => undefined),
  });
  await expect(candidate).rejects.toThrow(/Cannot read file.*base\.json/);
});
