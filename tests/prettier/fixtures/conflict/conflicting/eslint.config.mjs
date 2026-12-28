import clean from '../clean/eslint.config.mjs';

export default [
  ...clean,
  {
    // Re-enabling this regular rule makes the CLI exit 2.
    rules: { 'arrow-parens': ['error', 'always'] },
  },
];
