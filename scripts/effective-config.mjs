import { isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import base, { restrictImports } from '@netspan/eslint-config';
import astro from '@netspan/eslint-config/astro';
import browser from '@netspan/eslint-config/browser';
import node from '@netspan/eslint-config/node';
import testing from '@netspan/eslint-config/testing';
import typescript from '@netspan/eslint-config/typescript';
import prettier from '@netspan/prettier-config';
import prettierAstro from '@netspan/prettier-config/astro';
import { ESLint } from 'eslint';
import { resolveConfig } from 'prettier';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const tsconfigPath = join(root, 'tsconfig.json');
const architecture = restrictImports({
  files: ['restricted/**/*.{js,ts}'],
  paths: ['node:fs'],
});

const profiles = {
  base,
  typescript,
  node,
  browser,
  astro,
  testing,
  architecture,
};

// Apply each overlay as a consumer would, including its distinct file scopes.
// ESLint resolves these paths without requiring files on disk.
const probes = [
  ['base/source.js', 'base'],
  ['base/source.mjs', 'base'],
  ['base/source.cjs', 'base'],
  ['typescript/source.ts', 'typescript'],
  ['typescript/source.tsx', 'typescript'],
  ['typescript/source.mts', 'typescript'],
  ['typescript/source.cts', 'typescript'],
  ['node/eslint.config.mjs', 'base', 'node'],
  ['node/source.cjs', 'base', 'node'],
  ['node/source.cts', 'typescript', 'node'],
  ['browser/source.js', 'base', 'browser'],
  ['browser/source.tsx', 'typescript', 'browser'],
  ['browser/vite.config.mjs', 'base', 'browser'],
  ['astro/source.astro', 'astro'],
  ['astro/source.astro/1_1.ts', 'astro'],
  ['testing/source.test.mjs', 'base', 'testing'],
  ['testing/source.spec.js', 'base', 'testing'],
  ['testing/source.test.ts', 'typescript', 'testing'],
  ['testing/source.spec.ts', 'typescript', 'testing'],
  ['restricted/source.js', 'base', 'architecture'],
  ['restricted/source.ts', 'typescript', 'architecture'],
  ['unrestricted/source.ts', 'typescript', 'architecture'],
];

export function serializeSnapshot(value) {
  const json = JSON.stringify(
    value,
    (_key, item) => {
      if (item === null || typeof item !== 'object' || Array.isArray(item)) return item;
      return Object.fromEntries(
        Object.keys(item)
          .sort()
          .map((key) => [key, item[key]]),
      );
    },
    2,
  );
  return `${json}\n`;
}

function snapshotLanguageOptions({ parser, ...options }) {
  const nestedParser = options.parserOptions?.parser;
  if (nestedParser && typeof nestedParser === 'object') {
    options.parserOptions = {
      ...options.parserOptions,
      parser: nestedParser.meta?.name ?? nestedParser.name,
    };
  }
  return parser ? { ...options, parser: parser.meta?.name ?? parser.name } : options;
}

function snapshotProcessor(processor) {
  if (processor === undefined) return {};
  if (typeof processor === 'string') return { processor };
  return { processor: processor.meta?.name ?? processor.name };
}

async function readESLintProfiles(eslintProfiles) {
  const effective = await Promise.all(
    probes.map(async ([file, ...profileNames]) => {
      const overrideConfig = profileNames.flatMap((name) => eslintProfiles[name]);
      const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig });
      const config = await eslint.calculateConfigForFile(file);
      if (!config) throw new Error(`Missing effective ESLint config for ${file}`);

      return [
        file,
        {
          rules: config.rules,
          linterOptions: config.linterOptions,
          languageOptions: { globals: {}, ...snapshotLanguageOptions(config.languageOptions) },
          ...snapshotProcessor(config.processor),
        },
      ];
    }),
  );

  // Capture declarations even when a block's selectors miss every probe.
  const scopes = Object.fromEntries(
    Object.entries(eslintProfiles).map(([profile, blocks]) => [
      profile,
      blocks.map(({ name, files = [], ignores = [], settings, languageOptions, processor }) => ({
        ...(name === undefined ? {} : { name }),
        files,
        ignores,
        ...(settings === undefined ? {} : { settings }),
        ...(languageOptions === undefined
          ? {}
          : { languageOptions: snapshotLanguageOptions(languageOptions) }),
        ...snapshotProcessor(processor),
      })),
    ]),
  );
  return { probes: Object.fromEntries(effective), scopes };
}

export function readCompilerOptions(config) {
  const { errors, options } = ts.parseJsonConfigFileContent(
    config,
    ts.sys,
    root,
    undefined,
    tsconfigPath,
  );
  if (errors.length) {
    throw new Error(ts.flattenDiagnosticMessageText(errors[0].messageText, '\n'));
  }

  const { configFilePath, ...compilerOptions } = options;
  // Keep path-valued options portable across different checkout locations.
  return JSON.parse(
    JSON.stringify(compilerOptions, (_key, value) =>
      typeof value === 'string' && isAbsolute(value)
        ? relative(root, value).split(sep).join('/')
        : value,
    ),
  );
}

function readTypeScriptProfiles(readConfigFile) {
  function readDeclarations(path) {
    const { config, error } = readConfigFile(path, ts.sys.readFile);
    if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
    return config;
  }

  const shipped = ['base', 'node', 'browser', 'astro'].map((profile) => {
    const specifier = `@netspan/tsconfig/${profile}.json`;
    const { compilerOptions, ...declarations } = readDeclarations(
      fileURLToPath(import.meta.resolve(specifier)),
    );
    return [
      profile,
      {
        compilerOptions: readCompilerOptions({
          extends: specifier,
          files: ['types/placeholder.ts'],
        }),
        declarations,
      },
    ];
  });
  const rootConfig = readDeclarations(tsconfigPath);
  const { compilerOptions, ...declarations } = rootConfig;
  return {
    ...Object.fromEntries(shipped),
    root: { compilerOptions: readCompilerOptions(rootConfig), declarations },
  };
}

export async function readEffectiveConfig({
  eslintProfiles,
  prettierExport = prettier,
  prettierAstroExport = prettierAstro,
  readConfigFile = ts.readConfigFile,
} = {}) {
  const [eslint, resolvedPrettier] = await Promise.all([
    readESLintProfiles({ ...profiles, ...eslintProfiles }),
    resolveConfig(join(root, 'scripts/effective-config.mjs'), { useCache: false }),
  ]);
  if (!resolvedPrettier) throw new Error('Missing resolved Prettier config');
  return {
    eslint,
    prettier: { resolved: resolvedPrettier, shipped: prettierExport, astro: prettierAstroExport },
    tsconfig: readTypeScriptProfiles(readConfigFile),
  };
}
