import { browserGlobals } from './globals.js';

// Use the Node overlay for ESLint, Prettier, Vite and Vitest config scripts.
export default [
  {
    name: 'netspan/browser',
    files: ['**/*.{js,mjs,ts,tsx,mts}'],
    ignores: ['**/{eslint,prettier,vite,vitest}.config.*'],
    languageOptions: {
      globals: browserGlobals,
    },
  },
];
