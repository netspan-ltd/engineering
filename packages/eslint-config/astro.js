// Type-aware lint and a11y cover .astro frontmatter and templates only.
// Inline client scripts are not type-checked and have no backing a11y rule.
import { createRequire } from 'node:module';

import * as parser from 'astro-eslint-parser';
import astro from 'eslint-plugin-astro';
import tseslint from 'typescript-eslint';

import { restrictImports } from './architecture.js';
import typescript from './typescript.js';

class AstroA11yPeerError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AstroA11yPeerError';
  }
}

const missingA11yPeerMessage =
  'Install eslint-plugin-jsx-a11y-x so it is resolvable from the working directory for the Astro ESLint profile.';
const require = createRequire(import.meta.url);
try {
  require.resolve('eslint-plugin-jsx-a11y-x');
} catch {
  throw new AstroA11yPeerError(missingA11yPeerMessage);
}

const shared = typescript.find(({ name }) => name === 'netspan/typescript');
const a11y = astro.configs['flat/jsx-a11y-recommended'] ?? [];
const hasA11yRules = a11y.some(({ rules = {} }) =>
  Object.keys(rules).some((id) => id.startsWith('astro/jsx-a11y/')),
);
if (!hasA11yRules) {
  throw new AstroA11yPeerError(missingA11yPeerMessage);
}

const backingPlugin = astro.rules['jsx-a11y/alt-text']?.meta?.docs?.extensionRule?.plugin;
if (backingPlugin !== 'eslint-plugin-jsx-a11y-x') {
  throw new AstroA11yPeerError(
    `eslint-plugin-astro resolved '${backingPlugin}' from the working directory to back the Astro a11y rules. ` +
      'Remove the conflicting jsx-a11y plugin so eslint-plugin-jsx-a11y-x takes precedence.',
  );
}

// Astro rules and plugin registration are confined to .astro files.
// Scope any consumer astro/* rule overrides to **/*.astro as well.
function scopeToAstro(config) {
  const isGlobalIgnores =
    'ignores' in config && Object.keys(config).every((key) => key === 'name' || key === 'ignores');
  if ('files' in config || isGlobalIgnores) return config;
  return { ...config, files: ['**/*.astro'] };
}

const clientFiles = ['**/*.astro/*.ts'];
const clientImportMessage = 'Node built-ins are unavailable in client scripts.';
const bareNodeBuiltins = [
  'assert',
  'assert/strict',
  'async_hooks',
  'buffer',
  'child_process',
  'cluster',
  'console',
  'constants',
  'crypto',
  'dgram',
  'diagnostics_channel',
  'dns',
  'dns/promises',
  'domain',
  'events',
  'fs',
  'fs/promises',
  'http',
  'http2',
  'https',
  'inspector',
  'inspector/promises',
  'module',
  'net',
  'os',
  'path',
  'path/posix',
  'path/win32',
  'perf_hooks',
  'process',
  'punycode',
  'querystring',
  'readline',
  'readline/promises',
  'repl',
  'stream',
  'stream/consumers',
  'stream/promises',
  'stream/web',
  'string_decoder',
  'sys',
  'timers',
  'timers/promises',
  'tls',
  'trace_events',
  'tty',
  'url',
  'util',
  'util/types',
  'v8',
  'vm',
  'wasi',
  'worker_threads',
  'zlib',
];

export default [
  ...typescript,
  { name: 'netspan/astro-generated', ignores: ['**/.astro/'] },
  ...astro.configs['flat/recommended'].map(scopeToAstro),
  ...a11y.map(scopeToAstro),
  {
    name: 'netspan/astro',
    files: ['**/*.astro'],
    languageOptions: {
      parser,
      parserOptions: { parser: tseslint.parser, project: true, extraFileExtensions: ['.astro'] },
    },
    processor: 'astro/client-side-ts',
    plugins: shared.plugins,
    rules: shared.rules,
  },
  {
    name: 'netspan/astro-client-script',
    files: clientFiles,
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { projectService: false, project: null, program: null },
    },
    rules: tseslint.configs.disableTypeChecked.rules,
  },
  ...restrictImports({
    files: clientFiles,
    paths: bareNodeBuiltins.map((name) => ({ name, message: clientImportMessage })),
    patterns: [{ regex: '^node:', message: clientImportMessage }],
  }),
];
