import { testingGlobals } from './globals.js';

// JavaScript config scripts use the JS base and Node globals.
// This overlay adds Vitest globals to tests.
export default [
  {
    name: 'netspan/testing',
    files: ['**/*.{test,spec}.{js,mjs,cjs,ts,tsx,mts,cts}'],
    languageOptions: {
      globals: testingGlobals,
    },
  },
];
