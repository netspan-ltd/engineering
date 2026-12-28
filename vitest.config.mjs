import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    allowOnly: false,
    exclude: [...configDefaults.exclude, 'tests/eslint/fixtures/**'],
    coverage: {
      provider: 'v8',
      include: ['scripts/effective-config.mjs', 'scripts/semver-classify.mjs'],
      thresholds: { lines: 85, statements: 85, functions: 85, branches: 80 },
    },
  },
});
