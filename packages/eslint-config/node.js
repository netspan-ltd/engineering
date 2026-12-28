import { nodeCommonJsGlobals, nodeGlobals } from './globals.js';

// Compose with the JS base for Node tooling and JavaScript config scripts.
export default [
  {
    name: 'netspan/node',
    files: ['**/*.{js,mjs,cjs,ts,tsx,mts,cts}'],
    languageOptions: {
      globals: nodeGlobals,
    },
  },
  {
    name: 'netspan/node-commonjs',
    files: ['**/*.{cjs,cts}'],
    languageOptions: {
      globals: nodeCommonJsGlobals,
    },
  },
];
