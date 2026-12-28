import base from '@netspan/eslint-config';
import node from '@netspan/eslint-config/node';
import testing from '@netspan/eslint-config/testing';
import typescript from '@netspan/eslint-config/typescript';
import { defineConfig } from 'eslint/config';
import prettier from 'eslint-config-prettier/flat';

export default defineConfig([
  {
    ignores: [
      '.planning/',
      '.gsd/',
      'tests/**/fixtures/**',
      '**/node_modules/',
      '**/dist/',
      '**/build/',
      '**/coverage/',
      '**/.astro/',
      '**/*.tsbuildinfo',
    ],
  },
  {
    files: ['**/*.{js,mjs}'],
    extends: [base, node],
  },
  {
    files: ['**/*.ts'],
    extends: [typescript],
  },
  {
    files: ['**/*.test.*'],
    extends: [testing],
  },
  { ...prettier },
]);
