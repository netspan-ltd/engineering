import simpleImportSort from 'eslint-plugin-simple-import-sort';

export const typeImportRules = {
  '@typescript-eslint/consistent-type-imports': 'error',
};

export default [
  {
    name: 'netspan/import-order',
    plugins: {
      'simple-import-sort': simpleImportSort,
    },
    rules: {
      'simple-import-sort/imports': [
        'error',
        {
          // Side-effect-only, Node built-ins, packages, other absolute paths, relative paths.
          groups: [['^\\u0000'], ['^node:'], ['^@?\\w'], ['^'], ['^\\.']],
        },
      ],
      'simple-import-sort/exports': 'error',
    },
  },
];
