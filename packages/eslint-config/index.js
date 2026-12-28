import importOrdering from './imports.js';

export { restrictImports } from './architecture.js';

export default [
  {
    name: 'netspan/generated-output',
    ignores: ['**/dist/', '**/coverage/'],
  },
  {
    name: 'netspan/core-correctness',
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
    rules: {
      eqeqeq: 'error',
      'no-debugger': 'error',
      'no-dupe-else-if': 'error',
      'no-unsafe-finally': 'error',
    },
  },
  {
    name: 'netspan/javascript',
    files: ['**/*.{js,mjs,cjs}'],
    // The TypeScript compiler checks unresolved names in typed files.
    rules: {
      'no-undef': 'error',
    },
  },
  ...importOrdering,
];
